mod batch;
mod options;
mod pdf;
mod pdf_compression;
mod pdf_pages;
mod raster;
mod render;
mod thumbnail;
mod video;

/// The threads a calm conversion uses: about a third of the cores, between 1
/// and 4. Slower, but the computer stays cool and quiet.
pub(crate) fn calm_threads() -> usize {
    std::thread::available_parallelism()
        .map_or(4, |count| count.get())
        .div_euclid(3)
        .clamp(1, 4)
}

use std::{
    error::Error,
    io::Write,
    path::{Path, PathBuf},
};

use clap::ValueEnum;

use self::pdf::{assemble_pdf, export_pdf};

pub use options::{
    Collision, ExportOptions, ImageOptions, Metadata, NameParts, PREVIEW_SIDE, Preview, fit_size,
    image_size, prefetch_preview, preview, preview_source, render_name,
};
pub use pdf_compression::{CompressionLevel, compress_document};
pub use pdf_pages::{PageAction, organize_document, page_count};
pub use thumbnail::thumbnail;
pub use video::{
    AudioTrack, Trim, VIDEO_EXTENSIONS, VideoInfo, VideoOptions, VideoOutput, VideoProgress,
    VideoReport, convert_videos, ffmpeg_path, is_video, list_videos, set_video_tools_folder,
    video_available, video_frames, video_info, video_thumbnail, webm_available,
};

type ConversionResult<T> = Result<T, Box<dyn Error>>;

#[derive(Clone, Copy, PartialEq, Eq, ValueEnum)]
pub enum Format {
    Webp,
    Png,
    #[value(alias = "jpeg")]
    Jpg,
    Pdf,
}

impl Format {
    fn extension(self) -> &'static str {
        match self {
            Self::Webp => "webp",
            Self::Png => "png",
            Self::Jpg => "jpg",
            Self::Pdf => "pdf",
        }
    }
}

pub enum ConversionOutcome {
    Saved(PathBuf),
    Batch(BatchReport),
}

pub struct BatchReport {
    pub output: PathBuf,
    pub converted: usize,
    /// Images left out because their output name was taken ([`Collision::Skip`]).
    pub skipped: usize,
    /// Total size in bytes of the files written by this batch.
    pub written: u64,
    pub failures: Vec<(PathBuf, String)>,
}

/// Sent once per image of a batch, as soon as that image is finished.
#[derive(Clone)]
pub struct BatchProgress {
    pub input: PathBuf,
    /// Images finished so far, this one included.
    pub done: usize,
    pub total: usize,
    /// Size in bytes of the written file, or why it failed.
    pub result: Result<u64, String>,
    /// The image was left out: its output name was taken ([`Collision::Skip`]).
    pub skipped: bool,
}

pub fn convert(
    input_paths: &[PathBuf],
    format: Option<Format>,
    quality: Option<u8>,
    output: Option<PathBuf>,
    compress: bool,
) -> ConversionResult<ConversionOutcome> {
    convert_with_progress(input_paths, format, quality, output, compress, &|_| {})
}

/// Same as [`convert`], and reports each image of a batch as soon as it is done.
pub fn convert_with_progress(
    input_paths: &[PathBuf],
    format: Option<Format>,
    quality: Option<u8>,
    output: Option<PathBuf>,
    compress: bool,
    on_progress: &(dyn Fn(BatchProgress) + Sync),
) -> ConversionResult<ConversionOutcome> {
    run(
        input_paths,
        format,
        quality,
        output,
        compress,
        None,
        on_progress,
    )
}

/// Same as [`convert_with_progress`], with export settings for image output:
/// quality, size, metadata, and the names of batch outputs. PDF output ignores them.
pub fn convert_with_options(
    input_paths: &[PathBuf],
    format: Option<Format>,
    output: Option<PathBuf>,
    compress: bool,
    options: &ExportOptions,
    on_progress: &(dyn Fn(BatchProgress) + Sync),
) -> ConversionResult<ConversionOutcome> {
    options.validate()?;
    run(
        input_paths,
        format,
        None,
        output,
        compress,
        Some(options),
        on_progress,
    )
}

fn run(
    input_paths: &[PathBuf],
    format: Option<Format>,
    quality: Option<u8>,
    output: Option<PathBuf>,
    compress: bool,
    options: Option<&ExportOptions>,
    on_progress: &(dyn Fn(BatchProgress) + Sync),
) -> ConversionResult<ConversionOutcome> {
    let Some(input) = input_paths.first() else {
        return Err("Provide at least one input file or folder.".into());
    };
    if quality.is_some_and(|value| value > 100) {
        return Err("Quality must be between 0 and 100.".into());
    }
    let includes_pdf = input_paths
        .iter()
        .any(|path| !path.is_dir() && is_pdf(path));
    let format = format.unwrap_or(if compress && includes_pdf {
        Format::Pdf
    } else {
        Format::Webp
    });

    if quality.is_some() && matches!(format, Format::Png | Format::Pdf) {
        return Err("--quality is available for JPEG and WebP output.".into());
    }
    if compress && format == Format::Png {
        return Err("Use --compress with JPEG, WebP or PDF output.".into());
    }
    let quality = quality
        .or_else(|| (compress && matches!(format, Format::Jpg | Format::Webp)).then_some(75));
    let options = match options {
        Some(options) => options.clone(),
        None => ExportOptions::legacy(format, quality),
    };
    // PDF pages exported as images keep their own encoder: give it the quality.
    let quality = match format {
        Format::Jpg => Some(options.image.quality),
        Format::Webp if !options.image.lossless => Some(options.image.quality),
        _ => quality,
    };

    if includes_pdf && format != Format::Pdf {
        if input_paths.len() != 1 {
            return Err(
                "Use one PDF input to export pages, or select --format pdf to merge.".into(),
            );
        }
        let output = output.unwrap_or_else(|| output_with_suffix(input, "-pages", None));
        export_pdf(input, &output, format, quality)?;
        return Ok(ConversionOutcome::Saved(output));
    }

    let includes_folder = input_paths.iter().any(|path| path.is_dir());
    if format == Format::Pdf && includes_folder {
        return Err("List the individual image or PDF files when creating a PDF.".into());
    }
    if format != Format::Pdf && (input_paths.len() > 1 || includes_folder) {
        return batch::convert_images(input_paths, format, &options, output, on_progress)
            .map(ConversionOutcome::Batch);
    }
    if includes_pdf && input_paths.len() == 1 && !compress {
        return Err("Add another input to merge, or use --compress for a single PDF.".into());
    }

    let output = output.unwrap_or_else(|| {
        let extension = format.extension();
        if compress {
            output_with_suffix(input, "-compressed", Some(extension))
        } else if includes_pdf {
            output_with_suffix(input, "-merged", Some(extension))
        } else {
            input.with_extension(extension)
        }
    });
    let extension = output.extension().and_then(|value| value.to_str());
    let expected = format.extension();
    if !extension.is_some_and(|value| {
        value.eq_ignore_ascii_case(expected)
            || (format == Format::Jpg && value.eq_ignore_ascii_case("jpeg"))
    }) {
        return Err(format!("The output file must have the .{expected} extension.").into());
    }

    if let Ok(destination) = output.canonicalize() {
        for input in input_paths {
            if input.canonicalize()? == destination {
                return Err("Choose an output path different from the input.".into());
            }
        }
    }

    let mut file = tempfile::NamedTempFile::new_in(output_parent(&output))?;
    if format == Format::Pdf {
        assemble_pdf(input_paths, compress, &mut file)?;
    } else {
        let encoded = options::encode_file(input, format, options.options_for(input))?;
        file.write_all(&encoded.data)?;
    }
    file.persist(&output)?;
    Ok(ConversionOutcome::Saved(output))
}

fn output_with_suffix(input: &Path, suffix: &str, extension: Option<&str>) -> PathBuf {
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

fn output_parent(path: &Path) -> &Path {
    path.parent()
        .filter(|parent| !parent.as_os_str().is_empty())
        .unwrap_or_else(|| Path::new("."))
}
