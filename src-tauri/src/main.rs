use std::{
    collections::HashMap,
    fs,
    io::{Read, Seek, SeekFrom},
    path::{Path, PathBuf},
    sync::atomic::{AtomicBool, Ordering},
    time::{Duration, SystemTime, UNIX_EPOCH},
};

use serde::{Deserialize, Serialize};
use taitos::conversion::{
    self, AudioTrack, BatchProgress, Collision, CompressionLevel, ConversionOutcome, ExportOptions,
    Format, ImageOptions, Metadata, PageAction, Trim, VideoOptions, VideoOutput, VideoProgress,
};
use tauri::{AppHandle, Emitter, Manager};

/// Sent on `conversion-progress` each time one image of a batch is finished.
#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct FileProgress {
    path: PathBuf,
    done: usize,
    total: usize,
    /// Size of the written file, when it succeeded.
    size: Option<u64>,
    error: Option<String>,
    /// Left out because its output name was taken.
    skipped: bool,
    /// A video that re-encoding would have made heavier: copied as it is.
    kept: bool,
    /// The video written, in the waiting room: the preview shows it.
    output: Option<PathBuf>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct Input {
    path: PathBuf,
    directory: bool,
    /// File size in bytes, or the total of the files directly inside a folder.
    size: u64,
    /// Number of files directly inside a folder; 0 for a file.
    items: usize,
}

const IMAGE_EXTENSIONS: [&str; 6] = ["png", "jpg", "jpeg", "webp", "heic", "heif"];

fn is_image(path: &Path) -> bool {
    path.extension()
        .and_then(|value| value.to_str())
        .is_some_and(|value| IMAGE_EXTENSIONS.contains(&value.to_ascii_lowercase().as_str()))
}

/// Size of a file, or of every file under a folder (recursively).
fn path_size(path: &Path) -> u64 {
    let Ok(metadata) = fs::metadata(path) else {
        return 0;
    };
    if !metadata.is_dir() {
        return metadata.len();
    }
    fs::read_dir(path)
        .map(|entries| {
            entries
                .flatten()
                .map(|entry| path_size(&entry.path()))
                .sum()
        })
        .unwrap_or(0)
}

fn describe(path: PathBuf) -> Input {
    if !path.is_dir() {
        let size = fs::metadata(&path).map(|value| value.len()).unwrap_or(0);
        return Input {
            path,
            directory: false,
            size,
            items: 0,
        };
    }
    let images: Vec<PathBuf> = fs::read_dir(&path)
        .map(|entries| {
            entries
                .flatten()
                .map(|entry| entry.path())
                .filter(|child| child.is_file() && is_image(child))
                .collect()
        })
        .unwrap_or_default();
    Input {
        size: images.iter().map(|image| path_size(image)).sum(),
        items: images.len(),
        directory: true,
        path,
    }
}

#[derive(Deserialize, Clone, Copy)]
#[serde(rename_all = "lowercase")]
enum OutputFormat {
    Webp,
    Png,
    Jpg,
    Pdf,
}

impl From<OutputFormat> for Format {
    fn from(format: OutputFormat) -> Self {
        match format {
            OutputFormat::Webp => Format::Webp,
            OutputFormat::Png => Format::Png,
            OutputFormat::Jpg => Format::Jpg,
            OutputFormat::Pdf => Format::Pdf,
        }
    }
}

#[derive(Deserialize, Clone, Copy)]
#[serde(rename_all = "lowercase")]
enum MetadataPolicy {
    Strip,
    Date,
    All,
}

#[derive(Deserialize, Clone, Copy)]
#[serde(rename_all = "lowercase")]
enum CollisionPolicy {
    Rename,
    Replace,
    Skip,
}

/// The settings of the Image, Dimensions and File tabs that apply per image.
#[derive(Deserialize, Clone, Copy)]
struct ImageSettings {
    quality: u8,
    lossless: bool,
    effort: u8,
    /// Longest side in pixels; 0 keeps the original size.
    max_side: u32,
    metadata: MetadataPolicy,
}

impl From<ImageSettings> for ImageOptions {
    fn from(settings: ImageSettings) -> Self {
        ImageOptions {
            quality: settings.quality.clamp(1, 100),
            lossless: settings.lossless,
            effort: settings.effort.min(6),
            max_side: settings.max_side,
            metadata: match settings.metadata {
                MetadataPolicy::Strip => Metadata::Strip,
                MetadataPolicy::Date => Metadata::DateOrientation,
                MetadataPolicy::All => Metadata::All,
            },
        }
    }
}

#[derive(Deserialize)]
struct ConversionRequest {
    inputs: Vec<PathBuf>,
    format: OutputFormat,
    quality: Option<u8>,
    output: Option<PathBuf>,
    compress: bool,
    pdf_compression: Option<PdfCompression>,
    pages: Option<PdfPages>,
    /// Export settings for image output; without them `quality` is used as before.
    #[serde(default)]
    image: Option<ImageSettings>,
    /// Files with their own settings.
    #[serde(default)]
    overrides: Vec<(PathBuf, ImageSettings)>,
    /// Names of batch outputs, without extension.
    #[serde(default)]
    name_pattern: Option<String>,
    #[serde(default)]
    collision: Option<CollisionPolicy>,
    /// What `{date}` becomes (`YYYY-MM-DD`, the user's local day).
    #[serde(default)]
    export_date: Option<String>,
    /// A calm run: a few images at a time.
    #[serde(default)]
    eco: bool,
}

impl ConversionRequest {
    fn export_options(&self) -> Option<ExportOptions> {
        let image = self.image?;
        Some(ExportOptions {
            image: image.into(),
            overrides: self
                .overrides
                .iter()
                .map(|(path, settings)| (path.clone(), (*settings).into()))
                .collect(),
            name_pattern: self
                .name_pattern
                .clone()
                .filter(|pattern| !pattern.trim().is_empty())
                .unwrap_or_else(|| "{nom}".into()),
            collision: match self.collision {
                Some(CollisionPolicy::Replace) => Collision::Replace,
                Some(CollisionPolicy::Skip) => Collision::Skip,
                _ => Collision::Rename,
            },
            date: self.export_date.clone().unwrap_or_default(),
            eco: self.eco,
        })
    }
}

#[derive(Deserialize)]
#[serde(rename_all = "lowercase")]
enum PdfLevel {
    Light,
    Balanced,
    Strong,
}

#[derive(Deserialize)]
struct PdfCompression {
    level: PdfLevel,
    target: Option<u64>,
}

#[derive(Deserialize)]
#[serde(rename_all = "lowercase")]
enum PdfPageAction {
    Keep,
    Remove,
    Split,
}

#[derive(Deserialize)]
struct PdfPages {
    action: PdfPageAction,
    selection: String,
    rotation: i64,
    rotation_pages: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct SizeReport {
    before: u64,
    after: u64,
    target_reached: Option<bool>,
}

#[derive(Serialize)]
struct ConversionReport {
    output: PathBuf,
    converted: usize,
    /// Images left out because their output name was taken.
    skipped: usize,
    failures: Vec<(PathBuf, String)>,
    size: Option<SizeReport>,
}

/// A folder stands for the images inside it; each of its videos gets a row of
/// its own, since a video is long to encode and has its own progress.
#[tauri::command]
fn describe_inputs(paths: Vec<PathBuf>) -> Vec<Input> {
    let mut inputs = Vec::new();
    for path in paths {
        if !path.is_dir() {
            inputs.push(describe(path));
            continue;
        }
        let videos = conversion::list_videos(&path).unwrap_or_default();
        let folder = describe(path);
        if folder.items > 0 || videos.is_empty() {
            inputs.push(folder);
        }
        inputs.extend(videos.into_iter().map(describe));
    }
    inputs
}

/// Shows the result in the system file manager: a folder opens, a file is selected.
#[tauri::command]
fn reveal_in_folder(path: PathBuf) -> Result<(), String> {
    if path.is_dir() {
        tauri_plugin_opener::open_path(&path, None::<&str>)
    } else {
        tauri_plugin_opener::reveal_item_in_dir(&path)
    }
    .map_err(|error| error.to_string())
}

// ---------------------------------------------------------------- waiting room

/// Where a run writes its files until the user says where they go. Inside the
/// app's own cache: no permission is asked for it on any system.
fn staging_root(app: &AppHandle) -> Result<PathBuf, String> {
    app.path()
        .app_cache_dir()
        .map(|dir| dir.join("a-ranger"))
        .map_err(|error| error.to_string())
}

/// A new, empty folder for one run.
#[tauri::command]
fn staging_folder(app: AppHandle) -> Result<PathBuf, String> {
    let stamp = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|elapsed| elapsed.as_millis())
        .unwrap_or_default();
    let folder = staging_root(&app)?.join(stamp.to_string());
    fs::create_dir_all(&folder).map_err(|error| error.to_string())?;
    Ok(folder)
}

/// Refuses any folder that is not one of ours: these commands move and delete.
fn checked_staging(app: &AppHandle, staging: &Path) -> Result<(), String> {
    let root = staging_root(app)?;
    let inside = staging.parent() == Some(root.as_path())
        && !staging
            .components()
            .any(|part| matches!(part, std::path::Component::ParentDir));
    if inside {
        Ok(())
    } else {
        Err("Unknown staging folder.".into())
    }
}

/// `photo.webp`, then `photo (2).webp`, `photo (3).webp`… whichever is free.
fn free_name(wanted: PathBuf) -> PathBuf {
    if !wanted.exists() {
        return wanted;
    }
    let parent = wanted.parent().map(Path::to_path_buf).unwrap_or_default();
    let stem = wanted
        .file_stem()
        .and_then(|name| name.to_str())
        .unwrap_or("fichier")
        .to_string();
    let extension = wanted
        .extension()
        .and_then(|extension| extension.to_str())
        .map(str::to_string);
    (2..)
        .map(|index| {
            let name = match &extension {
                Some(extension) if wanted.is_file() || !extension.is_empty() => {
                    format!("{stem} ({index}).{extension}")
                }
                _ => format!("{stem} ({index})"),
            };
            parent.join(name)
        })
        .find(|candidate| !candidate.exists())
        .unwrap_or(wanted)
}

/// A rename when both are on the same disk (instant), a copy otherwise.
fn move_item(from: &Path, to: &Path) -> std::io::Result<()> {
    if fs::rename(from, to).is_ok() {
        return Ok(());
    }
    if from.is_dir() {
        fs::create_dir_all(to)?;
        for entry in fs::read_dir(from)? {
            let entry = entry?;
            move_item(&entry.path(), &to.join(entry.file_name()))?;
        }
        fs::remove_dir_all(from)
    } else {
        fs::copy(from, to)?;
        fs::remove_file(from)
    }
}

/// Moves what a run wrote into `folder`, never over an existing file. With
/// `rename_to` (one file, named in a Save dialog), the file goes exactly there:
/// the dialog has already asked before replacing.
#[tauri::command]
async fn place_outputs(
    app: AppHandle,
    staging: PathBuf,
    folder: PathBuf,
    rename_to: Option<PathBuf>,
) -> Result<Vec<PathBuf>, String> {
    checked_staging(&app, &staging)?;
    tauri::async_runtime::spawn_blocking(move || {
        let mut items: Vec<PathBuf> = fs::read_dir(&staging)
            .map_err(|error| error.to_string())?
            .filter_map(Result::ok)
            .map(|entry| entry.path())
            .collect();
        items.sort();
        fs::create_dir_all(&folder).map_err(|error| error.to_string())?;
        let mut placed = Vec::with_capacity(items.len());
        for item in items {
            let to = match (&rename_to, placed.is_empty()) {
                (Some(target), true) => {
                    if target.is_file() {
                        fs::remove_file(target).map_err(|error| error.to_string())?;
                    }
                    target.clone()
                }
                _ => free_name(folder.join(item.file_name().unwrap_or_default())),
            };
            move_item(&item, &to).map_err(|error| format!("{} : {error}", to.display()))?;
            placed.push(to);
        }
        let _ = fs::remove_dir_all(&staging);
        Ok(placed)
    })
    .await
    .map_err(|error| error.to_string())?
}

/// Throws away a run that was never put anywhere.
#[tauri::command]
fn discard_staged(app: AppHandle, staging: PathBuf) -> Result<(), String> {
    checked_staging(&app, &staging)?;
    if staging.exists() {
        fs::remove_dir_all(&staging).map_err(|error| error.to_string())?;
    }
    Ok(())
}

/// Runs left behind (the app was quit before they were put away) go after a week.
fn sweep_staging(app: &AppHandle) {
    let Ok(root) = staging_root(app) else { return };
    let Ok(entries) = fs::read_dir(root) else {
        return;
    };
    let week = Duration::from_secs(7 * 24 * 3600);
    for entry in entries.flatten() {
        let old = entry
            .metadata()
            .and_then(|meta| meta.modified())
            .ok()
            .and_then(|modified| modified.elapsed().ok())
            .is_some_and(|age| age > week);
        if old {
            let _ = fs::remove_dir_all(entry.path());
        }
    }
}

#[tauri::command]
async fn pdf_page_count(path: PathBuf) -> Result<usize, String> {
    tauri::async_runtime::spawn_blocking(move || {
        conversion::page_count(&path).map_err(|error| error.to_string())
    })
    .await
    .map_err(|error| error.to_string())?
}

#[tauri::command]
async fn thumbnail(path: PathBuf) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || {
        // Videos are shown wider than images, so their frame is larger.
        let side = if conversion::is_video(&path) {
            240
        } else {
            160
        };
        let bytes = conversion::thumbnail(&path, side).map_err(|error| error.to_string())?;
        Ok(format!("data:image/jpeg;base64,{}", base64(&bytes)))
    })
    .await
    .map_err(|error| error.to_string())?
}

/// Frames spread over a video, for the strip under the player, as JPEG data URLs.
#[tauri::command]
async fn video_frames(path: PathBuf, count: usize) -> Result<Vec<String>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let frames =
            conversion::video_frames(&path, count, 96).map_err(|error| error.to_string())?;
        Ok(frames
            .into_iter()
            .map(|bytes| {
                if bytes.is_empty() {
                    String::new()
                } else {
                    format!("data:image/jpeg;base64,{}", base64(&bytes))
                }
            })
            .collect())
    })
    .await
    .map_err(|error| error.to_string())?
}

/// Largest piece of a video sent to the player at once.
const MEDIA_CHUNK: u64 = 2 * 1024 * 1024;

/// The `media:` scheme: plays a video of the selection in the preview, by pieces as the
/// player asks for them (`Range`). Only video files are served, and what a run wrote
/// in the waiting room (an animated WebP, a sound track).
fn media_response(
    app: &AppHandle,
    request: &tauri::http::Request<Vec<u8>>,
) -> tauri::http::Response<Vec<u8>> {
    use tauri::http::{Response, StatusCode, header};
    let refuse = |status: StatusCode| {
        Response::builder()
            .status(status)
            .body(Vec::new())
            .unwrap_or_default()
    };
    let path = PathBuf::from(percent_decode(request.uri().path().trim_start_matches('/')));
    let staged = || {
        staging_root(app).is_ok_and(|root| {
            path.starts_with(&root)
                && !path
                    .components()
                    .any(|part| matches!(part, std::path::Component::ParentDir))
        })
    };
    if !conversion::is_video(&path) && !staged() {
        return refuse(StatusCode::FORBIDDEN);
    }
    let Ok(mut file) = fs::File::open(&path) else {
        return refuse(StatusCode::NOT_FOUND);
    };
    let Ok(length) = file.metadata().map(|metadata| metadata.len()) else {
        return refuse(StatusCode::NOT_FOUND);
    };
    let mime = match path
        .extension()
        .and_then(|value| value.to_str())
        .unwrap_or_default()
        .to_ascii_lowercase()
        .as_str()
    {
        "mov" => "video/quicktime",
        "webm" => "video/webm",
        "mkv" => "video/x-matroska",
        "avi" => "video/x-msvideo",
        "gif" => "image/gif",
        "webp" => "image/webp",
        "m4a" => "audio/mp4",
        _ => "video/mp4",
    };
    // `bytes=start-end`, `bytes=start-`; anything else reads from the start.
    let range = request
        .headers()
        .get(header::RANGE)
        .and_then(|value| value.to_str().ok())
        .and_then(|value| value.strip_prefix("bytes="))
        .and_then(|value| value.split(',').next())
        .and_then(|value| value.split_once('-'))
        .map(|(start, end)| {
            (
                start.trim().parse::<u64>().unwrap_or(0),
                end.trim().parse::<u64>().ok(),
            )
        });
    let start = range.map_or(0, |(start, _)| start.min(length.saturating_sub(1)));
    let last = range
        .and_then(|(_, end)| end)
        .unwrap_or(u64::MAX)
        .min(start + MEDIA_CHUNK - 1)
        .min(length.saturating_sub(1));
    let mut body = vec![0; (last + 1).saturating_sub(start) as usize];
    if file.seek(SeekFrom::Start(start)).is_err() || file.read_exact(&mut body).is_err() {
        return refuse(StatusCode::INTERNAL_SERVER_ERROR);
    }
    Response::builder()
        .status(if range.is_some() {
            StatusCode::PARTIAL_CONTENT
        } else {
            StatusCode::OK
        })
        .header(header::CONTENT_TYPE, mime)
        .header(header::ACCEPT_RANGES, "bytes")
        .header(header::CONTENT_LENGTH, body.len().to_string())
        .header(
            header::CONTENT_RANGE,
            format!("bytes {start}-{last}/{length}"),
        )
        .body(body)
        .unwrap_or_default()
}

/// `%2F` and the like back to their characters, as `convertFileSrc` encodes paths.
fn percent_decode(text: &str) -> String {
    let bytes = text.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut index = 0;
    while index < bytes.len() {
        if bytes[index] == b'%' && index + 2 < bytes.len() {
            let digits = std::str::from_utf8(&bytes[index + 1..index + 3]).ok();
            if let Some(value) = digits.and_then(|digits| u8::from_str_radix(digits, 16).ok()) {
                out.push(value);
                index += 3;
                continue;
            }
        }
        out.push(bytes[index]);
        index += 1;
    }
    String::from_utf8_lossy(&out).into_owned()
}

/// Standard base64, enough for the small previews sent to the page.
fn base64(bytes: &[u8]) -> String {
    const ALPHABET: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut out = String::with_capacity(bytes.len().div_ceil(3) * 4);
    for chunk in bytes.chunks(3) {
        let n = (u32::from(chunk[0]) << 16)
            | (u32::from(*chunk.get(1).unwrap_or(&0)) << 8)
            | u32::from(*chunk.get(2).unwrap_or(&0));
        for index in 0..4 {
            if index <= chunk.len() {
                out.push(ALPHABET[(n >> (18 - 6 * index) & 63) as usize] as char);
            } else {
                out.push('=');
            }
        }
    }
    out
}

#[tauri::command]
async fn run_conversion(
    app: AppHandle,
    request: ConversionRequest,
) -> Result<ConversionReport, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let before: u64 = request
            .inputs
            .iter()
            .map(|input| describe(input.clone()).size)
            .sum();
        let measured = |output: &Path| SizeReport {
            before,
            after: path_size(output),
            target_reached: None,
        };
        if request.pages.is_some() || request.pdf_compression.is_some() {
            let [input] = request.inputs.as_slice() else {
                return Err("Select a single PDF.".into());
            };
            let output = request.output.ok_or("Choose a destination.")?;
            if let Some(pages) = request.pages {
                let action = match pages.action {
                    PdfPageAction::Keep => PageAction::Keep,
                    PdfPageAction::Remove => PageAction::Remove,
                    PdfPageAction::Split => PageAction::Split,
                };
                let count = conversion::organize_document(
                    input,
                    &output,
                    action,
                    &pages.selection,
                    pages.rotation,
                    &pages.rotation_pages,
                )
                .map_err(|error| error.to_string())?;
                return Ok(ConversionReport {
                    size: Some(measured(&output)),
                    output,
                    converted: count,
                    skipped: 0,
                    failures: Vec::new(),
                });
            }
            if let Some(options) = request.pdf_compression {
                let level = match options.level {
                    PdfLevel::Light => CompressionLevel::Light,
                    PdfLevel::Balanced => CompressionLevel::Balanced,
                    PdfLevel::Strong => CompressionLevel::Strong,
                };
                let size = conversion::compress_document(input, &output, level, options.target)
                    .map_err(|error| error.to_string())?;
                return Ok(ConversionReport {
                    output,
                    converted: 1,
                    skipped: 0,
                    failures: Vec::new(),
                    size: Some(SizeReport {
                        before: size.before,
                        after: size.after,
                        target_reached: size.target_reached,
                    }),
                });
            }
            return Err("Select a PDF operation.".into());
        }

        let format = Format::from(request.format);
        let on_progress = |progress: BatchProgress| {
            let (size, error) = match progress.result {
                Ok(size) => (Some(size), None),
                Err(error) => (None, Some(error)),
            };
            // A lost progress event only delays the row update until the end.
            let _ = app.emit(
                "conversion-progress",
                FileProgress {
                    path: progress.input,
                    done: progress.done,
                    total: progress.total,
                    size,
                    error,
                    skipped: progress.skipped,
                    kept: false,
                    output: None,
                },
            );
        };
        let result = match request.export_options() {
            Some(options) => conversion::convert_with_options(
                &request.inputs,
                Some(format),
                request.output,
                request.compress,
                &options,
                &on_progress,
            ),
            None => conversion::convert_with_progress(
                &request.inputs,
                Some(format),
                request.quality,
                request.output,
                request.compress,
                &on_progress,
            ),
        }
        .map_err(|error| error.to_string())?;

        Ok(match result {
            ConversionOutcome::Saved(output) => ConversionReport {
                size: Some(measured(&output)),
                output,
                converted: 1,
                skipped: 0,
                failures: Vec::new(),
            },
            ConversionOutcome::Batch(report) => ConversionReport {
                // Only this batch's files: the folder may already hold others.
                size: Some(SizeReport {
                    before,
                    after: report.written,
                    target_reached: None,
                }),
                output: report.output,
                converted: report.converted,
                skipped: report.skipped,
                failures: report.failures,
            },
        })
    })
    .await
    .map_err(|error| error.to_string())?
}

#[derive(Deserialize)]
struct PreviewRequest {
    path: PathBuf,
    format: OutputFormat,
    image: ImageSettings,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct PreviewReport {
    /// The output at preview size, as a data URL in the output format.
    output: String,
    /// Size of the full output file.
    estimated_bytes: u64,
    /// Whether the estimate comes from encoding the whole image.
    exact: bool,
    /// Size of the full output.
    width: u32,
    height: u32,
    source_width: u32,
    source_height: u32,
}

/// Encodes one image in memory, at most 1600 px on its longest side, to show
/// it after the current settings. `preview_source` gives the before.
#[tauri::command]
async fn preview(request: PreviewRequest) -> Result<PreviewReport, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let format = Format::from(request.format);
        let options = ImageOptions::from(request.image);
        let preview = conversion::preview(&request.path, format, &options)
            .map_err(|error| error.to_string())?;
        let mime = match format {
            Format::Webp => "image/webp",
            Format::Jpg => "image/jpeg",
            _ => "image/png",
        };
        Ok(PreviewReport {
            output: format!("data:{mime};base64,{}", base64(&preview.output)),
            estimated_bytes: preview.estimated_bytes,
            exact: preview.exact,
            width: preview.width,
            height: preview.height,
            source_width: preview.source_width,
            source_height: preview.source_height,
        })
    })
    .await
    .map_err(|error| error.to_string())?
}

/// The source of the preview as PNG bytes, without base64: the page shows it
/// before the output is encoded.
#[tauri::command]
async fn preview_source(path: PathBuf) -> Result<tauri::ipc::Response, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let png = conversion::preview_source(&path).map_err(|error| error.to_string())?;
        Ok(tauri::ipc::Response::new(png.as_ref().clone()))
    })
    .await
    .map_err(|error| error.to_string())?
}

/// Decodes the files one may step to next, so their preview shows at once.
#[tauri::command]
async fn prefetch_preview(paths: Vec<PathBuf>) {
    let _ = tauri::async_runtime::spawn_blocking(move || {
        for path in paths {
            let _ = conversion::prefetch_preview(&path);
        }
    })
    .await;
}

#[derive(Serialize)]
struct ImageInfo {
    path: PathBuf,
    size: u64,
    /// Orientation applied; null when the header cannot tell (HEIC).
    width: Option<u32>,
    height: Option<u32>,
}

/// Every image of the selection (folders opened, one level), with its pixel size.
#[tauri::command]
async fn image_info(paths: Vec<PathBuf>) -> Vec<ImageInfo> {
    tauri::async_runtime::spawn_blocking(move || {
        let mut images = Vec::new();
        for path in paths {
            if path.is_dir() {
                let mut children: Vec<PathBuf> = fs::read_dir(&path)
                    .map(|entries| {
                        entries
                            .flatten()
                            .map(|entry| entry.path())
                            .filter(|child| child.is_file() && is_image(child))
                            .collect()
                    })
                    .unwrap_or_default();
                children.sort();
                images.extend(children);
            } else if is_image(&path) {
                images.push(path);
            }
        }
        images
            .into_iter()
            .map(|path| {
                let size = conversion::image_size(&path);
                ImageInfo {
                    size: fs::metadata(&path).map(|meta| meta.len()).unwrap_or(0),
                    width: size.map(|(width, _)| width),
                    height: size.map(|(_, height)| height),
                    path,
                }
            })
            .collect()
    })
    .await
    .unwrap_or_default()
}

// ---------------------------------------------------------------- videos

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct VideoDetails {
    path: PathBuf,
    size: u64,
    /// In seconds.
    duration: f64,
    /// As displayed, rotation applied.
    width: u32,
    height: u32,
    fps: f64,
    has_audio: bool,
    /// Of the video track, in kb/s; 0 when unknown.
    bitrate: u32,
    audio_bitrate: u32,
    codec: String,
    audio_codec: String,
}

/// Whether FFmpeg was found on this computer: videos cannot be read without it.
#[tauri::command]
async fn video_support() -> bool {
    tauri::async_runtime::spawn_blocking(conversion::video_available)
        .await
        .unwrap_or(false)
}

/// Length and size of every video of the selection. Files FFmpeg cannot read
/// are left out: the conversion reports them on their row.
#[tauri::command]
async fn video_info(paths: Vec<PathBuf>) -> Vec<VideoDetails> {
    tauri::async_runtime::spawn_blocking(move || {
        paths
            .iter()
            .filter(|path| conversion::is_video(path))
            .filter_map(|path| conversion::video_info(path).ok())
            .map(|info| VideoDetails {
                path: info.path,
                size: info.size,
                duration: info.duration,
                width: info.width,
                height: info.height,
                fps: info.fps,
                has_audio: info.has_audio,
                bitrate: info.bitrate,
                audio_bitrate: info.audio_bitrate,
                codec: info.codec,
                audio_codec: info.audio_codec,
            })
            .collect()
    })
    .await
    .unwrap_or_default()
}

#[derive(Deserialize, Clone, Copy)]
#[serde(rename_all = "lowercase")]
enum VideoKind {
    Mp4,
    Lighter,
    Webm,
    Gif,
    /// An animated WebP.
    Webp,
    Audio,
}

#[derive(Deserialize, Clone, Copy)]
#[serde(rename_all = "lowercase")]
enum AudioPolicy {
    Keep,
    Light,
    Remove,
}

#[derive(Deserialize)]
struct VideoRequest {
    inputs: Vec<PathBuf>,
    /// The folder the videos are written in; next to the first one when absent.
    output: Option<PathBuf>,
    kind: VideoKind,
    quality: u8,
    /// Shortest side in pixels; 0 keeps the original.
    max_height: u32,
    /// 0 keeps the original.
    fps: u32,
    audio: AudioPolicy,
    normalize: bool,
    keep_date: bool,
    eco: bool,
    #[serde(default)]
    name_pattern: Option<String>,
    #[serde(default)]
    collision: Option<CollisionPolicy>,
    #[serde(default)]
    export_date: Option<String>,
    /// The part of some videos to keep: path, start and end in seconds.
    #[serde(default)]
    trims: Vec<(PathBuf, f64, f64)>,
}

/// Sent on `video-progress` while a video is being encoded.
#[derive(Clone, Serialize)]
struct VideoAdvance {
    path: PathBuf,
    /// 0 to 1.
    fraction: f32,
}

#[derive(Serialize)]
struct VideoConversionReport {
    output: PathBuf,
    converted: usize,
    skipped: usize,
    failures: Vec<(PathBuf, String)>,
    size: Option<SizeReport>,
    /// Stopped by the user: the videos already written stay.
    cancelled: bool,
}

/// Set by `cancel_conversion`, read by the video batch that is running.
static CANCEL: AtomicBool = AtomicBool::new(false);

/// The reasons a video can fail, as one stable English sentence each: the
/// interface translates them (see ui/i18n/errors.ts). FFmpeg's own messages
/// are reduced to the few people can act on.
fn video_error(error: &str) -> String {
    match error {
        error if error.contains("libvpx-vp9") => "This FFmpeg cannot write WebM.".into(),
        error if error.contains("Invalid data found") || error.contains("moov atom not found") => {
            "This file is unreadable or damaged.".into()
        }
        error => error.to_string(),
    }
}

/// Stops the video batch in progress, if any.
#[tauri::command]
fn cancel_conversion() {
    CANCEL.store(true, Ordering::Relaxed);
}

#[tauri::command]
async fn convert_videos(
    app: AppHandle,
    request: VideoRequest,
) -> Result<VideoConversionReport, String> {
    tauri::async_runtime::spawn_blocking(move || {
        CANCEL.store(false, Ordering::Relaxed);
        let options = VideoOptions {
            output: match request.kind {
                VideoKind::Mp4 => VideoOutput::Mp4,
                VideoKind::Lighter => VideoOutput::Lighter,
                VideoKind::Webm => VideoOutput::Webm,
                VideoKind::Gif => VideoOutput::Gif,
                VideoKind::Webp => VideoOutput::AnimatedWebp,
                VideoKind::Audio => VideoOutput::Audio,
            },
            quality: request.quality.clamp(1, 100),
            max_height: request.max_height,
            fps: request.fps,
            audio: match request.audio {
                AudioPolicy::Keep => AudioTrack::Keep,
                AudioPolicy::Light => AudioTrack::Light,
                AudioPolicy::Remove => AudioTrack::Remove,
            },
            normalize: request.normalize,
            keep_date: request.keep_date,
            eco: request.eco,
            name_pattern: request
                .name_pattern
                .filter(|pattern| !pattern.trim().is_empty())
                .unwrap_or_else(|| "{nom}".into()),
            collision: match request.collision {
                Some(CollisionPolicy::Replace) => Collision::Replace,
                Some(CollisionPolicy::Skip) => Collision::Skip,
                _ => Collision::Rename,
            },
            date: request.export_date.unwrap_or_default(),
            trims: request
                .trims
                .into_iter()
                .map(|(path, start, end)| (path, Trim { start, end }))
                .collect::<HashMap<_, _>>(),
        };
        let on_progress = |progress: VideoProgress| {
            // A lost event only delays the row update.
            let Some(result) = progress.result else {
                let _ = app.emit(
                    "video-progress",
                    VideoAdvance {
                        path: progress.input,
                        fraction: progress.fraction,
                    },
                );
                return;
            };
            let (size, error) = match result {
                Ok(size) => (Some(size), None),
                Err(error) => (None, Some(video_error(&error))),
            };
            let _ = app.emit(
                "conversion-progress",
                FileProgress {
                    path: progress.input,
                    done: progress.done,
                    total: progress.total,
                    size,
                    error,
                    skipped: progress.skipped,
                    kept: progress.kept,
                    output: progress.output,
                },
            );
        };
        let report = conversion::convert_videos(
            &request.inputs,
            &options,
            request.output,
            &CANCEL,
            &on_progress,
        )
        .map_err(|error| video_error(&error.to_string()))?;
        // Only the videos that were written count on both sides of the comparison.
        let failed: Vec<&PathBuf> = report.batch.failures.iter().map(|(path, _)| path).collect();
        let before = if report.cancelled {
            0
        } else {
            request
                .inputs
                .iter()
                .filter(|input| !failed.contains(input))
                .map(|input| path_size(input))
                .sum()
        };
        Ok(VideoConversionReport {
            size: (before > 0).then_some(SizeReport {
                before,
                after: report.batch.written,
                target_reached: None,
            }),
            output: report.batch.output,
            converted: report.batch.converted,
            skipped: report.batch.skipped,
            failures: report
                .batch
                .failures
                .into_iter()
                .map(|(path, error)| (path, video_error(&error)))
                .collect(),
            cancelled: report.cancelled,
        })
    })
    .await
    .map_err(|error| error.to_string())?
}

// The FFmpeg source archive for the system being built, on each release.
#[cfg(all(target_os = "macos", target_arch = "aarch64"))]
macro_rules! ffmpeg_archive {
    () => {
        "taitos-ffmpeg-darwin-arm64-source.tar"
    };
}
#[cfg(all(target_os = "macos", not(target_arch = "aarch64")))]
macro_rules! ffmpeg_archive {
    () => {
        "taitos-ffmpeg-darwin-x64-source.tar"
    };
}
#[cfg(all(target_os = "windows", target_arch = "aarch64"))]
macro_rules! ffmpeg_archive {
    () => {
        "taitos-ffmpeg-win32-arm64-source.tar"
    };
}
#[cfg(all(target_os = "windows", not(target_arch = "aarch64")))]
macro_rules! ffmpeg_archive {
    () => {
        "taitos-ffmpeg-win32-x64-source.tar"
    };
}

/// What the About window says about FFmpeg, the separate program the app runs.
/// Each system ships its own build, with its own source archive. In English:
/// the native menu is built before the interface knows its language.
#[cfg(target_os = "macos")]
const FFMPEG_CREDIT: &str = concat!(
    "Uses FFmpeg under the LGPL v3. Source: github.com/seydx/jellyfin-ffmpeg (d26763e), ",
    "also provided with the app (",
    ffmpeg_archive!(),
    ", on the Releases page of github.com/vittoriobusatta/taitos). Licenses: ffmpeg/NOTICE.md, ",
    "ffmpeg/THIRD-PARTY-NOTICES.md and licenses/THIRD-PARTY-NOTICES.md, in the app's resources."
);
#[cfg(target_os = "windows")]
const FFMPEG_CREDIT: &str = concat!(
    "Uses FFmpeg under the LGPL v3. Source: github.com/seydx/jellyfin-ffmpeg (133f85c), ",
    "built by github.com/seydx/ffmpeg-msvc-prebuilt, also provided with the app (",
    ffmpeg_archive!(),
    ", on the Releases page of github.com/vittoriobusatta/taitos). Licenses: ffmpeg/NOTICE.md, ",
    "ffmpeg/THIRD-PARTY-NOTICES.md and licenses/THIRD-PARTY-NOTICES.md, in the app's resources."
);
#[cfg(not(any(target_os = "macos", target_os = "windows")))]
const FFMPEG_CREDIT: &str = "Uses the system's FFmpeg for video. Licenses of the app's \
components: licenses/THIRD-PARTY-NOTICES.md, in its resources.";

/// The languages of the interface, each in its own words, as in `ui/i18n`.
const LANGUAGES: [(&str, &str); 5] = [
    ("fr", "Français"),
    ("en", "English"),
    ("es", "Español"),
    ("de", "Deutsch"),
    ("pt-BR", "Português (Brasil)"),
];
/// The menu ids of the language choices: `language:fr`, `language:system`…
const LANGUAGE_ID: &str = "language:";

/// The Language menu, kept to show the interface's choice in it.
struct LanguageMenu(tauri::menu::Submenu<tauri::Wry>);

/// The Language menu: the system's language, then each language of the app. Its
/// labels are in English until the interface, once it knows its language,
/// writes them in it (see `show_language`).
fn language_menu(app: &AppHandle) -> tauri::Result<tauri::menu::Submenu<tauri::Wry>> {
    use tauri::menu::{CheckMenuItem, PredefinedMenuItem, Submenu};
    let submenu = Submenu::with_id(app, "language", "Language", true)?;
    let choice = |code: &str, name: &str| {
        let id = format!("{LANGUAGE_ID}{code}");
        CheckMenuItem::with_id(app, id, name, true, false, None::<&str>)
    };
    submenu.append(&choice("system", "System language")?)?;
    submenu.append(&PredefinedMenuItem::separator(app)?)?;
    for (code, name) in LANGUAGES {
        submenu.append(&choice(code, name)?)?;
    }
    Ok(submenu)
}

/// The menu ids of the appearance choices: `appearance:system`, `appearance:dark`…
const APPEARANCE_ID: &str = "appearance:";
/// The appearances, with their labels in English until the interface writes them in its language.
const APPEARANCES: [(&str, &str); 3] = [("system", "System"), ("light", "Light"), ("dark", "Dark")];

/// The Appearance menu, kept to tick the choice and write its labels.
struct AppearanceMenu(tauri::menu::Submenu<tauri::Wry>);

/// The Appearance menu: follow the system, or always light, or always dark.
fn appearance_menu(app: &AppHandle) -> tauri::Result<tauri::menu::Submenu<tauri::Wry>> {
    use tauri::menu::{CheckMenuItem, PredefinedMenuItem, Submenu};
    let submenu = Submenu::with_id(app, "appearance", "Appearance", true)?;
    for (index, (choice, label)) in APPEARANCES.into_iter().enumerate() {
        let id = format!("{APPEARANCE_ID}{choice}");
        submenu.append(&CheckMenuItem::with_id(
            app,
            id,
            label,
            true,
            false,
            None::<&str>,
        )?)?;
        if index == 0 {
            submenu.append(&PredefinedMenuItem::separator(app)?)?;
        }
    }
    Ok(submenu)
}

/// Where the appearance chosen in the menu is kept between launches. Rust keeps
/// it, not the interface, so the window opens in it before the page loads.
fn appearance_file(app: &AppHandle) -> Option<PathBuf> {
    app.path()
        .app_config_dir()
        .ok()
        .map(|dir| dir.join("appearance"))
}

/// The saved appearance: `light`, `dark`, or `system` when none was chosen.
fn saved_appearance(app: &AppHandle) -> String {
    appearance_file(app)
        .and_then(|file| std::fs::read_to_string(file).ok())
        .map(|text| text.trim().to_string())
        .filter(|choice| APPEARANCES.iter().any(|(id, _)| id == choice))
        .unwrap_or_else(|| "system".to_string())
}

/// Puts the windows, their title bars and the interface (through
/// `prefers-color-scheme`) in an appearance, and ticks it in the menu.
fn apply_appearance(app: &AppHandle, choice: &str) {
    use tauri::Theme;
    app.set_theme(match choice {
        "light" => Some(Theme::Light),
        "dark" => Some(Theme::Dark),
        _ => None,
    });
    let Some(menu) = app.try_state::<AppearanceMenu>() else {
        return;
    };
    for item in menu.0.items().unwrap_or_default() {
        if let Some(check) = item.as_check_menuitem() {
            let id = check.id().as_ref().trim_start_matches(APPEARANCE_ID);
            let _ = check.set_checked(id == choice);
        }
    }
}

/// Keeps and applies an appearance picked in the menu.
fn choose_appearance(app: &AppHandle, choice: &str) {
    if let Some(file) = appearance_file(app) {
        if choice == "system" {
            let _ = std::fs::remove_file(file);
        } else if let Some(dir) = file.parent()
            && std::fs::create_dir_all(dir).is_ok()
        {
            let _ = std::fs::write(file, choice);
        }
    }
    apply_appearance(app, choice);
}

/// Writes the Appearance menu in the interface's language: `labels` are the
/// labels of System, Light and Dark, in that order.
#[tauri::command]
fn show_appearance(
    menu: tauri::State<AppearanceMenu>,
    title: String,
    labels: Vec<String>,
) -> Result<(), String> {
    let show = || -> tauri::Result<()> {
        menu.0.set_text(&title)?;
        for item in menu.0.items()? {
            let Some(check) = item.as_check_menuitem() else {
                continue;
            };
            let id = check.id().as_ref().trim_start_matches(APPEARANCE_ID);
            if let Some(label) = APPEARANCES
                .iter()
                .position(|(choice, _)| *choice == id)
                .and_then(|index| labels.get(index))
            {
                check.set_text(label)?;
            }
        }
        Ok(())
    };
    show().map_err(|error| error.to_string())
}

/// The menu id of Check for Updates…, which asks the interface to look for a
/// new version (see ui/components/UpdateBanner.tsx).
const CHECK_UPDATES_ID: &str = "check-updates";

/// Check for Updates…, kept to write its label in the interface's language.
struct CheckUpdatesItem(tauri::menu::MenuItem<tauri::Wry>);

/// Writes Check for Updates… in the interface's language.
#[tauri::command]
fn show_check_updates(item: tauri::State<CheckUpdatesItem>, label: String) -> Result<(), String> {
    item.0.set_text(label).map_err(|error| error.to_string())
}

/// Tauri's default menu, with the FFmpeg credit in the About window, Check for
/// Updates… right after About, and the Language and Appearance menus. On macOS
/// they are in the app menu, the credit as credits; on other systems About and
/// Check for Updates… are in the Help menu, the credit as comments, and
/// Language and Appearance are menus of their own before Help.
fn app_menu(app: &AppHandle) -> tauri::Result<tauri::menu::Menu<tauri::Wry>> {
    use tauri::menu::{AboutMetadata, Menu, MenuItem, PredefinedMenuItem};
    let menu = Menu::default(app)?;
    let info = app.package_info();
    let about = PredefinedMenuItem::about(
        app,
        None,
        Some(AboutMetadata {
            name: Some(info.name.clone()),
            version: Some(info.version.to_string()),
            copyright: app.config().bundle.copyright.clone(),
            credits: cfg!(target_os = "macos").then(|| FFMPEG_CREDIT.to_string()),
            comments: (!cfg!(target_os = "macos")).then(|| FFMPEG_CREDIT.to_string()),
            ..Default::default()
        }),
    )?;
    let check_updates = MenuItem::with_id(
        app,
        CHECK_UPDATES_ID,
        "Check for Updates…",
        true,
        None::<&str>,
    )?;
    let languages = language_menu(app)?;
    let appearance = appearance_menu(app)?;
    #[cfg(target_os = "macos")]
    let submenu = menu.items()?.into_iter().next();
    #[cfg(not(target_os = "macos"))]
    let submenu = menu.get(tauri::menu::HELP_SUBMENU_ID);
    if let Some(submenu) = submenu.as_ref().and_then(|item| item.as_submenu()) {
        submenu.remove_at(0)?;
        submenu.insert(&about, 0)?;
        submenu.insert(&check_updates, 1)?;
        // After About, Check for Updates… and their separator.
        #[cfg(target_os = "macos")]
        submenu.insert_items(
            &[
                &languages,
                &appearance,
                &PredefinedMenuItem::separator(app)?,
            ],
            3,
        )?;
    }
    #[cfg(not(target_os = "macos"))]
    {
        let help = menu.items()?.len().saturating_sub(1);
        menu.insert_items(&[&languages, &appearance], help)?;
    }
    app.manage(LanguageMenu(languages));
    app.manage(AppearanceMenu(appearance));
    app.manage(CheckUpdatesItem(check_updates));
    Ok(menu)
}

/// Shows the interface's language in the Language menu, in that language:
/// `choice` is a language code, or `system` when the app follows the system.
#[tauri::command]
fn show_language(
    menu: tauri::State<LanguageMenu>,
    choice: String,
    title: String,
    system: String,
) -> Result<(), String> {
    let show = || -> tauri::Result<()> {
        menu.0.set_text(&title)?;
        for item in menu.0.items()? {
            let Some(check) = item.as_check_menuitem() else {
                continue;
            };
            let id = check.id().as_ref().trim_start_matches(LANGUAGE_ID);
            if id == "system" {
                check.set_text(&system)?;
            }
            check.set_checked(id == choice)?;
        }
        Ok(())
    };
    show().map_err(|error| error.to_string())
}

/// Whether this is a development build (`tauri dev`), so the interface can tell
/// it apart from the installed app.
#[tauri::command]
fn is_dev_build() -> bool {
    cfg!(debug_assertions)
}

fn main() {
    tauri::Builder::default()
        .menu(app_menu)
        // The interface switches language, then shows it in the menu again.
        .on_menu_event(|app, event| {
            let id = event.id().as_ref();
            if let Some(choice) = id.strip_prefix(LANGUAGE_ID) {
                let _ = app.emit("language-chosen", choice);
            } else if let Some(choice) = id.strip_prefix(APPEARANCE_ID) {
                choose_appearance(app, choice);
            } else if id == CHECK_UPDATES_ID {
                let _ = app.emit("check-updates", ());
            }
        })
        .plugin(tauri_plugin_dialog::init())
        // Relaunches the app once an update is installed (see ui/components/UpdateBanner.tsx).
        .plugin(tauri_plugin_process::init())
        .register_asynchronous_uri_scheme_protocol("media", |context, request, responder| {
            let app = context.app_handle().clone();
            // Off the main thread: a piece of a video takes a moment to read.
            std::thread::spawn(move || responder.respond(media_response(&app, &request)));
        })
        .setup(|app| {
            // Updates from the GitHub releases, signed with the key in tauri.conf.json
            // (plugins.updater). See docs/releasing.md.
            #[cfg(desktop)]
            app.handle()
                .plugin(tauri_plugin_updater::Builder::new().build())?;
            // A development build says so in its title, next to the installed app.
            if cfg!(debug_assertions)
                && let Some(window) = app.get_webview_window("main")
            {
                let _ = window.set_title("Taitos (dev)");
            }
            // The appearance picked in the menu, if any, before the page shows.
            apply_appearance(app.handle(), &saved_appearance(app.handle()));
            sweep_staging(app.handle());
            // The FFmpeg shipped with the app (see scripts/fetch-ffmpeg.mjs), the only
            // one used on macOS and Windows.
            if let Ok(resources) = app.path().resource_dir() {
                conversion::set_video_tools_folder(resources.join("ffmpeg"));
            }
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            cancel_conversion,
            convert_videos,
            describe_inputs,
            discard_staged,
            image_info,
            is_dev_build,
            pdf_page_count,
            place_outputs,
            preview,
            preview_source,
            prefetch_preview,
            reveal_in_folder,
            run_conversion,
            show_appearance,
            show_check_updates,
            show_language,
            staging_folder,
            thumbnail,
            video_frames,
            video_info,
            video_support
        ])
        .run(tauri::generate_context!())
        .expect("Could not start the converter");
}
