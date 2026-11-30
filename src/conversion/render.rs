use std::{fs, path::Path};

use hayro::{
    PixmapSettings, RenderCache, RenderSettings,
    hayro_interpret::InterpreterSettings,
    hayro_syntax::{LoadPdfError, Pdf},
    render,
    vello_cpu::{color::palette::css::WHITE, peniko::ImageAlphaType},
};
use image::{DynamicImage, RgbaImage};

use super::ConversionResult;

/// Renders PDF pages to images on white, entirely in process.
pub(super) struct Renderer {
    pdf: Pdf,
}

impl Renderer {
    pub(super) fn open(path: &Path) -> ConversionResult<Self> {
        let pdf = Pdf::new(fs::read(path)?).map_err(|error| match error {
            LoadPdfError::Decryption(_) => "Password-protected PDFs are not supported.".to_owned(),
            _ => "The PDF could not be read.".to_owned(),
        })?;
        Ok(Self { pdf })
    }

    /// Renders every page, calling `each` with its index and image, so that
    /// only one page is held in memory at a time.
    pub(super) fn each_page(
        &self,
        dpi: f32,
        mut each: impl FnMut(usize, DynamicImage) -> ConversionResult<()>,
    ) -> ConversionResult<()> {
        let cache = RenderCache::new();
        for (index, page) in self.pdf.pages().iter().enumerate() {
            let (width, height) = page.render_dimensions();
            // The pixmap side is a u16: keep huge pages under the limit.
            let scale = (dpi / 72.0).min(16_000.0 / width.max(height).max(1.0));
            each(index, rasterize(page, &cache, scale)?)?;
        }
        Ok(())
    }

    /// The first page, with its longest side at most `max` pixels.
    pub(super) fn first_page(&self, max: u32) -> ConversionResult<DynamicImage> {
        let page = self
            .pdf
            .pages()
            .first()
            .ok_or("The PDF does not contain any pages.")?;
        let (width, height) = page.render_dimensions();
        let scale = max as f32 / width.max(height).max(1.0);
        rasterize(page, &RenderCache::new(), scale)
    }
}

fn rasterize<'a>(
    page: &'a hayro::hayro_syntax::page::Page<'a>,
    cache: &RenderCache<'a>,
    scale: f32,
) -> ConversionResult<DynamicImage> {
    let pixmap = render(
        page,
        cache,
        &InterpreterSettings::default(),
        &RenderSettings::default(),
        &PixmapSettings {
            x_scale: scale,
            y_scale: scale,
            bg_color: WHITE,
        },
    );
    let (width, height) = (u32::from(pixmap.width()), u32::from(pixmap.height()));
    let pixels = pixmap.take_rgba8(ImageAlphaType::Alpha);
    let image = RgbaImage::from_raw(width, height, pixels).ok_or("Could not render the page.")?;
    Ok(DynamicImage::ImageRgba8(image).into_rgb8().into())
}
