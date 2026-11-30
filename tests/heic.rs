//! HEIC and HEIF photos are read without libheif, through the FFmpeg shipped
//! with the app. Skipped (and says so) on a machine without FFmpeg.

use std::path::Path;

use project_x::conversion::{thumbnail, video_available};

#[test]
fn a_heic_photo_opens_without_libheif() {
    if !video_available() {
        eprintln!("FFmpeg not found: HEIC test skipped.");
        return;
    }
    let sample = Path::new(env!("CARGO_MANIFEST_DIR")).join("tests/fixtures/sample.heic");
    let jpeg = thumbnail(&sample, 64).expect("the HEIC photo is decoded");
    let image = image::load_from_memory(&jpeg).expect("the thumbnail is a JPEG").to_rgb8();
    assert_eq!(image.dimensions(), (64, 48));
    // Red on the left half, blue on the right: the pixels are the photo's.
    let [red, _, blue] = image.get_pixel(8, 24).0;
    assert!(red > 180 && blue < 80, "left half is red, got {red}/{blue}");
    let [red, _, blue] = image.get_pixel(56, 24).0;
    assert!(blue > 180 && red < 80, "right half is blue, got {red}/{blue}");
}
