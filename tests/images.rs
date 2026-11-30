//! Image conversion through the library: every input format to every output
//! format, the export settings, and the inputs that must be refused.

use std::{
    fs,
    path::{Path, PathBuf},
};

use image::{DynamicImage, ImageFormat, Rgb, RgbImage};
use project_x::conversion::{
    Collision, ConversionOutcome, ExportOptions, Format, ImageOptions, NameParts, convert,
    convert_with_options, fit_size, image_size, page_count, render_name,
};
use proptest::prelude::*;
use rstest::rstest;

/// A 64 × 48 picture with a gradient, so encoders have real work to do.
fn sample() -> RgbImage {
    RgbImage::from_fn(64, 48, |x, y| Rgb([(x * 4) as u8, (y * 5) as u8, 90]))
}

fn write_sample(folder: &Path, name: &str) -> PathBuf {
    let path = folder.join(name);
    let format = ImageFormat::from_path(&path).unwrap();
    // The `image` crate's WebP encoder is lossless only, which is all a source needs.
    DynamicImage::ImageRgb8(sample())
        .save_with_format(&path, format)
        .unwrap();
    path
}

fn saved(outcome: ConversionOutcome) -> PathBuf {
    match outcome {
        ConversionOutcome::Saved(path) => path,
        ConversionOutcome::Batch(_) => panic!("expected a single file"),
    }
}

#[rstest]
fn converts_each_format_to_each_format(
    #[values("png", "jpg", "jpeg", "webp")] from: &str,
    #[values(Format::Png, Format::Jpg, Format::Webp, Format::Pdf)] to: Format,
) {
    let work = tempfile::tempdir().unwrap();
    let input = write_sample(work.path(), &format!("source.{from}"));
    let (extension, expected) = match to {
        Format::Png => ("png", Some(ImageFormat::Png)),
        Format::Jpg => ("jpg", Some(ImageFormat::Jpeg)),
        Format::Webp => ("webp", Some(ImageFormat::WebP)),
        Format::Pdf => ("pdf", None),
    };
    let output = work.path().join(format!("out.{extension}"));

    let written = saved(
        convert(
            std::slice::from_ref(&input),
            Some(to),
            None,
            Some(output.clone()),
            false,
        )
        .unwrap(),
    );
    assert_eq!(written, output);
    match expected {
        Some(format) => {
            let bytes = fs::read(&output).unwrap();
            assert_eq!(image::guess_format(&bytes).unwrap(), format);
            assert_eq!(image_size(&output), Some((64, 48)));
        }
        None => assert_eq!(page_count(&output).unwrap(), 1),
    }
}

#[test]
fn png_and_lossless_webp_keep_every_pixel() {
    let work = tempfile::tempdir().unwrap();
    let input = write_sample(work.path(), "source.png");
    for (format, name) in [(Format::Png, "copy.png"), (Format::Webp, "copy.webp")] {
        // WebP without a quality is lossless, as it always was.
        let output = work.path().join(name);
        convert(
            std::slice::from_ref(&input),
            Some(format),
            None,
            Some(output.clone()),
            false,
        )
        .unwrap();
        assert_eq!(image::open(&output).unwrap().to_rgb8(), sample(), "{name}");
    }
}

#[test]
fn lower_quality_gives_smaller_files() {
    let work = tempfile::tempdir().unwrap();
    let input = work.path().join("noise.png");
    // Noise compresses badly: quality makes a visible difference.
    let mut seed = 1u32;
    RgbImage::from_fn(256, 256, |_, _| {
        seed = seed.wrapping_mul(1_664_525).wrapping_add(1_013_904_223);
        let [a, b, c, _] = seed.to_le_bytes();
        Rgb([a, b, c])
    })
    .save(&input)
    .unwrap();

    for (format, extension) in [(Format::Jpg, "jpg"), (Format::Webp, "webp")] {
        let size = |quality: u8| {
            let output = work.path().join(format!("q{quality}.{extension}"));
            convert(
                std::slice::from_ref(&input),
                Some(format),
                Some(quality),
                Some(output.clone()),
                false,
            )
            .unwrap();
            fs::metadata(output).unwrap().len()
        };
        let (low, high) = (size(20), size(95));
        assert!(low < high, "{extension}: q20 {low} B, q95 {high} B");
    }
}

#[test]
fn max_side_shrinks_and_never_enlarges() {
    let work = tempfile::tempdir().unwrap();
    let input = write_sample(work.path(), "source.png");
    for (max_side, expected) in [(32, (32, 24)), (500, (64, 48)), (0, (64, 48))] {
        let options = ExportOptions {
            image: ImageOptions {
                max_side,
                ..ImageOptions::default()
            },
            ..ExportOptions::default()
        };
        let output = work.path().join(format!("max-{max_side}.png"));
        convert_with_options(
            std::slice::from_ref(&input),
            Some(Format::Png),
            Some(output.clone()),
            false,
            &options,
            &|_| {},
        )
        .unwrap();
        assert_eq!(image_size(&output), Some(expected), "max_side {max_side}");
    }
}

#[test]
fn a_batch_with_overrides_follows_each_files_settings() {
    let work = tempfile::tempdir().unwrap();
    let small = write_sample(work.path(), "small.png");
    let full = write_sample(work.path(), "full.png");
    let mut options = ExportOptions {
        image: ImageOptions {
            max_side: 16,
            ..ImageOptions::default()
        },
        name_pattern: "{nom}-{largeur}".into(),
        collision: Collision::Fail,
        ..ExportOptions::default()
    };
    options
        .overrides
        .insert(full.clone(), ImageOptions::default());
    let out = work.path().join("out");

    let outcome = convert_with_options(
        &[small, full],
        Some(Format::Png),
        Some(out.clone()),
        false,
        &options,
        &|_| {},
    )
    .unwrap();
    let ConversionOutcome::Batch(report) = outcome else {
        panic!("expected a batch")
    };
    assert_eq!(report.converted, 2, "{:?}", report.failures);
    assert_eq!(image_size(&out.join("small-16.png")), Some((16, 12)));
    assert_eq!(image_size(&out.join("full-64.png")), Some((64, 48)));
}

#[rstest]
#[case::no_input(&[], Some(Format::Png), None, false, "at least one input")]
#[case::quality_too_high(&["a.png"], Some(Format::Jpg), Some(101), false, "between 0 and 100")]
#[case::quality_for_png(&["a.png"], Some(Format::Png), Some(50), false, "available for JPEG and WebP")]
#[case::compress_png(&["a.png"], Some(Format::Png), None, true, "--compress with JPEG, WebP or PDF")]
#[case::lone_pdf(&["a.pdf"], Some(Format::Pdf), None, false, "Add another input to merge")]
#[case::two_pdfs_to_images(&["a.pdf", "b.pdf"], Some(Format::Png), None, false, "Use one PDF input")]
fn refuses_what_makes_no_sense(
    #[case] names: &[&str],
    #[case] format: Option<Format>,
    #[case] quality: Option<u8>,
    #[case] compress: bool,
    #[case] message: &str,
) {
    let work = tempfile::tempdir().unwrap();
    let inputs: Vec<_> = names.iter().map(|name| work.path().join(name)).collect();
    let error = match convert(&inputs, format, quality, None, compress) {
        Ok(_) => panic!("should fail with {message:?}"),
        Err(error) => error.to_string(),
    };
    assert!(error.contains(message), "{error:?} lacks {message:?}");
}

#[test]
fn refuses_a_wrong_extension_and_overwriting_the_input() {
    let work = tempfile::tempdir().unwrap();
    let input = write_sample(work.path(), "source.png");
    let before = fs::read(&input).unwrap();

    let wrong = convert(
        std::slice::from_ref(&input),
        Some(Format::Webp),
        None,
        Some(work.path().join("out.png")),
        false,
    );
    assert!(wrong.is_err_and(|error| error.to_string().contains(".webp extension")));

    let same = convert(
        std::slice::from_ref(&input),
        Some(Format::Png),
        None,
        Some(input.clone()),
        false,
    );
    assert!(same.is_err_and(|error| error.to_string().contains("different from the input")));
    assert_eq!(fs::read(&input).unwrap(), before);
}

#[test]
fn invalid_export_settings_are_refused() {
    let work = tempfile::tempdir().unwrap();
    let input = write_sample(work.path(), "source.png");
    for image in [
        ImageOptions {
            quality: 0,
            ..ImageOptions::default()
        },
        ImageOptions {
            effort: 7,
            ..ImageOptions::default()
        },
    ] {
        let options = ExportOptions {
            image,
            ..ExportOptions::default()
        };
        assert!(
            convert_with_options(
                std::slice::from_ref(&input),
                Some(Format::Webp),
                None,
                false,
                &options,
                &|_| {}
            )
            .is_err(),
            "{image:?}"
        );
    }
}

proptest! {
    #[test]
    fn fit_size_stays_within_bounds_and_keeps_the_ratio(
        width in 1u32..20_000,
        height in 1u32..20_000,
        max_side in 0u32..5_000,
    ) {
        let (w, h) = fit_size(width, height, max_side);
        prop_assert!(w >= 1 && h >= 1);
        // Never enlarges.
        prop_assert!(w <= width && h <= height);
        if max_side == 0 || width.max(height) <= max_side {
            prop_assert_eq!((w, h), (width, height));
        } else {
            prop_assert_eq!(w.max(h), max_side);
            // Rounding moves the short side by at most one pixel.
            let exact = f64::from(width.min(height)) * f64::from(max_side) / f64::from(width.max(height));
            prop_assert!((f64::from(w.min(h)) - exact).abs() <= 1.0, "{} vs {}", w.min(h), exact);
        }
    }

    #[test]
    fn rendered_names_are_always_usable_file_names(
        // Any text, and short mixes of the characters names trip on.
        pattern in prop_oneof![".{0,40}", "[ .{}nom-]{0,12}"],
        // Real stems can be odd too: `. .png` has the stem `. `.
        stem in prop_oneof!["[a-zA-Z0-9_-]{1,20}", "[ .a/]{1,6}"],
        index in 1usize..1_000,
    ) {
        let parts = NameParts {
            stem: &stem,
            index,
            total: 999,
            date: "2026-11-30",
            width: 1920,
            quality: "75",
        };
        let name = render_name(&pattern, &parts);
        prop_assert!(!name.is_empty());
        prop_assert!(!name.chars().any(|c| c.is_control() || "/\\:*?\"<>|".contains(c)), "{:?}", name);
        prop_assert!(!name.starts_with('.') && !name.ends_with('.'), "{:?}", name);
        prop_assert_eq!(name.trim(), name.as_str());
    }
}
