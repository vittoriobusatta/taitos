use std::{
    fs,
    io::Write,
    path::{Path, PathBuf},
};

use image::codecs::jpeg::JpegEncoder;
use pdf_writer::{Content, Filter, Finish, Name, Pdf, Rect, Ref};

use super::{
    ConversionResult, Format, is_pdf, output_parent,
    pdf_compression::compress_pdf,
    pdf_pages::merge_documents,
    raster::{on_white, open_image, write_image},
    render::Renderer,
};

pub(super) fn assemble_pdf(
    inputs: &[PathBuf],
    compress: bool,
    output: &mut tempfile::NamedTempFile,
) -> ConversionResult<()> {
    let includes_pdf = inputs.iter().any(|path| is_pdf(path));
    if !includes_pdf && !compress {
        return write_pdf(inputs, output.as_file_mut());
    }
    if inputs.len() == 1 && includes_pdf {
        return compress_pdf(&inputs[0].canonicalize()?, output.path());
    }

    let work = tempfile::tempdir()?;
    let assembled = work.path().join("assembled.pdf");
    let destination = if compress { &assembled } else { output.path() };
    if includes_pdf {
        let mut documents = Vec::new();
        for (index, group) in inputs
            .chunk_by(|left, right| is_pdf(left) == is_pdf(right))
            .enumerate()
        {
            if is_pdf(&group[0]) {
                for path in group {
                    documents.push(path.canonicalize()?);
                }
            } else {
                let document = work.path().join(format!("images-{index}.pdf"));
                write_pdf(group, &mut fs::File::create(&document)?)?;
                documents.push(document);
            }
        }

        merge_documents(&documents, destination)?;
    } else {
        write_pdf(inputs, &mut fs::File::create(destination)?)?;
    }

    if compress {
        compress_pdf(&assembled, output.path())?;
    }
    Ok(())
}

fn write_pdf(inputs: &[PathBuf], output: &mut fs::File) -> ConversionResult<()> {
    let mut pdf = Pdf::new();
    let catalog = Ref::new(1);
    let page_tree = Ref::new(2);
    let mut next_id = Ref::new(3);
    let mut pages = Vec::with_capacity(inputs.len());
    let image_name = Name(b"Image");

    pdf.catalog(catalog).pages(page_tree);
    for input in inputs {
        let pixels = on_white(&open_image(input)?);
        let mut jpeg = Vec::new();
        JpegEncoder::new_with_quality(&mut jpeg, 90).encode_image(&pixels)?;

        let page_id = next_id.bump();
        let image_id = next_id.bump();
        let content_id = next_id.bump();
        pages.push(page_id);

        // Fit the whole image on a portrait or landscape A4 page.
        let (page_width, page_height) = if pixels.width() > pixels.height() {
            (842.0_f32, 595.0_f32)
        } else {
            (595.0_f32, 842.0_f32)
        };
        let width = pixels.width() as f32;
        let height = pixels.height() as f32;
        let scale = (page_width / width).min(page_height / height);
        let width = width * scale;
        let height = height * scale;

        let mut page = pdf.page(page_id);
        page.parent(page_tree);
        page.media_box(Rect::new(0.0, 0.0, page_width, page_height));
        page.contents(content_id);
        page.resources().x_objects().pair(image_name, image_id);
        page.finish();

        let mut embedded = pdf.image_xobject(image_id, &jpeg);
        embedded.filter(Filter::DctDecode);
        embedded.width(i32::try_from(pixels.width())?);
        embedded.height(i32::try_from(pixels.height())?);
        embedded.color_space().device_rgb();
        embedded.bits_per_component(8);
        embedded.finish();

        let mut content = Content::new();
        content.transform([
            width,
            0.0,
            0.0,
            height,
            (page_width - width) / 2.0,
            (page_height - height) / 2.0,
        ]);
        content.x_object(image_name);
        pdf.stream(content_id, &content.finish());
    }
    pdf.pages(page_tree)
        .kids(pages)
        .count(i32::try_from(inputs.len())?);
    output.write_all(&pdf.finish())?;
    Ok(())
}

pub(super) fn export_pdf(
    input: &Path,
    output: &Path,
    format: Format,
    quality: Option<u8>,
) -> ConversionResult<()> {
    if output.exists() {
        return Err(format!("Output folder already exists: {}", output.display()).into());
    }

    let pdf = Renderer::open(&input.canonicalize()?)?;
    let converted = tempfile::tempdir_in(output_parent(output))?;
    let mut count = 0;
    pdf.each_page(150.0, |index, image| {
        let destination =
            converted
                .path()
                .join(format!("page-{:04}.{}", index + 1, format.extension()));
        write_image(&image, format, quality, &mut fs::File::create(destination)?)?;
        count += 1;
        Ok(())
    })?;

    if count == 0 {
        return Err("The PDF did not produce any pages.".into());
    }
    fs::rename(converted.path(), output)?;
    Ok(())
}
