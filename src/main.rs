mod cli;

use std::process::ExitCode;

use clap::Parser;

use cli::OptionsArgs;
use project_x::conversion::{self, Collision, ConversionOutcome, ExportOptions};

fn main() -> ExitCode {
    let args = OptionsArgs::parse();

    let result = if args.has_export_options() {
        let mut options = ExportOptions {
            collision: args.on_conflict.unwrap_or(Collision::Fail),
            ..ExportOptions::default()
        };
        let image = &mut options.image;
        if let Some(quality) = args.quality {
            image.quality = quality.max(1);
        } else if args.format == Some(conversion::Format::Jpg) {
            image.quality = 85;
        }
        image.lossless = args.lossless;
        image.effort = args.effort.unwrap_or(image.effort);
        image.max_side = args.max_side.unwrap_or(0);
        image.metadata = args.metadata.unwrap_or_default();
        if let Some(name) = args.name {
            options.name_pattern = name;
        }
        conversion::convert_with_options(
            &args.input_paths,
            args.format,
            args.output,
            args.compress,
            &options,
            &|_| {},
        )
    } else {
        conversion::convert(
            &args.input_paths,
            args.format,
            args.quality,
            args.output,
            args.compress,
        )
    };

    match result {
        Ok(ConversionOutcome::Saved(output)) => {
            println!("Saved {}", output.display());
            ExitCode::SUCCESS
        }
        Ok(ConversionOutcome::Batch(report)) => {
            for (input, error) in &report.failures {
                eprintln!("{}: {error}", input.display());
            }
            println!(
                "Converted {} image(s), {} skipped, {} failed. Output: {}",
                report.converted,
                report.skipped,
                report.failures.len(),
                report.output.display()
            );

            if report.failures.is_empty() {
                ExitCode::SUCCESS
            } else {
                ExitCode::FAILURE
            }
        }
        Err(error) => {
            eprintln!("Conversion failed: {error}");
            ExitCode::FAILURE
        }
    }
}
