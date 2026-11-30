//! The `project_x` command line, run as a user would: real process, real files,
//! exit codes and messages checked.

use std::{fs, path::Path};

use assert_cmd::Command;
use image::{Rgb, RgbImage};
use predicates::prelude::*;

fn cli() -> Command {
    Command::new(assert_cmd::cargo::cargo_bin!("project_x"))
}

fn write_image(path: &Path, width: u32, height: u32) {
    RgbImage::from_fn(width, height, |x, y| {
        Rgb([(x % 256) as u8, (y % 256) as u8, 128])
    })
    .save(path)
    .unwrap();
}

#[test]
fn help_lists_the_options() {
    cli()
        .arg("--help")
        .assert()
        .success()
        .stdout(predicate::str::contains("convert images and PDFs locally"))
        .stdout(predicate::str::contains("--format"))
        .stdout(predicate::str::contains("--on-conflict"));
}

#[test]
fn an_input_is_required() {
    cli()
        .assert()
        .code(2)
        .stderr(predicate::str::contains("<INPUT>"));
}

#[test]
fn out_of_range_values_are_refused_before_any_work() {
    let work = tempfile::tempdir().unwrap();
    let input = work.path().join("photo.png");
    write_image(&input, 8, 8);
    for args in [["--quality", "101"], ["--effort", "7"], ["--format", "gif"]] {
        cli().arg(&input).args(args).assert().code(2);
    }
    // Nothing was written next to the input.
    assert_eq!(fs::read_dir(work.path()).unwrap().count(), 1);
}

#[test]
fn converts_one_image_next_to_the_input() {
    let work = tempfile::tempdir().unwrap();
    let input = work.path().join("photo.png");
    write_image(&input, 40, 30);

    cli()
        .arg(&input)
        .assert()
        .success()
        .stdout(predicate::str::starts_with("Saved "))
        .stdout(predicate::str::contains("photo.webp"));
    let output = image::open(work.path().join("photo.webp")).unwrap();
    assert_eq!((output.width(), output.height()), (40, 30));
}

#[test]
fn writes_a_jpeg_where_asked() {
    let work = tempfile::tempdir().unwrap();
    let input = work.path().join("photo.png");
    write_image(&input, 40, 30);
    let output = work.path().join("out.jpeg");

    cli()
        .arg(&input)
        .args(["--format", "jpeg", "--quality", "60", "--output"])
        .arg(&output)
        .assert()
        .success();
    assert_eq!(
        image::ImageFormat::from_path(&output).unwrap(),
        image::ImageFormat::Jpeg
    );
    assert_eq!(image::open(&output).unwrap().width(), 40);
}

#[test]
fn refuses_options_that_do_not_fit_the_format() {
    let work = tempfile::tempdir().unwrap();
    let input = work.path().join("photo.png");
    write_image(&input, 8, 8);

    cli()
        .arg(&input)
        .args(["--format", "png", "--quality", "50"])
        .assert()
        .code(1)
        .stderr(predicate::str::contains(
            "--quality is available for JPEG and WebP",
        ));
    cli()
        .arg(&input)
        .args(["--format", "png", "--compress"])
        .assert()
        .code(1)
        .stderr(predicate::str::contains(
            "Use --compress with JPEG, WebP or PDF",
        ));
    cli()
        .arg(&input)
        .args(["--format", "webp", "--output"])
        .arg(work.path().join("photo.png.jpg"))
        .assert()
        .code(1)
        .stderr(predicate::str::contains("must have the .webp extension"));
}

#[test]
fn a_missing_input_fails_with_a_message() {
    let work = tempfile::tempdir().unwrap();
    cli()
        .arg(work.path().join("nowhere.png"))
        .assert()
        .failure()
        .stderr(predicate::str::contains("Conversion failed"));
}

#[test]
fn batch_names_shrinks_and_skips_taken_names() {
    let work = tempfile::tempdir().unwrap();
    let inputs = work.path().join("in");
    fs::create_dir(&inputs).unwrap();
    for name in ["a.png", "b.png", "c.png"] {
        write_image(&inputs.join(name), 300, 100);
    }
    let out = work.path().join("out");
    let batch = || {
        cli()
            .arg(&inputs)
            .args(["--format", "png", "--max-side", "60"])
            .args(["--name", "{n}-{nom}-{largeur}", "--on-conflict", "skip"])
            .arg("--output")
            .arg(&out)
            .assert()
            .success()
    };

    batch().stdout(predicate::str::contains(
        "Converted 3 image(s), 0 skipped, 0 failed",
    ));
    let mut names: Vec<_> = fs::read_dir(&out)
        .unwrap()
        .map(|entry| entry.unwrap().file_name().into_string().unwrap())
        .collect();
    names.sort();
    assert_eq!(names, ["01-a-60.png", "02-b-60.png", "03-c-60.png"]);
    let first = image::open(out.join("01-a-60.png")).unwrap();
    assert_eq!((first.width(), first.height()), (60, 20));

    // The same batch again: every name is taken, so every image is skipped.
    batch().stdout(predicate::str::contains(
        "Converted 0 image(s), 3 skipped, 0 failed",
    ));
}

#[test]
fn a_failed_image_in_a_batch_is_named_and_fails_the_run() {
    let work = tempfile::tempdir().unwrap();
    let good = work.path().join("good.png");
    let broken = work.path().join("broken.png");
    write_image(&good, 8, 8);
    fs::write(&broken, b"not an image").unwrap();

    cli()
        .arg(&good)
        .arg(&broken)
        .arg("--output")
        .arg(work.path().join("out"))
        .assert()
        .code(1)
        .stdout(predicate::str::contains(
            "Converted 1 image(s), 0 skipped, 1 failed",
        ))
        .stderr(predicate::str::contains("broken.png"));
}

#[test]
fn images_become_one_pdf_and_a_pdf_becomes_images() {
    let work = tempfile::tempdir().unwrap();
    let first = work.path().join("1.png");
    let second = work.path().join("2.jpg");
    write_image(&first, 200, 100);
    write_image(&second, 100, 200);
    let pdf = work.path().join("album.pdf");

    cli()
        .args([&first, &second])
        .args(["--format", "pdf", "--output"])
        .arg(&pdf)
        .assert()
        .success();
    assert_eq!(project_x::conversion::page_count(&pdf).unwrap(), 2);

    cli().arg(&pdf).args(["--format", "png"]).assert().success();
    let pages = work.path().join("album-pages");
    assert!(pages.join("page-0001.png").is_file());
    assert!(pages.join("page-0002.png").is_file());

    // Compressing a lone PDF writes a copy and leaves the original alone.
    let before = fs::read(&pdf).unwrap();
    cli().arg(&pdf).arg("--compress").assert().success();
    assert_eq!(fs::read(&pdf).unwrap(), before);
    assert_eq!(
        project_x::conversion::page_count(&work.path().join("album-compressed.pdf")).unwrap(),
        2
    );
}
