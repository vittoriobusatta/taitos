//! A local [Model Context Protocol](https://modelcontextprotocol.io) server that lets AI
//! agents (Claude Desktop, Claude Code, Cursor...) use the conversion tools.
//!
//! It speaks MCP over stdio, built on the official Rust SDK (`rmcp`): the agent's app starts
//! it as a child process, and files are read and written on this machine only. Nothing is
//! uploaded. See `docs/mcp.md` for how to register it.

use std::path::{Component, Path, PathBuf};

use base64::Engine;
use rmcp::{
    Json, ServerHandler,
    handler::server::{router::tool::ToolRouter, wrapper::Parameters},
    model::{CallToolResult, ContentBlock, Implementation, ServerCapabilities, ServerConfig},
    schemars::{self, JsonSchema},
    tool, tool_handler, tool_router,
};
use serde::{Deserialize, Serialize};

use crate::conversion::{
    self, CompressionLevel, ConversionOutcome, Format, PageAction, compress_document,
    organize_document, page_count, thumbnail,
};

const INSTRUCTIONS: &str = "Local image and PDF tools. Every file stays on this computer: \
nothing is uploaded. Give absolute paths. Tools write new files next to the input unless an \
output path is given, and never replace an existing file unless `overwrite` is true. Page \
selections are 1-based lists and ranges such as \"1-3,7\"; their order is the page order of \
the result.";

/// The MCP server. Clone it freely: it only holds the tool router and the allowed folders.
#[derive(Clone)]
pub struct Server {
    roots: Vec<PathBuf>,
    tool_router: ToolRouter<Self>,
}

impl Server {
    /// A server that may read and write anywhere the user can.
    pub fn new() -> Self {
        Self {
            roots: Vec::new(),
            tool_router: Self::tool_router(),
        }
    }

    /// A server that only reads and writes inside these folders (and their subfolders).
    pub fn with_allowed_folders(folders: &[PathBuf]) -> Result<Self, String> {
        let roots = folders
            .iter()
            .map(|folder| {
                folder
                    .canonicalize()
                    .map_err(|error| format!("{}: {error}", folder.display()))
            })
            .collect::<Result<_, _>>()?;
        Ok(Self {
            roots,
            tool_router: Self::tool_router(),
        })
    }

    /// Resolves an agent-supplied path and checks that it may be used.
    fn path(&self, value: &str) -> Result<PathBuf, String> {
        let path = PathBuf::from(value);
        if !path.is_absolute() {
            return Err(format!("Give an absolute path, not \"{value}\"."));
        }
        // Resolve symlinks and `..` in what exists; a new file must sit in an existing folder.
        let resolved = match path.canonicalize() {
            Ok(resolved) => resolved,
            Err(_) => {
                let name = match path.components().next_back() {
                    Some(Component::Normal(name)) => name,
                    _ => return Err(format!("Not a usable path: {value}")),
                };
                let parent = path.parent().unwrap_or(Path::new("/"));
                let parent = parent
                    .canonicalize()
                    .map_err(|_| format!("The folder {} does not exist.", parent.display()))?;
                parent.join(name)
            }
        };
        if !self.roots.is_empty() && !self.roots.iter().any(|root| resolved.starts_with(root)) {
            return Err(format!(
                "{} is outside the folders this server may use.",
                resolved.display()
            ));
        }
        Ok(resolved)
    }

    fn input(&self, value: &str) -> Result<PathBuf, String> {
        let path = self.path(value)?;
        if !path.exists() {
            return Err(format!("{} does not exist.", path.display()));
        }
        Ok(path)
    }

    fn inputs(&self, values: &[String]) -> Result<Vec<PathBuf>, String> {
        if values.is_empty() {
            return Err("Give at least one input.".into());
        }
        values.iter().map(|value| self.input(value)).collect()
    }

    /// The output file: the one given, or `default` next to the input. An existing file is
    /// only replaced when the agent asked for it.
    fn output_file(
        &self,
        given: Option<&str>,
        default: PathBuf,
        overwrite: bool,
    ) -> Result<PathBuf, String> {
        let path = match given {
            Some(value) => self.path(value)?,
            None => self.path(&default.to_string_lossy())?,
        };
        if path.is_dir() {
            return Err(format!("{} is a folder; give a file path.", path.display()));
        }
        if path.exists() && !overwrite {
            return Err(format!(
                "{} already exists. Choose another output, or set overwrite to true.",
                path.display()
            ));
        }
        Ok(path)
    }

    /// A folder that the tool creates: it must not exist yet.
    fn new_folder(&self, given: Option<&str>, default: PathBuf) -> Result<PathBuf, String> {
        let path = match given {
            Some(value) => self.path(value)?,
            None => self.path(&default.to_string_lossy())?,
        };
        if path.exists() {
            return Err(format!(
                "{} already exists. Choose a new folder.",
                path.display()
            ));
        }
        Ok(path)
    }
}

impl Default for Server {
    fn default() -> Self {
        Self::new()
    }
}

/// Runs the blocking, CPU-heavy library call off the async runtime.
async fn blocking<T: Send + 'static>(
    work: impl FnOnce() -> Result<T, String> + Send + 'static,
) -> Result<T, String> {
    tokio::task::spawn_blocking(work)
        .await
        .map_err(|error| format!("The task stopped: {error}"))?
}

fn show(path: &Path) -> String {
    path.display().to_string()
}

fn with_suffix(input: &Path, suffix: &str, extension: Option<&str>) -> PathBuf {
    let mut name = input.file_stem().unwrap_or_default().to_os_string();
    name.push(suffix);
    if let Some(extension) = extension {
        name.push(".");
        name.push(extension);
    }
    input.with_file_name(name)
}

fn is_pdf(path: &Path) -> bool {
    path.extension()
        .is_some_and(|extension| extension.eq_ignore_ascii_case("pdf"))
}

fn file_size(path: &Path) -> u64 {
    std::fs::metadata(path).map(|data| data.len()).unwrap_or(0)
}

fn files_in(folder: &Path) -> Vec<String> {
    let mut files: Vec<_> = std::fs::read_dir(folder)
        .into_iter()
        .flatten()
        .flatten()
        .map(|entry| show(&entry.path()))
        .collect();
    files.sort();
    files
}

// ---- Parameters and results -------------------------------------------------------------

#[derive(Clone, Copy, Debug, Deserialize, JsonSchema)]
#[serde(rename_all = "lowercase")]
pub enum ImageFormat {
    Webp,
    Png,
    #[serde(alias = "jpeg")]
    Jpg,
}

impl From<ImageFormat> for Format {
    fn from(format: ImageFormat) -> Self {
        match format {
            ImageFormat::Webp => Format::Webp,
            ImageFormat::Png => Format::Png,
            ImageFormat::Jpg => Format::Jpg,
        }
    }
}

impl ImageFormat {
    fn extension(self) -> &'static str {
        match self {
            Self::Webp => "webp",
            Self::Png => "png",
            Self::Jpg => "jpg",
        }
    }
}

#[derive(Debug, Deserialize, JsonSchema)]
pub struct ConvertImagesParams {
    /// Absolute paths of PNG, JPEG, WebP, HEIC or HEIF images, or of folders of images.
    pub inputs: Vec<String>,
    /// Output format.
    pub format: ImageFormat,
    /// JPEG and WebP quality, 0 to 100. Leave it out for the default.
    pub quality: Option<u8>,
    /// Make JPEG or WebP files smaller (quality 75 unless `quality` is given).
    #[serde(default)]
    pub compress: bool,
    /// For one image: the output file. For several images or a folder: the output folder,
    /// "converted" next to the first input by default. Files already there are kept.
    pub output: Option<String>,
    /// Replace the output file of a single image if it exists.
    #[serde(default)]
    pub overwrite: bool,
}

#[derive(Debug, Deserialize, JsonSchema)]
pub struct CreatePdfParams {
    /// Absolute paths of images and/or PDFs, in the order of the result. PDFs keep all their
    /// pages.
    pub inputs: Vec<String>,
    /// Output PDF file. By default, next to the first input.
    pub output: Option<String>,
    /// Make the PDF smaller (recompresses large images).
    #[serde(default)]
    pub compress: bool,
    /// Replace the output file if it exists.
    #[serde(default)]
    pub overwrite: bool,
}

#[derive(Clone, Copy, Debug, Default, Deserialize, JsonSchema)]
#[serde(rename_all = "lowercase")]
pub enum Level {
    Light,
    #[default]
    Balanced,
    Strong,
}

#[derive(Debug, Deserialize, JsonSchema)]
pub struct CompressPdfParams {
    /// Absolute path of the PDF.
    pub input: String,
    /// Output PDF file, "<name>-compressed.pdf" next to the input by default.
    pub output: Option<String>,
    /// How hard to compress: light, balanced (default) or strong.
    #[serde(default)]
    pub level: Level,
    /// Size to reach, in kilobytes (1 KB = 1024 bytes). The tool compresses further until
    /// the file fits, or reports that it could not.
    pub target_size_kb: Option<u64>,
    /// Replace the output file if it exists.
    #[serde(default)]
    pub overwrite: bool,
}

#[derive(Debug, Deserialize, JsonSchema)]
pub struct PdfPathParams {
    /// Absolute path of the PDF.
    pub input: String,
}

#[derive(Clone, Copy, Debug, Default, Deserialize, JsonSchema)]
#[serde(rename_all = "lowercase")]
pub enum PageMode {
    /// Keep only the listed pages, in the listed order.
    #[default]
    Keep,
    /// Remove the listed pages and keep the others in order.
    Remove,
}

#[derive(Debug, Deserialize, JsonSchema)]
pub struct OrganizePdfParams {
    /// Absolute path of the PDF.
    pub input: String,
    /// Output PDF file, "<name>-organized.pdf" next to the input by default.
    pub output: Option<String>,
    /// Pages, such as "3,1-2". Empty keeps every page.
    #[serde(default)]
    pub pages: String,
    /// keep (default): keep the listed pages in the listed order. remove: drop them.
    #[serde(default)]
    pub mode: PageMode,
    /// Clockwise rotation to add: 0, 90, 180 or 270 degrees.
    #[serde(default)]
    pub rotation: i64,
    /// Pages to rotate, numbered as in the input. Empty rotates every page.
    #[serde(default)]
    pub rotate_pages: String,
    /// Replace the output file if it exists.
    #[serde(default)]
    pub overwrite: bool,
}

#[derive(Debug, Deserialize, JsonSchema)]
pub struct SplitPdfParams {
    /// Absolute path of the PDF.
    pub input: String,
    /// New folder for the one-page PDFs, "<name>-split" next to the input by default.
    pub output_folder: Option<String>,
    /// Pages to extract, such as "1-3,7". Empty extracts every page.
    #[serde(default)]
    pub pages: String,
}

#[derive(Debug, Deserialize, JsonSchema)]
pub struct PdfToImagesParams {
    /// Absolute path of the PDF.
    pub input: String,
    /// Image format of the pages.
    pub format: ImageFormat,
    /// JPEG and WebP quality, 0 to 100.
    pub quality: Option<u8>,
    /// New folder for the images, "<name>-pages" next to the input by default.
    pub output_folder: Option<String>,
}

#[derive(Debug, Deserialize, JsonSchema)]
pub struct PreviewParams {
    /// Absolute path of an image or PDF (a PDF shows its first page).
    pub input: String,
    /// Longest side of the preview in pixels, 32 to 2048. Default 768.
    pub max_side: Option<u32>,
}

#[derive(Debug, Serialize, JsonSchema)]
pub struct FileResult {
    /// The file written.
    pub output: String,
    /// Its size in bytes.
    pub size: u64,
}

#[derive(Debug, Serialize, JsonSchema)]
pub struct Failure {
    pub input: String,
    pub error: String,
}

#[derive(Debug, Serialize, JsonSchema)]
pub struct ConvertResult {
    /// The file written, or the folder of a batch.
    pub output: String,
    /// Images written.
    pub converted: usize,
    /// Total size in bytes of the files written.
    pub size: u64,
    /// Images that could not be converted, and why.
    pub failures: Vec<Failure>,
}

#[derive(Debug, Serialize, JsonSchema)]
pub struct CompressResult {
    pub output: String,
    /// Size of the input in bytes.
    pub before: u64,
    /// Size of the output in bytes.
    pub after: u64,
    /// Whether the target size was reached, when one was given.
    pub target_reached: Option<bool>,
}

#[derive(Debug, Serialize, JsonSchema)]
pub struct PageCountResult {
    pub pages: usize,
}

#[derive(Debug, Serialize, JsonSchema)]
pub struct OrganizeResult {
    pub output: String,
    /// Pages in the output.
    pub pages: usize,
}

#[derive(Debug, Serialize, JsonSchema)]
pub struct FolderResult {
    /// The folder created.
    pub output_folder: String,
    /// The files in it, in page order.
    pub files: Vec<String>,
}

// ---- Tools ------------------------------------------------------------------------------

#[tool_router]
impl Server {
    #[tool(
        description = "Convert images (PNG, JPEG, WebP, HEIC, HEIF) to WebP, PNG or JPEG, \
            one file or a whole batch, on this computer.",
        annotations(
            title = "Convert images",
            destructive_hint = true,
            open_world_hint = false
        )
    )]
    async fn convert_images(
        &self,
        Parameters(params): Parameters<ConvertImagesParams>,
    ) -> Result<Json<ConvertResult>, String> {
        let inputs = self.inputs(&params.inputs)?;
        if inputs.iter().any(|path| !path.is_dir() && is_pdf(path)) {
            return Err("Use pdf_to_images for PDF pages.".into());
        }
        let single = inputs.len() == 1 && !inputs[0].is_dir();
        let output = if single {
            let default = inputs[0].with_extension(params.format.extension());
            self.output_file(params.output.as_deref(), default, params.overwrite)?
        } else {
            let first = &inputs[0];
            let base = if first.is_dir() {
                first.clone()
            } else {
                first.with_file_name("")
            };
            match params.output.as_deref() {
                Some(value) => self.path(value)?,
                None => self.path(&base.join("converted").to_string_lossy())?,
            }
        };
        let (format, quality, compress) = (params.format, params.quality, params.compress);
        blocking(move || {
            let outcome = conversion::convert(
                &inputs,
                Some(format.into()),
                quality,
                Some(output),
                compress,
            )
            .map_err(|error| error.to_string())?;
            Ok(Json(match outcome {
                ConversionOutcome::Saved(output) => ConvertResult {
                    size: file_size(&output),
                    output: show(&output),
                    converted: 1,
                    failures: Vec::new(),
                },
                ConversionOutcome::Batch(report) => ConvertResult {
                    output: show(&report.output),
                    converted: report.converted,
                    size: report.written,
                    failures: report
                        .failures
                        .into_iter()
                        .map(|(input, error)| Failure {
                            input: show(&input),
                            error,
                        })
                        .collect(),
                },
            }))
        })
        .await
    }

    #[tool(
        description = "Make one PDF from images and/or PDFs, in the given order: turns images \
            into PDF pages and merges PDFs.",
        annotations(
            title = "Create or merge PDF",
            destructive_hint = true,
            open_world_hint = false
        )
    )]
    async fn create_pdf(
        &self,
        Parameters(params): Parameters<CreatePdfParams>,
    ) -> Result<Json<FileResult>, String> {
        let inputs = self.inputs(&params.inputs)?;
        if inputs.iter().any(|path| path.is_dir()) {
            return Err("List the individual image or PDF files, not folders.".into());
        }
        let first = &inputs[0];
        let default = if is_pdf(first) {
            with_suffix(first, "-merged", Some("pdf"))
        } else {
            first.with_extension("pdf")
        };
        let output = self.output_file(params.output.as_deref(), default, params.overwrite)?;
        let compress = params.compress;
        blocking(move || {
            conversion::convert(
                &inputs,
                Some(Format::Pdf),
                None,
                Some(output.clone()),
                compress,
            )
            .map_err(|error| error.to_string())?;
            Ok(Json(FileResult {
                size: file_size(&output),
                output: show(&output),
            }))
        })
        .await
    }

    #[tool(
        description = "Make a PDF smaller, optionally down to a target size.",
        annotations(
            title = "Compress PDF",
            destructive_hint = true,
            open_world_hint = false
        )
    )]
    async fn compress_pdf(
        &self,
        Parameters(params): Parameters<CompressPdfParams>,
    ) -> Result<Json<CompressResult>, String> {
        let input = self.input(&params.input)?;
        let default = with_suffix(&input, "-compressed", Some("pdf"));
        let output = self.output_file(params.output.as_deref(), default, params.overwrite)?;
        let level = match params.level {
            Level::Light => CompressionLevel::Light,
            Level::Balanced => CompressionLevel::Balanced,
            Level::Strong => CompressionLevel::Strong,
        };
        let target = params.target_size_kb.map(|kb| kb.saturating_mul(1024));
        blocking(move || {
            let report = compress_document(&input, &output, level, target)
                .map_err(|error| error.to_string())?;
            Ok(Json(CompressResult {
                output: show(&output),
                before: report.before,
                after: report.after,
                target_reached: report.target_reached,
            }))
        })
        .await
    }

    #[tool(
        description = "Count the pages of a PDF.",
        annotations(
            title = "Count PDF pages",
            read_only_hint = true,
            open_world_hint = false
        )
    )]
    async fn pdf_page_count(
        &self,
        Parameters(params): Parameters<PdfPathParams>,
    ) -> Result<Json<PageCountResult>, String> {
        let input = self.input(&params.input)?;
        blocking(move || {
            let pages = page_count(&input).map_err(|error| error.to_string())?;
            Ok(Json(PageCountResult { pages }))
        })
        .await
    }

    #[tool(
        description = "Reorder, remove or rotate the pages of a PDF, written to a new PDF.",
        annotations(
            title = "Organize PDF pages",
            destructive_hint = true,
            open_world_hint = false
        )
    )]
    async fn organize_pdf(
        &self,
        Parameters(params): Parameters<OrganizePdfParams>,
    ) -> Result<Json<OrganizeResult>, String> {
        let input = self.input(&params.input)?;
        let default = with_suffix(&input, "-organized", Some("pdf"));
        let output = self.output_file(params.output.as_deref(), default, params.overwrite)?;
        let action = match params.mode {
            PageMode::Keep => PageAction::Keep,
            PageMode::Remove => PageAction::Remove,
        };
        blocking(move || {
            let pages = organize_document(
                &input,
                &output,
                action,
                &params.pages,
                params.rotation,
                &params.rotate_pages,
            )
            .map_err(|error| error.to_string())?;
            Ok(Json(OrganizeResult {
                output: show(&output),
                pages,
            }))
        })
        .await
    }

    #[tool(
        description = "Split a PDF into one PDF per page, in a new folder.",
        annotations(title = "Split PDF", destructive_hint = false, open_world_hint = false)
    )]
    async fn split_pdf(
        &self,
        Parameters(params): Parameters<SplitPdfParams>,
    ) -> Result<Json<FolderResult>, String> {
        let input = self.input(&params.input)?;
        let default = with_suffix(&input, "-split", None);
        let folder = self.new_folder(params.output_folder.as_deref(), default)?;
        blocking(move || {
            organize_document(&input, &folder, PageAction::Split, &params.pages, 0, "")
                .map_err(|error| error.to_string())?;
            Ok(Json(FolderResult {
                files: files_in(&folder),
                output_folder: show(&folder),
            }))
        })
        .await
    }

    #[tool(
        description = "Export every page of a PDF as an image (PNG, JPEG or WebP), in a new \
            folder.",
        annotations(
            title = "PDF to images",
            destructive_hint = false,
            open_world_hint = false
        )
    )]
    async fn pdf_to_images(
        &self,
        Parameters(params): Parameters<PdfToImagesParams>,
    ) -> Result<Json<FolderResult>, String> {
        let input = self.input(&params.input)?;
        if !is_pdf(&input) {
            return Err("The input must be a PDF.".into());
        }
        let default = with_suffix(&input, "-pages", None);
        let folder = self.new_folder(params.output_folder.as_deref(), default)?;
        let (format, quality) = (params.format, params.quality);
        blocking(move || {
            conversion::convert(
                std::slice::from_ref(&input),
                Some(format.into()),
                quality,
                Some(folder.clone()),
                false,
            )
            .map_err(|error| error.to_string())?;
            Ok(Json(FolderResult {
                files: files_in(&folder),
                output_folder: show(&folder),
            }))
        })
        .await
    }

    #[tool(
        description = "Look at an image or the first page of a PDF: returns a small JPEG \
            preview.",
        annotations(title = "Preview file", read_only_hint = true, open_world_hint = false)
    )]
    async fn preview_file(
        &self,
        Parameters(params): Parameters<PreviewParams>,
    ) -> Result<CallToolResult, String> {
        let input = self.input(&params.input)?;
        let max_side = params.max_side.unwrap_or(768).clamp(32, 2048);
        blocking(move || {
            let jpeg = thumbnail(&input, max_side).map_err(|error| error.to_string())?;
            let data = base64::engine::general_purpose::STANDARD.encode(jpeg);
            Ok(CallToolResult::success(vec![ContentBlock::image(
                data,
                "image/jpeg",
            )]))
        })
        .await
    }
}

#[tool_handler(router = self.tool_router)]
impl ServerHandler for Server {
    fn get_info(&self) -> ServerConfig {
        ServerConfig::new(ServerCapabilities::builder().enable_tools().build())
            .with_server_info(Implementation::new("taitos", env!("CARGO_PKG_VERSION")))
            .with_instructions(INSTRUCTIONS)
    }
}

/// Serves MCP on stdin and stdout until the client closes the connection.
pub async fn serve_stdio(server: Server) -> Result<(), Box<dyn std::error::Error>> {
    use rmcp::ServiceExt;
    let service = server.serve(rmcp::transport::stdio()).await?;
    service.waiting().await?;
    Ok(())
}
