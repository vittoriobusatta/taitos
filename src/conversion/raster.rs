use std::{fs, io::Write, path::Path};

use image::{DynamicImage, ImageFormat, RgbImage, codecs::jpeg::JpegEncoder};

use super::{ConversionResult, Format, video::decode_still};

pub(super) fn open_image(path: &Path) -> ConversionResult<DynamicImage> {
    let result = if is_heif(path) {
        open_heif(path)
    } else {
        image::open(path).map_err(Into::into)
    };
    result.map_err(|error| format!("{}: {error}", path.display()).into())
}

pub(super) fn is_heif(path: &Path) -> bool {
    path.extension().is_some_and(|extension| {
        extension.eq_ignore_ascii_case("heic") || extension.eq_ignore_ascii_case("heif")
    })
}

/// With the `heic` feature, libheif decodes the photo; FFmpeg, shipped with the
/// app for videos, is the fallback, so that a default build reads HEIC too.
#[cfg(feature = "heic")]
fn open_heif(path: &Path) -> ConversionResult<DynamicImage> {
    static HOOKS: std::sync::Once = std::sync::Once::new();
    HOOKS.call_once(|| {
        libheif_rs::integration::image::register_heif_decoding_hook();
        libheif_rs::integration::image::register_heic_decoding_hook();
    });
    image::open(path).or_else(|error| {
        open_heif_with_ffmpeg(path).map_err(|_| {
            format!("Could not decode the HEIC or HEIF image: {error}").into()
        })
    })
}

#[cfg(not(feature = "heic"))]
fn open_heif(path: &Path) -> ConversionResult<DynamicImage> {
    open_heif_with_ffmpeg(path)
}

/// FFmpeg 7.1 or later puts the tiles of an iPhone photo back together and
/// turns it the right way up; it hands over the pixels as a PPM.
fn open_heif_with_ffmpeg(path: &Path) -> ConversionResult<DynamicImage> {
    let bytes = decode_still(path)?;
    image::load_from_memory_with_format(&bytes, ImageFormat::Pnm)
        .map_err(|error| format!("Could not decode the HEIC or HEIF image: {error}").into())
}

pub(super) fn write_image(
    image: &DynamicImage,
    format: Format,
    quality: Option<u8>,
    output: &mut fs::File,
) -> ConversionResult<()> {
    match (format, quality) {
        (Format::Webp, Some(quality)) => {
            let pixels = image.to_rgba8();
            let encoder =
                webp::Encoder::from_rgba(pixels.as_raw(), pixels.width(), pixels.height());
            let bytes = encoder
                .encode_simple(false, f32::from(quality))
                .map_err(|error| format!("Could not encode WebP: {error:?}"))?;
            output.write_all(&bytes)?;
        }
        (Format::Webp, None) => image.write_to(output, ImageFormat::WebP)?,
        (Format::Png, _) => image.write_to(output, ImageFormat::Png)?,
        (Format::Jpg, quality) => {
            JpegEncoder::new_with_quality(output, quality.unwrap_or(85).max(1))
                .encode_image(&on_white(image))?;
        }
        (Format::Pdf, _) => return Err("PDF output requires a document writer.".into()),
    }
    Ok(())
}

pub(super) fn on_white(image: &DynamicImage) -> RgbImage {
    if !image.color().has_alpha() {
        return image.to_rgb8();
    }

    let pixels = image.to_rgba8();
    RgbImage::from_fn(pixels.width(), pixels.height(), |x, y| {
        let [red, green, blue, alpha] = pixels.get_pixel(x, y).0;
        let alpha = u16::from(alpha);
        let blend =
            |channel| ((u16::from(channel) * alpha + 255 * (255 - alpha) + 127) / 255) as u8;
        image::Rgb([blend(red), blend(green), blend(blue)])
    })
}
