use std::path::PathBuf;

use clap::Parser;

use project_x::conversion::{Collision, Format, Metadata};

#[derive(Parser)]
#[command(about = "Taitos: convert images and PDFs locally.")]
pub(crate) struct OptionsArgs {
    /// Input files or folders. Folders include PNG, JPEG, WebP, HEIC and HEIF images.
    #[arg(required = true, value_name = "INPUT")]
    pub(crate) input_paths: Vec<PathBuf>,

    /// Output format. Defaults to WebP, or PDF when compressing a PDF.
    #[arg(long, value_enum)]
    pub(crate) format: Option<Format>,

    /// Reduce JPEG, WebP or PDF file size.
    #[arg(long)]
    pub(crate) compress: bool,

    /// Compression quality for JPEG and WebP.
    #[arg(long, value_parser = clap::value_parser!(u8).range(0..=100))]
    pub(crate) quality: Option<u8>,

    /// Output file, or folder for an image batch or PDF page export.
    #[arg(long, value_name = "PATH")]
    pub(crate) output: Option<PathBuf>,

    /// WebP only: keep every pixel (quality is then ignored).
    #[arg(long)]
    pub(crate) lossless: bool,

    /// WebP only: 0 (fast) to 6 (smallest file).
    #[arg(long, value_parser = clap::value_parser!(u8).range(0..=6))]
    pub(crate) effort: Option<u8>,

    /// Shrink images so that their longest side is at most this many pixels.
    #[arg(long, value_name = "PX")]
    pub(crate) max_side: Option<u32>,

    /// Metadata to keep in image output.
    #[arg(long, value_enum)]
    pub(crate) metadata: Option<Metadata>,

    /// Names of batch outputs, without extension. Tokens: {name}, {date}, {width},
    /// {quality}, and the position as n in braces; the French {nom}, {largeur} and
    /// {qualité} work too.
    #[arg(long, value_name = "PATTERN")]
    pub(crate) name: Option<String>,

    /// What to do when a batch output name is taken.
    #[arg(long, value_enum)]
    pub(crate) on_conflict: Option<Collision>,
}

impl OptionsArgs {
    /// Whether any export setting beyond `--quality` was given.
    pub(crate) fn has_export_options(&self) -> bool {
        self.lossless
            || self.effort.is_some()
            || self.max_side.is_some()
            || self.metadata.is_some()
            || self.name.is_some()
            || self.on_conflict.is_some()
    }
}
