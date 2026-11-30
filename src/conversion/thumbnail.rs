use std::path::Path;

use image::codecs::jpeg::JpegEncoder;

use super::{
    ConversionResult, is_pdf,
    raster::{on_white, open_image},
    render::Renderer,
    video::{is_video, video_thumbnail},
};

/// A small JPEG preview whose longest side is at most `max` pixels.
///
/// For a PDF, the preview is its first page; for a video, a frame from its start.
pub fn thumbnail(path: &Path, max: u32) -> ConversionResult<Vec<u8>> {
    if is_video(path) {
        return video_thumbnail(path, max);
    }
    let image = if is_pdf(path) {
        Renderer::open(path)?.first_page(max)?
    } else {
        open_image(path)?.thumbnail(max, max)
    };
    let mut bytes = Vec::new();
    JpegEncoder::new_with_quality(&mut bytes, 82).encode_image(&on_white(&image))?;
    Ok(bytes)
}
