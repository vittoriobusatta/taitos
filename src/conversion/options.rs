//! Export settings for image output: quality, size, metadata and file names,
//! and the in-memory preview the desktop app shows before converting.

use std::{
    collections::HashMap,
    io::{self, Write},
    path::{Path, PathBuf},
    sync::{Arc, Mutex},
    time::{SystemTime, UNIX_EPOCH},
};

use image::{
    DynamicImage, ExtendedColorType, ImageDecoder, ImageEncoder, ImageReader,
    codecs::{
        jpeg::JpegEncoder,
        png::{self, PngEncoder},
    },
    imageops::FilterType,
    metadata::Orientation,
};

use super::{
    ConversionResult, Format,
    raster::{is_heif, on_white, open_image},
};

/// Which metadata of the source goes into the output.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Hash, clap::ValueEnum)]
pub enum Metadata {
    /// No EXIF and no color profile.
    #[default]
    #[value(name = "none")]
    Strip,
    /// The capture date and the color profile. The orientation is applied to
    /// the pixels and written as "normal".
    #[value(name = "date")]
    DateOrientation,
    /// The whole EXIF block and the color profile, orientation reset to "normal".
    All,
}

/// How one image is encoded.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
pub struct ImageOptions {
    /// 1–100, for lossy WebP and JPEG.
    pub quality: u8,
    /// WebP only: keeps every pixel, and `quality` is ignored.
    pub lossless: bool,
    /// WebP only: 0 (fast) to 6 (smallest file, slowest).
    pub effort: u8,
    /// Longest side in pixels; 0 keeps the original size. Never enlarges.
    pub max_side: u32,
    pub metadata: Metadata,
}

impl Default for ImageOptions {
    fn default() -> Self {
        Self {
            quality: 75,
            lossless: false,
            effort: 4,
            max_side: 0,
            metadata: Metadata::Strip,
        }
    }
}

impl ImageOptions {
    pub(super) fn validate(&self) -> ConversionResult<()> {
        if !(1..=100).contains(&self.quality) {
            return Err("Quality must be between 1 and 100.".into());
        }
        if self.effort > 6 {
            return Err("Effort must be between 0 and 6.".into());
        }
        Ok(())
    }

    /// What the `{qualité}` token becomes: `sp` (sans perte) for lossless output.
    fn quality_label(&self, format: Format) -> String {
        match format {
            Format::Png => "sp".into(),
            Format::Webp if self.lossless => "sp".into(),
            _ => self.quality.to_string(),
        }
    }
}

/// What to do when an output name is already taken.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, clap::ValueEnum)]
pub enum Collision {
    /// Adds `-2`, `-3`… to the name.
    #[default]
    Rename,
    /// Overwrites the existing file (never the input itself: that one is renamed).
    Replace,
    /// Leaves the existing file and skips this image.
    Skip,
    /// Fails this image (what `convert` has always done).
    Fail,
}

/// Settings for a whole image export.
#[derive(Clone, Debug)]
pub struct ExportOptions {
    pub image: ImageOptions,
    /// Settings of the files that have their own, by input path.
    pub overrides: HashMap<PathBuf, ImageOptions>,
    /// Output name without the extension, used for batches. Tokens: `{nom}` or
    /// `{name}` (input name), `{n}` (position, 01, 02…), `{date}`, `{largeur}`
    /// or `{width}` (output width) and `{qualité}` or `{quality}`.
    pub name_pattern: String,
    pub collision: Collision,
    /// What `{date}` becomes, as `YYYY-MM-DD`; today (UTC) when empty.
    pub date: String,
    /// A few images at a time instead of one per core: slower, and the
    /// computer stays cool.
    pub eco: bool,
}

impl Default for ExportOptions {
    fn default() -> Self {
        Self {
            image: ImageOptions::default(),
            overrides: HashMap::new(),
            name_pattern: "{nom}".into(),
            collision: Collision::Rename,
            date: String::new(),
            eco: false,
        }
    }
}

impl ExportOptions {
    /// The settings [`super::convert`] used before export options existed.
    pub(super) fn legacy(format: Format, quality: Option<u8>) -> Self {
        Self {
            image: ImageOptions {
                quality: quality
                    .unwrap_or(if format == Format::Jpg { 85 } else { 75 })
                    .max(1),
                // WebP without a quality was always lossless.
                lossless: format == Format::Webp && quality.is_none(),
                ..ImageOptions::default()
            },
            collision: Collision::Fail,
            ..Self::default()
        }
    }

    pub fn options_for(&self, input: &Path) -> &ImageOptions {
        self.overrides.get(input).unwrap_or(&self.image)
    }

    pub(super) fn validate(&self) -> ConversionResult<()> {
        self.image.validate()?;
        self.overrides.values().try_for_each(ImageOptions::validate)
    }

    fn date(&self) -> String {
        if self.date.is_empty() {
            today()
        } else {
            self.date.clone()
        }
    }
}

// ---------------------------------------------------------------- names

/// Values the name pattern tokens stand for.
pub struct NameParts<'a> {
    pub stem: &'a str,
    /// Position in the batch, from 1.
    pub index: usize,
    pub total: usize,
    pub date: &'a str,
    pub width: u32,
    pub quality: &'a str,
}

/// Builds an output name (without extension) from a pattern. Unknown tokens
/// are kept as typed; characters that cannot be in a file name become `-`.
pub fn render_name(pattern: &str, parts: &NameParts) -> String {
    let digits = parts.total.to_string().len().max(2);
    let mut name = String::new();
    let mut rest = pattern;
    while let Some(start) = rest.find('{') {
        name.push_str(&rest[..start]);
        let token = &rest[start..];
        let Some(end) = token.find('}') else {
            name.push_str(token);
            rest = "";
            break;
        };
        match &token[1..end] {
            // French tokens, and their English spelling for the other languages of the app.
            "nom" | "name" => name.push_str(parts.stem),
            "n" => name.push_str(&format!("{:0digits$}", parts.index)),
            "date" => name.push_str(parts.date),
            "largeur" | "width" => name.push_str(&parts.width.to_string()),
            "qualité" | "qualite" | "quality" => name.push_str(parts.quality),
            _ => name.push_str(&token[..=end]),
        }
        rest = &token[end + 1..];
    }
    name.push_str(rest);

    let clean = file_name(&name);
    if !clean.is_empty() {
        return clean;
    }
    // The input's own name, cleaned the same way: `. .png` must not give a hidden file either.
    let stem = file_name(parts.stem);
    if stem.is_empty() {
        "image".into()
    } else {
        stem
    }
}

/// `name` with the characters a file name cannot hold replaced by `-`, and
/// without spaces and dots at its ends, in any mix (`. .x` would otherwise
/// give the hidden file `.x`).
fn file_name(name: &str) -> String {
    let clean: String = name
        .chars()
        .map(|char| {
            if char.is_control() || "/\\:*?\"<>|".contains(char) {
                '-'
            } else {
                char
            }
        })
        .collect();
    clean
        .trim_matches(|char: char| char == '.' || char.is_whitespace())
        .to_string()
}

fn uses_width(pattern: &str) -> bool {
    pattern.contains("{largeur}") || pattern.contains("{width}")
}

/// Moves the temporary `file` to `folder/name.extension` following `collision`.
/// Returns the final path, or `None` when the image is skipped.
pub(super) fn persist(
    mut file: tempfile::TempPath,
    folder: &Path,
    name: &str,
    extension: &str,
    collision: Collision,
    input: &Path,
) -> ConversionResult<Option<PathBuf>> {
    let target = folder.join(format!("{name}.{extension}"));
    let is_input = || {
        matches!(
            (target.canonicalize(), input.canonicalize()),
            (Ok(target), Ok(input)) if target == input
        )
    };
    match collision {
        Collision::Replace if !is_input() => {
            file.persist(&target)?;
            Ok(Some(target))
        }
        Collision::Rename | Collision::Replace => {
            for attempt in 1.. {
                let path = if attempt == 1 {
                    target.clone()
                } else {
                    folder.join(format!("{name}-{attempt}.{extension}"))
                };
                match file.persist_noclobber(&path) {
                    Ok(_) => return Ok(Some(path)),
                    Err(error) if error.error.kind() == io::ErrorKind::AlreadyExists => {
                        file = error.path;
                    }
                    Err(error) => return Err(error.error.into()),
                }
            }
            unreachable!()
        }
        Collision::Skip | Collision::Fail => match file.persist_noclobber(&target) {
            Ok(_) => Ok(Some(target)),
            Err(error) if error.error.kind() == io::ErrorKind::AlreadyExists => {
                if collision == Collision::Skip {
                    Ok(None)
                } else {
                    Err(format!("Output already exists: {}", target.display()).into())
                }
            }
            Err(error) => Err(error.error.into()),
        },
    }
}

/// Converts one image of a batch into `folder`. Returns the size written, or
/// `None` when the image was skipped because its name is taken.
pub(super) fn export_image(
    input: &Path,
    folder: &Path,
    format: Format,
    export: &ExportOptions,
    index: usize,
    total: usize,
) -> ConversionResult<Option<u64>> {
    let options = export.options_for(input);
    let stem = input
        .file_stem()
        .ok_or("The input has no file name.")?
        .to_string_lossy();
    let date = export.date();
    let quality = options.quality_label(format);
    let name_for = |width: u32| {
        render_name(
            &export.name_pattern,
            &NameParts {
                stem: &stem,
                index,
                total,
                date: &date,
                width,
                quality: &quality,
            },
        )
    };
    let extension = format.extension();

    // Skipping or failing needs no decoding when the name is known up front.
    let early = (!uses_width(&export.name_pattern)).then(|| name_for(0));
    if let Some(name) = &early
        && matches!(export.collision, Collision::Skip | Collision::Fail)
    {
        let target = folder.join(format!("{name}.{extension}"));
        if target.exists() {
            return match export.collision {
                Collision::Skip => Ok(None),
                _ => Err(format!("Output already exists: {}", target.display()).into()),
            };
        }
    }

    let bytes = encode_file(input, format, options)?;
    let name = early.unwrap_or_else(|| name_for(bytes.width));
    let mut file = tempfile::NamedTempFile::new_in(folder)?;
    file.write_all(&bytes.data)?;
    let written = persist(
        file.into_temp_path(),
        folder,
        &name,
        extension,
        export.collision,
        input,
    )?;
    Ok(written.map(|_| bytes.data.len() as u64))
}

pub(super) struct Encoded {
    pub data: Vec<u8>,
    pub width: u32,
}

/// Decodes, resizes and encodes one image with its metadata.
pub(super) fn encode_file(
    input: &Path,
    format: Format,
    options: &ImageOptions,
) -> ConversionResult<Encoded> {
    let source = load(input)?;
    let tags = Tags::of(&source, options.metadata);
    let image = fit(source.image, options.max_side);
    let data = encode(&image, format, options, &tags)?;
    Ok(Encoded {
        data,
        width: image.width(),
    })
}

// ---------------------------------------------------------------- pixels

/// A decoded image, already turned the right way up, and its metadata.
pub(super) struct Source {
    pub image: DynamicImage,
    pub exif: Option<Vec<u8>>,
    pub icc: Option<Vec<u8>>,
}

pub(super) fn load(path: &Path) -> ConversionResult<Source> {
    if is_heif(path) {
        // libheif or FFmpeg applies the rotation itself; its metadata is not read.
        return Ok(Source {
            image: open_image(path)?,
            exif: None,
            icc: None,
        });
    }
    let read = || -> ConversionResult<Source> {
        let mut decoder = ImageReader::open(path)?
            .with_guessed_format()?
            .into_decoder()?;
        let icc = decoder.icc_profile().ok().flatten();
        let exif = decoder.exif_metadata().ok().flatten().map(|mut exif| {
            // PNG eXIf chunks sometimes keep the JPEG `Exif\0\0` prefix.
            if exif.starts_with(b"Exif\0\0") {
                exif.drain(..6);
            }
            exif
        });
        let orientation = decoder.orientation().unwrap_or(Orientation::NoTransforms);
        let mut image = DynamicImage::from_decoder(decoder)?;
        image.apply_orientation(orientation);
        Ok(Source { image, exif, icc })
    };
    read().map_err(|error| format!("{}: {error}", path.display()).into())
}

/// The size an image of `width` × `height` gets with `max_side`.
pub fn fit_size(width: u32, height: u32, max_side: u32) -> (u32, u32) {
    let long = width.max(height);
    if max_side == 0 || long <= max_side {
        return (width, height);
    }
    let scale = f64::from(max_side) / f64::from(long);
    let side = |value: u32| ((f64::from(value) * scale).round() as u32).clamp(1, max_side);
    (side(width), side(height))
}

/// Shrinks `image` so that its longest side is at most `max_side` (Lanczos3).
pub(super) fn fit(image: DynamicImage, max_side: u32) -> DynamicImage {
    let (width, height) = fit_size(image.width(), image.height(), max_side);
    if (width, height) == (image.width(), image.height()) {
        image
    } else {
        image.resize_exact(width, height, FilterType::Lanczos3)
    }
}

/// Width and height of an image once its orientation is applied, read from
/// the file header only. `None` for HEIC and HEIF, or a file that is not an image.
pub fn image_size(path: &Path) -> Option<(u32, u32)> {
    if is_heif(path) {
        return None;
    }
    let mut decoder = ImageReader::open(path)
        .ok()?
        .with_guessed_format()
        .ok()?
        .into_decoder()
        .ok()?;
    let (width, height) = decoder.dimensions();
    let turned = matches!(
        decoder.orientation().unwrap_or(Orientation::NoTransforms),
        Orientation::Rotate90
            | Orientation::Rotate270
            | Orientation::Rotate90FlipH
            | Orientation::Rotate270FlipH
    );
    Some(if turned {
        (height, width)
    } else {
        (width, height)
    })
}

// ---------------------------------------------------------------- metadata

#[derive(Default)]
pub(super) struct Tags {
    exif: Option<Vec<u8>>,
    icc: Option<Vec<u8>>,
}

impl Tags {
    fn of(source: &Source, policy: Metadata) -> Self {
        match policy {
            Metadata::Strip => Self::default(),
            Metadata::All => Self {
                exif: source.exif.clone().map(|mut exif| {
                    // The pixels are already turned: say so.
                    let _ = Orientation::remove_from_exif_chunk(&mut exif);
                    exif
                }),
                icc: source.icc.clone(),
            },
            Metadata::DateOrientation => Self {
                exif: source
                    .exif
                    .as_deref()
                    .map(|exif| minimal_exif(capture_date(exif).as_ref())),
                icc: source.icc.clone(),
            },
        }
    }

    fn len(&self) -> u64 {
        let size = |value: &Option<Vec<u8>>| value.as_ref().map_or(0, |data| data.len() as u64 + 8);
        size(&self.exif) + size(&self.icc)
    }
}

/// Reads TIFF-structured EXIF data in either byte order.
struct Tiff<'a> {
    data: &'a [u8],
    little: bool,
}

impl Tiff<'_> {
    fn u16(&self, at: usize) -> Option<u16> {
        let bytes: [u8; 2] = self.data.get(at..at + 2)?.try_into().ok()?;
        Some(if self.little {
            u16::from_le_bytes(bytes)
        } else {
            u16::from_be_bytes(bytes)
        })
    }

    fn u32(&self, at: usize) -> Option<u32> {
        let bytes: [u8; 4] = self.data.get(at..at + 4)?.try_into().ok()?;
        Some(if self.little {
            u32::from_le_bytes(bytes)
        } else {
            u32::from_be_bytes(bytes)
        })
    }

    /// The value field position of `tag` in the IFD at `ifd`.
    fn entry(&self, ifd: usize, tag: u16) -> Option<(u16, u32, usize)> {
        let count = usize::from(self.u16(ifd)?);
        (0..count.min(512)).find_map(|index| {
            let at = ifd + 2 + index * 12;
            (self.u16(at)? == tag).then_some(())?;
            Some((self.u16(at + 2)?, self.u32(at + 4)?, at + 8))
        })
    }

    /// An ASCII date (`YYYY:MM:DD HH:MM:SS`) stored under `tag`.
    fn date(&self, ifd: usize, tag: u16) -> Option<[u8; 19]> {
        let (kind, count, value) = self.entry(ifd, tag)?;
        if kind != 2 || count < 19 {
            return None;
        }
        let at = self.u32(value)? as usize;
        let date: [u8; 19] = self.data.get(at..at + 19)?.try_into().ok()?;
        date.iter()
            .all(|byte| byte.is_ascii_graphic() || *byte == b' ')
            .then_some(date)
    }
}

/// When the photo was taken, or else when the file was last changed.
fn capture_date(exif: &[u8]) -> Option<[u8; 19]> {
    let little = match exif.get(..4)? {
        [0x49, 0x49, 42, 0] => true,
        [0x4d, 0x4d, 0, 42] => false,
        _ => return None,
    };
    let tiff = Tiff { data: exif, little };
    let ifd0 = tiff.u32(4)? as usize;
    let original = tiff
        .entry(ifd0, 0x8769)
        .and_then(|(_, _, value)| tiff.u32(value))
        .and_then(|exif_ifd| tiff.date(exif_ifd as usize, 0x9003));
    original.or_else(|| tiff.date(ifd0, 0x0132))
}

/// A little-endian EXIF block with only "orientation: normal" and, when
/// known, the date (as DateTime and DateTimeOriginal).
fn minimal_exif(date: Option<&[u8; 19]>) -> Vec<u8> {
    let entry = |out: &mut Vec<u8>, tag: u16, kind: u16, count: u32, value: u32| {
        out.extend_from_slice(&tag.to_le_bytes());
        out.extend_from_slice(&kind.to_le_bytes());
        out.extend_from_slice(&count.to_le_bytes());
        out.extend_from_slice(&value.to_le_bytes());
    };
    let mut out = b"II*\0".to_vec();
    out.extend_from_slice(&8u32.to_le_bytes());
    let Some(date) = date else {
        out.extend_from_slice(&1u16.to_le_bytes());
        entry(&mut out, 0x0112, 3, 1, 1);
        out.extend_from_slice(&0u32.to_le_bytes());
        return out;
    };
    // IFD0: 3 entries, then its date, then the Exif IFD and its date.
    let ifd0_end = 8 + 2 + 3 * 12 + 4;
    let date_at = ifd0_end as u32;
    let exif_ifd = date_at + 20;
    let original_at = exif_ifd + 2 + 12 + 4;
    out.extend_from_slice(&3u16.to_le_bytes());
    entry(&mut out, 0x0112, 3, 1, 1);
    entry(&mut out, 0x0132, 2, 20, date_at);
    entry(&mut out, 0x8769, 4, 1, exif_ifd);
    out.extend_from_slice(&0u32.to_le_bytes());
    out.extend_from_slice(date);
    out.push(0);
    out.extend_from_slice(&1u16.to_le_bytes());
    entry(&mut out, 0x9003, 2, 20, original_at);
    out.extend_from_slice(&0u32.to_le_bytes());
    out.extend_from_slice(date);
    out.push(0);
    out
}

// ---------------------------------------------------------------- encoding

pub(super) fn encode(
    image: &DynamicImage,
    format: Format,
    options: &ImageOptions,
    tags: &Tags,
) -> ConversionResult<Vec<u8>> {
    let mut out = Vec::new();
    match format {
        Format::Webp => return encode_webp(image, options, tags),
        Format::Jpg => {
            let pixels = on_white(image);
            let mut encoder = JpegEncoder::new_with_quality(&mut out, options.quality.max(1));
            set_tags(&mut encoder, tags);
            encoder.write_image(
                pixels.as_raw(),
                pixels.width(),
                pixels.height(),
                ExtendedColorType::Rgb8,
            )?;
        }
        Format::Png => {
            let converted;
            let image = if matches!(
                image,
                DynamicImage::ImageRgb32F(_) | DynamicImage::ImageRgba32F(_)
            ) {
                converted = DynamicImage::ImageRgba16(image.to_rgba16());
                &converted
            } else {
                image
            };
            let mut encoder = PngEncoder::new_with_quality(
                &mut out,
                png::CompressionType::Default,
                png::FilterType::Adaptive,
            );
            set_tags(&mut encoder, tags);
            encoder.write_image(
                image.as_bytes(),
                image.width(),
                image.height(),
                image.color().into(),
            )?;
        }
        Format::Pdf => return Err("PDF output requires a document writer.".into()),
    }
    Ok(out)
}

fn set_tags(encoder: &mut impl ImageEncoder, tags: &Tags) {
    // Both encoders used here accept them; the error only means "unsupported".
    if let Some(icc) = &tags.icc {
        let _ = encoder.set_icc_profile(icc.clone());
    }
    if let Some(exif) = &tags.exif {
        let _ = encoder.set_exif_metadata(exif.clone());
    }
}

fn encode_webp(
    image: &DynamicImage,
    options: &ImageOptions,
    tags: &Tags,
) -> ConversionResult<Vec<u8>> {
    let mut config = webp::WebPConfig::new().map_err(|()| "Could not set up the WebP encoder.")?;
    config.method = i32::from(options.effort.min(6));
    if options.lossless {
        config.lossless = 1;
        // Keep the color of fully transparent pixels too: nothing is lost.
        config.exact = 1;
        // In lossless mode, quality is how hard libwebp tries: follow the effort.
        config.quality = f32::from(options.effort.min(6)) * 100.0 / 6.0;
    } else {
        config.quality = f32::from(options.quality);
    }
    let (width, height) = (image.width(), image.height());
    let encoded = if image.color().has_alpha() {
        let pixels = image.to_rgba8();
        webp::Encoder::from_rgba(pixels.as_raw(), width, height)
            .encode_advanced(&config)
            .map(|memory| memory.to_vec())
    } else {
        let pixels = image.to_rgb8();
        webp::Encoder::from_rgb(pixels.as_raw(), width, height)
            .encode_advanced(&config)
            .map(|memory| memory.to_vec())
    }
    .map_err(|error| format!("Could not encode WebP: {error:?}"))?;
    Ok(webp_with_tags(encoded, width, height, tags))
}

/// Adds ICC and EXIF chunks to a WebP file, switching it to the extended
/// (VP8X) layout when needed.
fn webp_with_tags(webp: Vec<u8>, width: u32, height: u32, tags: &Tags) -> Vec<u8> {
    if (tags.exif.is_none() && tags.icc.is_none()) || webp.get(..4) != Some(b"RIFF") {
        return webp;
    }
    let mut chunks: Vec<([u8; 4], &[u8])> = Vec::new();
    let mut at = 12;
    while at + 8 <= webp.len() {
        let fourcc: [u8; 4] = webp[at..at + 4].try_into().unwrap();
        let size = u32::from_le_bytes(webp[at + 4..at + 8].try_into().unwrap()) as usize;
        let Some(data) = webp.get(at + 8..at + 8 + size) else {
            return webp;
        };
        chunks.push((fourcc, data));
        at += 8 + size + size % 2;
    }

    let mut header = [0u8; 10];
    match chunks.first() {
        Some((fourcc, data)) if fourcc == b"VP8X" && data.len() >= 10 => {
            header.copy_from_slice(&data[..10]);
        }
        first => {
            let alpha = matches!(first, Some((fourcc, data))
                if fourcc == b"VP8L" && data.len() >= 5
                    && u32::from_le_bytes(data[1..5].try_into().unwrap()) >> 28 & 1 == 1);
            if alpha {
                header[0] |= 0x10;
            }
            header[4..7].copy_from_slice(&(width - 1).to_le_bytes()[..3]);
            header[7..10].copy_from_slice(&(height - 1).to_le_bytes()[..3]);
        }
    }
    if tags.icc.is_some() {
        header[0] |= 0x20;
    }
    if tags.exif.is_some() {
        header[0] |= 0x08;
    }

    let mut body = b"WEBP".to_vec();
    let mut push = |fourcc: &[u8; 4], data: &[u8]| {
        body.extend_from_slice(fourcc);
        body.extend_from_slice(&(data.len() as u32).to_le_bytes());
        body.extend_from_slice(data);
        if data.len() % 2 == 1 {
            body.push(0);
        }
    };
    push(b"VP8X", &header);
    if let Some(icc) = &tags.icc {
        push(b"ICCP", icc);
    }
    for (fourcc, data) in &chunks {
        if !matches!(fourcc, b"VP8X" | b"ICCP" | b"EXIF") {
            push(fourcc, data);
        }
    }
    if let Some(exif) = &tags.exif {
        push(b"EXIF", exif);
    }
    let mut out = b"RIFF".to_vec();
    out.extend_from_slice(&(body.len() as u32).to_le_bytes());
    out.extend_from_slice(&body);
    out
}

// ---------------------------------------------------------------- preview

/// Longest side of the images the preview shows.
pub const PREVIEW_SIDE: u32 = 1600;
/// Up to this many output pixels, the size estimate encodes the full image.
const EXACT_PIXELS: u64 = 2_600_000;

/// The encoded output at preview size, and what the full output would be.
pub struct Preview {
    /// The output at the preview size, in the output format.
    pub output: Vec<u8>,
    /// Size of the full output file, in bytes.
    pub estimated_bytes: u64,
    /// Whether `estimated_bytes` comes from encoding the full image.
    pub exact: bool,
    /// Size of the full output.
    pub width: u32,
    pub height: u32,
    /// Size of the source, orientation applied.
    pub source_width: u32,
    pub source_height: u32,
}

struct Cached {
    path: PathBuf,
    modified: Option<SystemTime>,
    source: Source,
    /// Resized views of the source, by size.
    views: Mutex<Vec<(u32, u32, Arc<DynamicImage>)>>,
    /// The source at [`PREVIEW_SIDE`], as PNG.
    original: Mutex<Option<Arc<Vec<u8>>>>,
    /// Exact full-size estimates, by format and settings.
    estimates: Mutex<HashMap<(u8, ImageOptions), u64>>,
}

/// The last decoded sources, newest last: changing a setting only encodes
/// again, and moving between files and back does not decode them again.
static SOURCES: Mutex<Vec<Arc<Cached>>> = Mutex::new(Vec::new());
const CACHED_SOURCES: usize = 4;

fn locked<T>(mutex: &Mutex<T>) -> std::sync::MutexGuard<'_, T> {
    mutex
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner())
}

fn cached(path: &Path) -> ConversionResult<Arc<Cached>> {
    let modified = std::fs::metadata(path)
        .and_then(|meta| meta.modified())
        .ok();
    if let Some(found) = locked(&SOURCES)
        .iter()
        .find(|entry| entry.path == path && entry.modified == modified)
    {
        return Ok(found.clone());
    }
    // Decoded outside the lock: other files stay available meanwhile.
    let entry = Arc::new(Cached {
        path: path.to_path_buf(),
        modified,
        source: load(path)?,
        views: Mutex::new(Vec::new()),
        original: Mutex::new(None),
        estimates: Mutex::new(HashMap::new()),
    });
    let mut sources = locked(&SOURCES);
    sources.retain(|other| other.path != path);
    sources.push(entry.clone());
    let extra = sources.len().saturating_sub(CACHED_SOURCES);
    sources.drain(..extra);
    Ok(entry)
}

impl Cached {
    /// The source resized to `width` × `height`. `exact` resizes as the
    /// conversion does (Lanczos); otherwise a fast area average, enough to look at.
    fn view(&self, width: u32, height: u32, exact: bool) -> Arc<DynamicImage> {
        let mut views = locked(&self.views);
        if let Some((_, _, image)) = views.iter().find(|(w, h, _)| (*w, *h) == (width, height)) {
            return image.clone();
        }
        let source = &self.source.image;
        let image = Arc::new(if (width, height) == (source.width(), source.height()) {
            source.clone()
        } else if exact {
            source.resize_exact(width, height, FilterType::Lanczos3)
        } else {
            source.thumbnail_exact(width, height)
        });
        views.push((width, height, image.clone()));
        if views.len() > 3 {
            views.remove(0);
        }
        image
    }

    fn original_view(&self) -> Arc<DynamicImage> {
        let source = &self.source.image;
        let (width, height) = fit_size(source.width(), source.height(), PREVIEW_SIDE);
        self.view(width, height, false)
    }
}

/// The source of the preview at most [`PREVIEW_SIDE`] pixels on its longest
/// side, as PNG. Does not depend on the settings, so it can show right away.
pub fn preview_source(input: &Path) -> ConversionResult<Arc<Vec<u8>>> {
    let entry = cached(input)?;
    if let Some(png) = locked(&entry.original).clone() {
        return Ok(png);
    }
    let view = entry.original_view();
    let mut png = Vec::new();
    PngEncoder::new_with_quality(
        &mut png,
        png::CompressionType::Fast,
        png::FilterType::Adaptive,
    )
    .write_image(
        view.to_rgba8().as_raw(),
        view.width(),
        view.height(),
        ExtendedColorType::Rgba8,
    )?;
    let png = Arc::new(png);
    *locked(&entry.original) = Some(png.clone());
    Ok(png)
}

/// Decodes `input` and resizes it for the preview ahead of time.
pub fn prefetch_preview(input: &Path) -> ConversionResult<()> {
    cached(input)?.original_view();
    Ok(())
}

/// Encodes `input` in memory with `options`, at most [`PREVIEW_SIDE`] pixels
/// on its longest side, and estimates the size of the full output.
pub fn preview(input: &Path, format: Format, options: &ImageOptions) -> ConversionResult<Preview> {
    if format == Format::Pdf {
        return Err("The preview shows image output only.".into());
    }
    options.validate()?;
    let entry = cached(input)?;
    let source = &entry.source.image;
    let (source_width, source_height) = (source.width(), source.height());
    let (width, height) = fit_size(source_width, source_height, options.max_side);
    let (view_width, view_height) = fit_size(width, height, PREVIEW_SIDE);
    // At the output size, the view is the output itself: resize it the same way.
    let whole = (width, height) == (view_width, view_height);
    let view = entry.view(view_width, view_height, whole);
    let tags = Tags::of(&entry.source, options.metadata);
    let output = encode(&view, format, options, &Tags::default())?;

    let pixels = u64::from(width) * u64::from(height);
    let key = (format as u8, *options);
    let known = locked(&entry.estimates).get(&key).copied();
    let (estimated_bytes, exact) = if let Some(bytes) = known {
        (bytes, true)
    } else if whole {
        (output.len() as u64 + tags.len(), true)
    } else if pixels <= EXACT_PIXELS {
        let full = fit(source.clone(), options.max_side);
        let bytes = encode(&full, format, options, &tags)?.len() as u64;
        locked(&entry.estimates).insert(key, bytes);
        (bytes, true)
    } else {
        // Bigger images hold less detail per pixel: scale a bit below linear.
        let ratio = pixels as f64 / (u64::from(view_width) * u64::from(view_height)) as f64;
        (
            (output.len() as f64 * ratio.powf(0.9)) as u64 + tags.len(),
            false,
        )
    };

    Ok(Preview {
        output,
        estimated_bytes,
        exact,
        width,
        height,
        source_width,
        source_height,
    })
}

// ---------------------------------------------------------------- dates

pub(super) fn today() -> String {
    let days = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0, |since| since.as_secs() / 86_400) as i64;
    civil_date(days)
}

/// `YYYY-MM-DD` for a number of days since 1970-01-01.
fn civil_date(days: i64) -> String {
    let z = days + 719_468;
    let era = z.div_euclid(146_097);
    let day_of_era = z - era * 146_097;
    let year_of_era =
        (day_of_era - day_of_era / 1460 + day_of_era / 36_524 - day_of_era / 146_096) / 365;
    let day_of_year = day_of_era - (365 * year_of_era + year_of_era / 4 - year_of_era / 100);
    let mp = (5 * day_of_year + 2) / 153;
    let day = day_of_year - (153 * mp + 2) / 5 + 1;
    let month = if mp < 10 { mp + 3 } else { mp - 9 };
    let year = year_of_era + era * 400 + i64::from(month <= 2);
    format!("{year:04}-{month:02}-{day:02}")
}

#[cfg(test)]
mod tests {
    use super::*;

    fn parts<'a>(stem: &'a str, index: usize, total: usize) -> NameParts<'a> {
        NameParts {
            stem,
            index,
            total,
            date: "2026-11-27",
            width: 1920,
            quality: "75",
        }
    }

    #[test]
    fn fit_never_enlarges_and_keeps_the_ratio() {
        assert_eq!(fit_size(4000, 3000, 0), (4000, 3000));
        assert_eq!(fit_size(4000, 3000, 1920), (1920, 1440));
        assert_eq!(fit_size(3000, 4000, 1920), (1440, 1920));
        assert_eq!(fit_size(800, 600, 1920), (800, 600));
        assert_eq!(fit_size(1920, 10, 1920), (1920, 10));
        assert_eq!(fit_size(10_000, 1, 640), (640, 1));

        let small = DynamicImage::new_rgb8(300, 200);
        assert_eq!(fit(small, 640).width(), 300);
        let big = DynamicImage::new_rgb8(2000, 1000);
        let resized = fit(big, 640);
        assert_eq!((resized.width(), resized.height()), (640, 320));
    }

    #[test]
    fn name_pattern_tokens() {
        assert_eq!(render_name("{nom}", &parts("photo", 1, 3)), "photo");
        assert_eq!(
            render_name(
                "{nom}-{n}-{date}-{largeur}-{qualité}",
                &parts("photo", 2, 3)
            ),
            "photo-02-2026-11-27-1920-75"
        );
        assert_eq!(render_name("img-{n}", &parts("a", 7, 150)), "img-007");
        assert_eq!(render_name("{qualite}", &parts("a", 1, 1)), "75");
        assert_eq!(
            render_name("{name}-{n}-{width}-{quality}", &parts("photo", 2, 3)),
            render_name("{nom}-{n}-{largeur}-{qualité}", &parts("photo", 2, 3)),
        );
        assert!(uses_width("{nom}-{largeur}") && uses_width("{name}-{width}"));
        assert!(!uses_width("{name}-{n}"));
        // A stem that looks like a token is not expanded again.
        assert_eq!(render_name("{nom}-x", &parts("{n}", 1, 1)), "{n}-x");
        assert_eq!(
            render_name("{inconnu}-{nom", &parts("a", 1, 1)),
            "{inconnu}-{nom"
        );
        assert_eq!(render_name("a/b:c", &parts("a", 1, 1)), "a-b-c");
        assert_eq!(render_name("  ", &parts("photo", 1, 1)), "photo");
    }

    fn temp_with(folder: &Path, bytes: &[u8]) -> tempfile::NamedTempFile {
        let mut file = tempfile::NamedTempFile::new_in(folder).unwrap();
        file.write_all(bytes).unwrap();
        file
    }

    #[test]
    fn collisions() {
        let work = tempfile::tempdir().unwrap();
        let folder = work.path();
        let input = folder.join("input.png");
        std::fs::write(&input, b"source").unwrap();
        std::fs::write(folder.join("photo.webp"), b"old").unwrap();

        let renamed = persist(
            temp_with(folder, b"new").into_temp_path(),
            folder,
            "photo",
            "webp",
            Collision::Rename,
            &input,
        )
        .unwrap()
        .unwrap();
        assert_eq!(renamed, folder.join("photo-2.webp"));
        let again = persist(
            temp_with(folder, b"new").into_temp_path(),
            folder,
            "photo",
            "webp",
            Collision::Rename,
            &input,
        )
        .unwrap()
        .unwrap();
        assert_eq!(again, folder.join("photo-3.webp"));

        let skipped = persist(
            temp_with(folder, b"new").into_temp_path(),
            folder,
            "photo",
            "webp",
            Collision::Skip,
            &input,
        )
        .unwrap();
        assert_eq!(skipped, None);
        assert_eq!(std::fs::read(folder.join("photo.webp")).unwrap(), b"old");

        assert!(
            persist(
                temp_with(folder, b"new").into_temp_path(),
                folder,
                "photo",
                "webp",
                Collision::Fail,
                &input
            )
            .is_err()
        );

        let replaced = persist(
            temp_with(folder, b"new").into_temp_path(),
            folder,
            "photo",
            "webp",
            Collision::Replace,
            &input,
        )
        .unwrap()
        .unwrap();
        assert_eq!(replaced, folder.join("photo.webp"));
        assert_eq!(std::fs::read(&replaced).unwrap(), b"new");

        // Replace never overwrites the input it was made from.
        let beside = persist(
            temp_with(folder, b"new").into_temp_path(),
            folder,
            "input",
            "png",
            Collision::Replace,
            &input,
        )
        .unwrap()
        .unwrap();
        assert_eq!(beside, folder.join("input-2.png"));
        assert_eq!(std::fs::read(&input).unwrap(), b"source");
    }

    fn gradient(alpha: bool) -> DynamicImage {
        let image = image::RgbaImage::from_fn(64, 40, |x, y| {
            image::Rgba([
                (x * 4) as u8,
                (y * 6) as u8,
                ((x + y) * 2) as u8,
                if alpha { (x * 3) as u8 } else { 255 },
            ])
        });
        if alpha {
            DynamicImage::ImageRgba8(image)
        } else {
            DynamicImage::ImageRgb8(DynamicImage::ImageRgba8(image).to_rgb8())
        }
    }

    #[test]
    fn lossless_webp_roundtrip() {
        for alpha in [false, true] {
            let image = gradient(alpha);
            let options = ImageOptions {
                lossless: true,
                effort: 6,
                ..ImageOptions::default()
            };
            let bytes = encode(&image, Format::Webp, &options, &Tags::default()).unwrap();
            let decoded =
                image::load_from_memory_with_format(&bytes, image::ImageFormat::WebP).unwrap();
            assert_eq!(decoded.to_rgba8(), image.to_rgba8());
        }
    }

    #[test]
    fn effort_and_quality_change_the_output() {
        let image = gradient(false);
        let size = |options: ImageOptions| {
            encode(&image, Format::Webp, &options, &Tags::default())
                .unwrap()
                .len()
        };
        let low = size(ImageOptions {
            quality: 10,
            ..ImageOptions::default()
        });
        let high = size(ImageOptions {
            quality: 95,
            ..ImageOptions::default()
        });
        assert!(low < high);
    }

    #[test]
    fn exif_date_and_orientation() {
        let date = *b"2024:06:01 10:20:30";
        let exif = minimal_exif(Some(&date));
        assert_eq!(capture_date(&exif), Some(date));
        assert_eq!(
            Orientation::from_exif_chunk(&exif),
            Some(Orientation::NoTransforms)
        );
        assert_eq!(capture_date(&minimal_exif(None)), None);

        // The metadata survives in WebP, JPEG and PNG output.
        let tags = Tags {
            exif: Some(exif.clone()),
            icc: None,
        };
        for format in [Format::Webp, Format::Jpg, Format::Png] {
            for alpha in [false, true] {
                let bytes =
                    encode(&gradient(alpha), format, &ImageOptions::default(), &tags).unwrap();
                let mut decoder = ImageReader::new(io::Cursor::new(&bytes))
                    .with_guessed_format()
                    .unwrap()
                    .into_decoder()
                    .unwrap();
                let read = decoder.exif_metadata().unwrap().expect("EXIF kept");
                assert_eq!(capture_date(&read), Some(date));
                assert!(DynamicImage::from_decoder(decoder).is_ok());
            }
        }
    }

    #[test]
    fn dates() {
        assert_eq!(civil_date(0), "1970-01-01");
        assert_eq!(civil_date(20_419), "2025-11-27");
        assert_eq!(civil_date(11_016), "2000-02-29");
    }

    #[test]
    fn preview_shows_the_source_before_the_settings() {
        let work = tempfile::tempdir().unwrap();
        let path = work.path().join("wide.png");
        DynamicImage::new_rgb8(2400, 1200).save(&path).unwrap();

        let png = preview_source(&path).unwrap();
        let shown = image::load_from_memory(&png).unwrap();
        assert_eq!((shown.width(), shown.height()), (PREVIEW_SIDE, 800));
        // Cached: the same bytes come back without encoding again.
        assert!(Arc::ptr_eq(&png, &preview_source(&path).unwrap()));

        let options = ImageOptions {
            max_side: 1000,
            ..ImageOptions::default()
        };
        let after = preview(&path, Format::Webp, &options).unwrap();
        assert_eq!((after.width, after.height), (1000, 500));
        assert_eq!((after.source_width, after.source_height), (2400, 1200));
        assert!(after.exact);
        let shown = image::load_from_memory(&after.output).unwrap();
        assert_eq!((shown.width(), shown.height()), (1000, 500));
        prefetch_preview(&path).unwrap();
    }
}
