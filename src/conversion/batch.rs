use std::{
    fs,
    path::{Path, PathBuf},
    sync::{
        Mutex,
        atomic::{AtomicUsize, Ordering},
    },
    thread,
};

use super::{
    BatchProgress, BatchReport, ConversionResult, ExportOptions, Format, options::export_image,
    output_parent, raster::is_heif,
};

/// What became of one image: its size in bytes, `None` when skipped, or why it
/// failed (a string, as `Box<dyn Error>` is not `Send`).
type ImageResult = Result<Option<u64>, String>;

/// Converts every image on its own worker, one per CPU core (a few when
/// `options.eco` asks for a calm run), and calls
/// `on_progress` as soon as each file is written (from the worker thread).
pub(super) fn convert_images(
    inputs: &[PathBuf],
    format: Format,
    options: &ExportOptions,
    output: Option<PathBuf>,
    on_progress: &(dyn Fn(BatchProgress) + Sync),
) -> ConversionResult<BatchReport> {
    let mut images = Vec::new();
    let mut failures = Vec::new();

    for input in inputs {
        if !input.is_dir() {
            images.push(input.clone());
            continue;
        }

        match list_images(input) {
            Ok(files) if files.is_empty() => {
                failures.push((
                    input.clone(),
                    "No PNG, JPEG, WebP, HEIC or HEIF images found.".into(),
                ));
            }
            Ok(files) => images.extend(files),
            Err(error) => failures.push((input.clone(), error.to_string())),
        }
    }

    let output = output.unwrap_or_else(|| {
        let first = &inputs[0];
        let base = if first.is_dir() {
            first
        } else {
            output_parent(first)
        };
        base.join("converted")
    });

    if !images.is_empty() {
        fs::create_dir_all(&output)?;
    }

    let total = images.len();
    let workers = if options.eco {
        super::calm_threads()
    } else {
        thread::available_parallelism().map_or(4, |count| count.get())
    }
    .min(total);
    let next = AtomicUsize::new(0);
    let done = AtomicUsize::new(0);
    // Errors cross threads as strings: `Box<dyn Error>` is not `Send`.
    let results: Mutex<Vec<(usize, ImageResult)>> = Mutex::new(Vec::with_capacity(total));

    thread::scope(|scope| {
        for _ in 0..workers {
            scope.spawn(|| {
                loop {
                    let index = next.fetch_add(1, Ordering::Relaxed);
                    let Some(input) = images.get(index) else {
                        break;
                    };
                    let result = export_image(input, &output, format, options, index + 1, total)
                        .map_err(|error| error.to_string());
                    let done = done.fetch_add(1, Ordering::Relaxed) + 1;
                    on_progress(BatchProgress {
                        input: input.clone(),
                        done,
                        total,
                        result: result.clone().map(Option::unwrap_or_default),
                        skipped: matches!(result, Ok(None)),
                    });
                    results
                        .lock()
                        .unwrap_or_else(|poisoned| poisoned.into_inner())
                        .push((index, result));
                }
            });
        }
    });

    let mut results = results
        .into_inner()
        .unwrap_or_else(|poisoned| poisoned.into_inner());
    results.sort_by_key(|(index, _)| *index);
    let mut converted = 0;
    let mut skipped = 0;
    let mut written = 0;
    for (index, result) in results {
        match result {
            Ok(None) => skipped += 1,
            Ok(Some(size)) => {
                converted += 1;
                written += size;
            }
            Err(error) => failures.push((images[index].clone(), error)),
        }
    }

    Ok(BatchReport {
        output,
        converted,
        skipped,
        written,
        failures,
    })
}

pub(super) fn list_images(folder: &Path) -> ConversionResult<Vec<PathBuf>> {
    let mut images = Vec::new();
    for entry in fs::read_dir(folder)? {
        let entry = entry?;
        let path = entry.path();
        let supported = path
            .extension()
            .and_then(|extension| extension.to_str())
            .is_some_and(|extension| {
                ["png", "jpg", "jpeg", "webp"]
                    .iter()
                    .any(|format| extension.eq_ignore_ascii_case(format))
            });
        if (supported || is_heif(&path)) && entry.file_type()?.is_file() {
            images.push(path);
        }
    }
    images.sort();
    Ok(images)
}
