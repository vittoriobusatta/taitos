//! HEIC and HEIF photos are read without libheif, through the FFmpeg shipped
//! with the app. Skipped (and says so) on a machine without FFmpeg, unless
//! `TAITOS_REQUIRE_FFMPEG` is set (as in CI): then a missing FFmpeg fails.
//!
//! FFmpeg reads HEIC since version 7.0. Older ones (Ubuntu 24.04 ships 6.1, and
//! the Linux app uses the system's FFmpeg) cannot: the test is then skipped.

use std::{path::Path, process::Command};

use project_x::conversion::{ffmpeg_path, thumbnail, video_available};

/// The major version of the FFmpeg the library uses, when it says one:
/// `ffmpeg version 6.1.1-3ubuntu5` or `ffmpeg version n7.1` give 6 and 7.
fn ffmpeg_major() -> Option<u32> {
    let output = Command::new(ffmpeg_path()?).arg("-version").output().ok()?;
    let text = String::from_utf8_lossy(&output.stdout);
    let version = text
        .split_whitespace()
        .nth(2)?
        .trim_start_matches(['n', 'N']);
    version.split('.').next()?.parse().ok()
}

#[test]
fn a_heic_photo_opens_without_libheif() {
    if !video_available() {
        assert!(
            !ffmpeg_required(),
            "FFmpeg not found, and TAITOS_REQUIRE_FFMPEG is set"
        );
        eprintln!("FFmpeg not found: HEIC test skipped.");
        return;
    }
    if let Some(major) = ffmpeg_major().filter(|major| *major < 7) {
        eprintln!("FFmpeg {major} cannot read HEIC (7.0 and later can): HEIC test skipped.");
        return;
    }
    let sample = Path::new(env!("CARGO_MANIFEST_DIR")).join("tests/fixtures/sample.heic");
    let jpeg = thumbnail(&sample, 64).expect("the HEIC photo is decoded");
    let image = image::load_from_memory(&jpeg)
        .expect("the thumbnail is a JPEG")
        .to_rgb8();
    assert_eq!(image.dimensions(), (64, 48));
    // Red on the left half, blue on the right: the pixels are the photo's.
    let [red, _, blue] = image.get_pixel(8, 24).0;
    assert!(red > 180 && blue < 80, "left half is red, got {red}/{blue}");
    let [red, _, blue] = image.get_pixel(56, 24).0;
    assert!(
        blue > 180 && red < 80,
        "right half is blue, got {red}/{blue}"
    );
}

/// Whether `TAITOS_REQUIRE_FFMPEG` is on (any value but empty or `0`): CI sets it,
/// and there a missing FFmpeg is a broken setup, not a reason to skip.
fn ffmpeg_required() -> bool {
    std::env::var("TAITOS_REQUIRE_FFMPEG").is_ok_and(|value| !value.is_empty() && value != "0")
}
