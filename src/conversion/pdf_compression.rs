use std::{fs, path::Path};

use image::{ImageFormat, codecs::jpeg::JpegEncoder, imageops::FilterType};
use lopdf::{Document, Object, Stream};

use super::ConversionResult;

#[derive(Clone, Copy)]
pub enum CompressionLevel {
    Light,
    Balanced,
    Strong,
}

pub struct CompressionReport {
    pub before: u64,
    pub after: u64,
    pub target_reached: Option<bool>,
}

pub fn compress_document(
    input: &Path,
    output: &Path,
    level: CompressionLevel,
    target: Option<u64>,
) -> ConversionResult<CompressionReport> {
    if output
        .canonicalize()
        .ok()
        .is_some_and(|path| input.canonicalize().ok() == Some(path))
    {
        return Err("Choose an output path different from the input.".into());
    }
    let file = tempfile::NamedTempFile::new_in(super::output_parent(output))?;
    let report = compress_with_options(input, file.path(), level, target)?;
    file.persist(output)?;
    Ok(report)
}

pub(super) fn compress_pdf(input: &Path, output: &Path) -> ConversionResult<()> {
    compress_with_options(input, output, CompressionLevel::Balanced, None)?;
    Ok(())
}

fn compress_with_options(
    input: &Path,
    output: &Path,
    level: CompressionLevel,
    target: Option<u64>,
) -> ConversionResult<CompressionReport> {
    let before = fs::metadata(input)?.len();
    if target.is_some_and(|limit| before <= limit) {
        fs::copy(input, output)?;
        return Ok(CompressionReport {
            before,
            after: before,
            target_reached: Some(true),
        });
    }

    let pdf = Document::load(input)?;
    if pdf.is_encrypted() {
        return Err("Encrypted PDFs are not supported for compression.".into());
    }

    let presets = [(2400, 85), (1600, 75), (1000, 55), (720, 40), (480, 25)];
    let start = match level {
        CompressionLevel::Light => 0,
        CompressionLevel::Balanced => 1,
        CompressionLevel::Strong => 2,
    };
    let end = if target.is_some() {
        presets.len()
    } else {
        start + 1
    };
    let mut best = None::<Vec<u8>>;
    for &(max_side, quality) in &presets[start..end] {
        let mut candidate = pdf.clone();
        for object in candidate.objects.values_mut() {
            if let Object::Stream(stream) = object {
                compress_jpeg(stream, max_side, quality)?;
            }
        }
        candidate.compress();
        let mut bytes = Vec::new();
        candidate.save_to(&mut bytes)?;
        let size = bytes.len() as u64;
        if size < before
            && best
                .as_ref()
                .is_none_or(|current| bytes.len() < current.len())
        {
            best = Some(bytes);
        }
        if target.is_some_and(|limit| size <= limit) {
            break;
        }
    }

    let after = if let Some(bytes) = best {
        fs::write(output, &bytes)?;
        bytes.len() as u64
    } else {
        fs::copy(input, output)?;
        before
    };
    Ok(CompressionReport {
        before,
        after,
        target_reached: target.map(|limit| after <= limit),
    })
}

fn compress_jpeg(stream: &mut Stream, max_side: u32, quality: u8) -> ConversionResult<()> {
    let dict = &stream.dict;
    let name = |key| dict.get(key).and_then(Object::as_name).ok();
    let integer = |key| dict.get(key).and_then(Object::as_i64).ok();

    // Keep streams that need a mask, a custom color space or extra decode rules intact.
    if name(b"Subtype") != Some(b"Image")
        || name(b"Filter") != Some(b"DCTDecode")
        || !matches!(name(b"ColorSpace"), Some(b"DeviceRGB" | b"DeviceGray"))
        || integer(b"BitsPerComponent") != Some(8)
        || [
            b"Mask".as_slice(),
            b"SMask",
            b"SMaskInData",
            b"Decode",
            b"DecodeParms",
        ]
        .iter()
        .any(|key| dict.has(key))
    {
        return Ok(());
    }

    let Ok(image) = image::load_from_memory_with_format(&stream.content, ImageFormat::Jpeg) else {
        return Ok(());
    };
    let channels = if name(b"ColorSpace") == Some(b"DeviceGray") {
        1
    } else {
        3
    };
    if image.color().channel_count() != channels
        || integer(b"Width") != Some(i64::from(image.width()))
        || integer(b"Height") != Some(i64::from(image.height()))
    {
        return Ok(());
    }

    let image = if image.width().max(image.height()) > max_side {
        image.resize(max_side, max_side, FilterType::Triangle)
    } else {
        image
    };
    let mut jpeg = Vec::new();
    JpegEncoder::new_with_quality(&mut jpeg, quality).encode_image(&image)?;
    if jpeg.len() < stream.content.len() {
        stream.dict.set("Width", i64::from(image.width()));
        stream.dict.set("Height", i64::from(image.height()));
        stream.set_content(jpeg);
    }
    Ok(())
}
