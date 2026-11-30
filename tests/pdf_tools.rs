use std::{fs, path::Path};

use lopdf::{Document, Object};
use pdf_writer::{Content, Finish, Pdf, Rect, Ref};
use project_x::conversion::{
    CompressionLevel, ConversionOutcome, Format, PageAction, compress_document, convert,
    organize_document, page_count, thumbnail,
};

fn write_nested_pdf(output: &Path) {
    let mut pdf = Pdf::new();
    let catalog = Ref::new(1);
    let tree = Ref::new(2);
    let branch = Ref::new(3);
    let pages = [Ref::new(4), Ref::new(5), Ref::new(6)];
    pdf.catalog(catalog).pages(tree);
    pdf.pages(tree).kids([branch]).count(3);
    let mut inherited = pdf.pages(branch);
    inherited.parent(tree).kids(pages).count(3);
    inherited.media_box(Rect::new(0.0, 0.0, 300.0, 400.0));
    inherited.finish();

    for (index, id) in pages.into_iter().enumerate() {
        let content_id = Ref::new(7 + index as i32);
        pdf.page(id).parent(branch).contents(content_id);
        let mut content = Content::new();
        content.rect((index * 20) as f32, 10.0, 20.0, 20.0);
        content.fill_nonzero();
        pdf.stream(content_id, &content.finish());
    }
    fs::write(output, pdf.finish()).unwrap();
}

#[test]
fn pdf_page_tools_preserve_order_rotation_and_inherited_page_bounds() {
    let work = tempfile::tempdir().unwrap();
    let original = work.path().join("source.pdf");
    write_nested_pdf(&original);
    let source_bytes = fs::read(&original).unwrap();
    let read_contents = |doc: &Document| {
        doc.page_iter()
            .map(|id| doc.get_page_content(id))
            .collect::<Vec<_>>()
    };
    let original_pdf = Document::load(&original).unwrap();
    let contents = read_contents(&original_pdf);

    let reordered = work.path().join("reordered.pdf");
    assert_eq!(
        organize_document(&original, &reordered, PageAction::Keep, "3,1", 90, "3").unwrap(),
        2
    );
    let edited = Document::load(&reordered).unwrap();
    let ids: Vec<_> = edited.page_iter().collect();
    assert_eq!(
        read_contents(&edited),
        [contents[2].clone(), contents[0].clone()]
    );
    assert_eq!(
        edited
            .get_dictionary(ids[0])
            .unwrap()
            .get(b"Rotate")
            .unwrap()
            .as_i64()
            .unwrap(),
        90
    );
    assert!(!edited.get_dictionary(ids[1]).unwrap().has(b"Rotate"));
    for id in ids {
        assert_eq!(
            edited
                .get_dictionary(id)
                .unwrap()
                .get(b"MediaBox")
                .unwrap()
                .as_array()
                .unwrap()
                .len(),
            4
        );
    }

    let removed = work.path().join("removed.pdf");
    organize_document(&original, &removed, PageAction::Remove, "2", 0, "").unwrap();
    assert_eq!(
        read_contents(&Document::load(&removed).unwrap()),
        [contents[0].clone(), contents[2].clone()]
    );

    let split = work.path().join("split");
    organize_document(&original, &split, PageAction::Split, "2-3", 180, "").unwrap();
    for (index, content) in contents[1..].iter().enumerate() {
        let part = split.join(format!("page-{:04}.pdf", index + 1));
        assert_eq!(page_count(&part).unwrap(), 1);
        let doc = Document::load(part).unwrap();
        assert_eq!(read_contents(&doc), std::slice::from_ref(content));
        let id = doc.page_iter().next().unwrap();
        assert!(matches!(
            doc.get_dictionary(id).unwrap().get(b"Rotate"),
            Ok(Object::Integer(180))
        ));
    }
    assert!(organize_document(&original, &removed, PageAction::Remove, "1-3", 0, "").is_err());
    assert_eq!(fs::read(&original).unwrap(), source_bytes);
}

#[test]
fn pdf_compression_reports_size_and_target() {
    let work = tempfile::tempdir().unwrap();
    let fixture = Path::new(env!("CARGO_MANIFEST_DIR")).join("assets/41.png");
    let source = work.path().join("source.pdf");
    convert(
        &[fixture],
        Some(Format::Pdf),
        None,
        Some(source.clone()),
        false,
    )
    .unwrap();
    let mut sizes = Vec::new();
    for (index, level) in [
        CompressionLevel::Light,
        CompressionLevel::Balanced,
        CompressionLevel::Strong,
    ]
    .into_iter()
    .enumerate()
    {
        let output = work.path().join(format!("preset-{index}.pdf"));
        let report = compress_document(&source, &output, level, None).unwrap();
        assert_eq!(report.after, fs::metadata(&output).unwrap().len());
        assert_eq!(report.target_reached, None);
        assert_eq!(page_count(&output).unwrap(), 1);
        sizes.push(report.after);
    }
    assert!(sizes[2] < sizes[0], "{sizes:?}");

    let output = work.path().join("target.pdf");
    let report =
        compress_document(&source, &output, CompressionLevel::Light, Some(sizes[2])).unwrap();
    assert_eq!(report.target_reached, Some(true));
    assert!(report.after <= sizes[2]);
    let report =
        compress_document(&source, &output, CompressionLevel::Balanced, Some(100)).unwrap();
    assert_eq!(report.target_reached, Some(false));
    assert!(report.after < report.before);
    assert_eq!(page_count(&output).unwrap(), 1);
    println!(
        "Preset sizes: {sizes:?}; strongest target attempt: {}",
        report.after
    );
}

#[test]
fn pdf_merge_export_and_preview_need_no_external_tools() {
    let work = tempfile::tempdir().unwrap();
    let nested = work.path().join("nested.pdf");
    write_nested_pdf(&nested);
    let fixture = Path::new(env!("CARGO_MANIFEST_DIR")).join("assets/41.png");
    let original = Document::load(&nested).unwrap();
    let contents: Vec<_> = original
        .page_iter()
        .map(|id| original.get_page_content(id))
        .collect();

    // PDF, image, PDF: the image becomes its own page between the two documents.
    let merged = work.path().join("merged.pdf");
    let outcome = convert(
        &[nested.clone(), fixture.clone(), nested.clone()],
        Some(Format::Pdf),
        None,
        Some(merged.clone()),
        false,
    )
    .unwrap();
    assert!(matches!(outcome, ConversionOutcome::Saved(_)));
    let doc = Document::load(&merged).unwrap();
    let ids: Vec<_> = doc.page_iter().collect();
    assert_eq!(ids.len(), 7);
    for (index, expected) in [0, 1, 2].into_iter().chain([0, 1, 2]).enumerate() {
        let page = if index < 3 {
            ids[index]
        } else {
            ids[index + 1]
        };
        assert_eq!(doc.get_page_content(page), contents[expected]);
        let media_box = doc.get_dictionary(page).unwrap().get(b"MediaBox").unwrap();
        assert_eq!(media_box.as_array().unwrap().len(), 4);
    }

    let pages = work.path().join("pages");
    convert(
        std::slice::from_ref(&merged),
        Some(Format::Png),
        None,
        Some(pages.clone()),
        false,
    )
    .unwrap();
    let mut exported: Vec<_> = fs::read_dir(&pages)
        .unwrap()
        .map(|entry| entry.unwrap().file_name().into_string().unwrap())
        .collect();
    exported.sort();
    assert_eq!(exported.len(), 7);
    assert_eq!(exported[0], "page-0001.png");
    // 300 × 400 pt at 150 dpi.
    let first = image::open(pages.join("page-0001.png")).unwrap().to_rgb8();
    assert_eq!(first.dimensions(), (625, 833));
    // The first square is black, the rest of the page white.
    assert_eq!(first.get_pixel(20, 833 - 40).0, [0, 0, 0]);
    assert_eq!(first.get_pixel(300, 300).0, [255, 255, 255]);

    let preview = image::load_from_memory(&thumbnail(&nested, 160).unwrap()).unwrap();
    assert_eq!(preview.height(), 160);
    let preview = image::load_from_memory(&thumbnail(&fixture, 160).unwrap()).unwrap();
    assert!(preview.width().max(preview.height()) <= 160);
}
