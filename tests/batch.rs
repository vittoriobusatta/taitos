use std::{fs, path::PathBuf, sync::Mutex};

use project_x::conversion::{ConversionOutcome, Format, convert_with_progress};

#[test]
fn batch_reports_each_image_as_it_finishes() {
    let work = tempfile::tempdir().unwrap();
    let inputs: Vec<PathBuf> = (0..6)
        .map(|index| {
            let path = work.path().join(format!("image-{index}.png"));
            image::RgbImage::from_pixel(64, 48, image::Rgb([index * 40, 120, 200]))
                .save(&path)
                .unwrap();
            path
        })
        .collect();
    let broken = work.path().join("broken.png");
    fs::write(&broken, b"not an image").unwrap();
    let mut all = inputs.clone();
    all.push(broken.clone());

    let events = Mutex::new(Vec::new());
    let outcome = convert_with_progress(
        &all,
        Some(Format::Webp),
        Some(75),
        Some(work.path().join("out")),
        false,
        &|progress| events.lock().unwrap().push(progress),
    )
    .unwrap();

    let ConversionOutcome::Batch(report) = outcome else {
        panic!("expected a batch");
    };
    assert_eq!(report.converted, 6);
    assert_eq!(report.failures.len(), 1);
    assert_eq!(report.failures[0].0, broken);

    let events = events.into_inner().unwrap();
    assert_eq!(events.len(), 7);
    let mut done: Vec<usize> = events.iter().map(|event| event.done).collect();
    done.sort();
    assert_eq!(done, (1..=7).collect::<Vec<_>>());
    assert!(events.iter().all(|event| event.total == 7));

    let mut written = 0;
    for input in &inputs {
        let output = work
            .path()
            .join("out")
            .join(input.with_extension("webp").file_name().unwrap());
        let size = fs::metadata(&output).unwrap().len();
        written += size;
        let event = events.iter().find(|event| &event.input == input).unwrap();
        assert_eq!(event.result, Ok(size));
    }
    assert_eq!(report.written, written);
}
