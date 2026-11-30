//! Video conversions through FFmpeg. Every test is skipped (and says so) on a
//! machine without FFmpeg, where the app cannot read videos either, unless
//! `TAITOS_REQUIRE_FFMPEG` is set (as in CI): then a missing FFmpeg fails.

use std::{
    path::{Path, PathBuf},
    process::Command,
    sync::{
        Mutex,
        atomic::{AtomicBool, Ordering},
    },
};

use taitos::conversion::{
    AudioTrack, Collision, VideoOptions, VideoOutput, VideoProgress, convert_videos, ffmpeg_path,
    thumbnail, video_available, video_info, webm_available,
};

fn skipped() -> bool {
    if video_available() {
        return false;
    }
    // CI sets it: there, a missing FFmpeg is a broken setup, not a reason to skip.
    assert!(
        !ffmpeg_required(),
        "FFmpeg not found, and TAITOS_REQUIRE_FFMPEG is set"
    );
    eprintln!("FFmpeg not found: video test skipped.");
    true
}

/// A test pattern with a beep, made by FFmpeg itself.
fn sample(folder: &Path, name: &str, size: &str, seconds: &str, sound: bool) -> PathBuf {
    let path = folder.join(name);
    // The FFmpeg the library uses, not whichever one is on PATH.
    let mut command = Command::new(ffmpeg_path().expect("FFmpeg found"));
    command.args([
        "-hide_banner",
        "-loglevel",
        "error",
        "-y",
        "-f",
        "lavfi",
        "-i",
    ]);
    command.arg(format!("testsrc2=size={size}:rate=30"));
    if sound {
        command.args(["-f", "lavfi", "-i", "sine=frequency=440"]);
    }
    command
        .args(["-t", seconds, "-pix_fmt", "yuv420p"])
        .arg(&path);
    assert!(
        command.status().expect("ffmpeg runs").success(),
        "sample {name}"
    );
    path
}

fn run(
    inputs: &[PathBuf],
    options: &VideoOptions,
    output: &Path,
) -> (taitos::conversion::VideoReport, Vec<VideoProgress>) {
    let events = Mutex::new(Vec::new());
    let report = convert_videos(
        inputs,
        options,
        Some(output.to_path_buf()),
        &AtomicBool::new(false),
        &|progress| events.lock().unwrap().push(progress),
    )
    .expect("conversion runs");
    (report, events.into_inner().unwrap())
}

#[test]
fn reads_what_a_video_is() {
    if skipped() {
        return;
    }
    let folder = tempfile::tempdir().unwrap();
    let video = sample(folder.path(), "clip.mov", "640x360", "2", true);
    let info = video_info(&video).unwrap();
    assert_eq!((info.width, info.height), (640, 360));
    assert!(
        (info.duration - 2.0).abs() < 0.2,
        "duration {}",
        info.duration
    );
    assert!((info.fps - 30.0).abs() < 0.1);
    assert!(info.has_audio);
    assert!(info.size > 0);

    let silent = sample(folder.path(), "silent.mp4", "320x240", "1", false);
    assert!(!video_info(&silent).unwrap().has_audio);

    let jpeg = thumbnail(&video, 160).unwrap();
    assert_eq!(&jpeg[..2], [0xff, 0xd8], "a JPEG");
}

#[test]
fn converts_a_batch_to_mp4_and_reports_progress() {
    if skipped() {
        return;
    }
    let folder = tempfile::tempdir().unwrap();
    let inputs = [
        sample(folder.path(), "a.mov", "1280x720", "2", true),
        sample(folder.path(), "b.mkv", "640x360", "1", false),
    ];
    let output = folder.path().join("out");
    let options = VideoOptions {
        max_height: 480,
        fps: 24,
        ..VideoOptions::default()
    };
    let (report, events) = run(&inputs, &options, &output);

    assert_eq!(report.batch.converted, 2);
    assert!(
        report.batch.failures.is_empty(),
        "{:?}",
        report.batch.failures
    );
    assert!(!report.cancelled);
    let a = video_info(&output.join("a.mp4")).unwrap();
    assert_eq!((a.width, a.height, a.codec.as_str()), (854, 480, "h264"));
    assert!((a.fps - 24.0).abs() < 0.1);
    assert!(a.has_audio);
    // Smaller than 480p already: kept as it is.
    let b = video_info(&output.join("b.mp4")).unwrap();
    assert_eq!((b.width, b.height), (640, 360));
    assert_eq!(report.batch.written, a.size + b.size);

    let finished: Vec<_> = events
        .iter()
        .filter(|event| event.result.is_some())
        .collect();
    assert_eq!(finished.len(), 2);
    assert!(
        finished
            .iter()
            .all(|event| event.total == 2 && event.fraction == 1.0)
    );
    assert_eq!(finished.iter().map(|event| event.done).max(), Some(2));
    // No partial file is left behind.
    assert_eq!(std::fs::read_dir(&output).unwrap().count(), 2);
}

#[test]
fn every_output_kind_writes_its_file() {
    if skipped() {
        return;
    }
    let folder = tempfile::tempdir().unwrap();
    let input = [sample(folder.path(), "clip.mov", "640x360", "1", true)];
    let output = folder.path().join("out");
    for (kind, name) in [
        (VideoOutput::Lighter, "clip.mov"),
        (VideoOutput::Webm, "clip.webm"),
        (VideoOutput::Gif, "clip.gif"),
        (VideoOutput::Audio, "clip.m4a"),
    ] {
        if kind == VideoOutput::Webm && !webm_available() {
            eprintln!("libvpx-vp9 does not run here: WebM skipped.");
            continue;
        }
        let options = VideoOptions {
            output: kind,
            audio: AudioTrack::Light,
            normalize: true,
            ..VideoOptions::default()
        };
        let (report, _) = run(&input, &options, &output);
        assert!(
            report.batch.failures.is_empty(),
            "{name}: {:?}",
            report.batch.failures
        );
        assert!(output.join(name).is_file(), "{name} is written");
    }
    if webm_available() {
        assert_eq!(video_info(&output.join("clip.webm")).unwrap().codec, "vp9");
    }
    assert!(!video_info(&output.join("clip.gif")).unwrap().has_audio);
}

#[test]
fn names_follow_the_pattern_and_the_collision_rule() {
    if skipped() {
        return;
    }
    let folder = tempfile::tempdir().unwrap();
    let input = [sample(folder.path(), "clip.mp4", "320x240", "1", true)];
    let output = folder.path().join("out");
    let options = VideoOptions {
        audio: AudioTrack::Remove,
        name_pattern: "{nom}-{largeur}-q{qualité}".into(),
        ..VideoOptions::default()
    };
    run(&input, &options, &output);
    run(&input, &options, &output);
    assert!(output.join("clip-320-q70.mp4").is_file());
    assert!(
        output.join("clip-320-q70-2.mp4").is_file(),
        "the second run is renamed"
    );
    assert!(
        !video_info(&output.join("clip-320-q70.mp4"))
            .unwrap()
            .has_audio
    );

    let (report, events) = run(
        &input,
        &VideoOptions {
            collision: Collision::Skip,
            ..options
        },
        &output,
    );
    assert_eq!((report.batch.converted, report.batch.skipped), (0, 1));
    assert!(events.iter().any(|event| event.skipped));
}

#[test]
fn a_broken_file_fails_alone_and_a_stopped_batch_keeps_nothing_partial() {
    if skipped() {
        return;
    }
    let folder = tempfile::tempdir().unwrap();
    let broken = folder.path().join("broken.mp4");
    std::fs::write(&broken, b"not a video").unwrap();
    let good = sample(folder.path(), "good.mp4", "320x240", "1", false);
    let output = folder.path().join("out");
    let (report, _) = run(&[broken.clone(), good], &VideoOptions::default(), &output);
    assert_eq!(report.batch.converted, 1);
    assert_eq!(report.batch.failures.len(), 1);
    assert_eq!(report.batch.failures[0].0, broken);

    // Stopped from the first progress event on.
    let long = [sample(folder.path(), "long.mp4", "1280x720", "20", false)];
    let stopped = folder.path().join("stopped");
    let cancel = AtomicBool::new(false);
    let report = convert_videos(
        &long,
        &VideoOptions::default(),
        Some(stopped.clone()),
        &cancel,
        &|_| cancel.store(true, Ordering::Relaxed),
    )
    .unwrap();
    assert!(report.cancelled);
    assert_eq!(report.batch.converted, 0);
    assert_eq!(
        std::fs::read_dir(&stopped).unwrap().count(),
        0,
        "the partial file is removed"
    );
}

/// A video already squeezed hard (like one sent through a messaging app): converting it
/// must never hand back something heavier than it was.
#[test]
fn never_heavier_than_the_source() {
    if skipped() {
        return;
    }
    let folder = tempfile::tempdir().unwrap();
    let source = folder.path().join("message.mp4");
    // The FFmpeg the library uses, not whichever one is on PATH (CI has none there).
    let ffmpeg = ffmpeg_path().expect("FFmpeg found");
    let encoders = String::from_utf8_lossy(
        &Command::new(ffmpeg)
            .args(["-hide_banner", "-encoders"])
            .output()
            .unwrap()
            .stdout,
    )
    .into_owned();
    // An H.264 source squeezed hard. The LGPL FFmpeg shipped with the app has no
    // libx264: use VideoToolbox on macOS. Windows has no encoder that honors a
    // bitrate, so the test is skipped there (Linux runs it with libx264).
    let has = |name: &str| {
        encoders
            .lines()
            .any(|line| line.split_whitespace().nth(1) == Some(name))
    };
    let squeeze: &[&str] = if has("libx264") {
        &["-c:v", "libx264", "-crf", "40"]
    } else if has("h264_videotoolbox") {
        &["-c:v", "h264_videotoolbox", "-b:v", "150k"]
    } else {
        // Media Foundation (Windows) ignores the bitrate, CBR or not: its file is
        // not squeezed, so the test would prove nothing there.
        eprintln!("No H.264 encoder that honors a bitrate: test skipped.");
        return;
    };
    let made = Command::new(ffmpeg)
        .args([
            "-hide_banner",
            "-loglevel",
            "error",
            "-y",
            "-f",
            "lavfi",
            "-i",
            "testsrc2=size=1024x576:rate=25",
        ])
        .args(["-f", "lavfi", "-i", "sine=frequency=440", "-t", "6"])
        .args(squeeze)
        .args(["-pix_fmt", "yuv420p", "-c:a", "aac", "-b:a", "48k"])
        .arg(&source)
        .status()
        .unwrap();
    assert!(made.success());
    let before = std::fs::metadata(&source).unwrap().len();
    // Squeezed means under about 850 kb/s over 6 s: libx264 at CRF 40 gives about
    // 400, the VideoToolbox of CI runners about 750 for 150 asked. More, and the
    // encoder ignored the bitrate.
    assert!(
        before < 650_000,
        "the source is {before} bytes: {squeeze:?} ignored the bitrate"
    );

    // The last two cannot copy the original (the sound changes): they are encoded again, lower.
    let cases = [
        (VideoOutput::Mp4, 90, false),
        (VideoOutput::Lighter, 90, false),
        (VideoOutput::Webm, 90, false),
        (VideoOutput::Webm, 100, true),
        (VideoOutput::Mp4, 100, true),
    ];
    for (index, (output, quality, normalize)) in cases.into_iter().enumerate() {
        if output == VideoOutput::Webm && !webm_available() {
            continue;
        }
        let out = folder.path().join(format!("{index}-{output:?}"));
        let options = VideoOptions {
            output,
            quality,
            normalize,
            ..VideoOptions::default()
        };
        let (report, events) = run(std::slice::from_ref(&source), &options, &out);
        assert_eq!(
            report.batch.converted, 1,
            "{output:?}: {:?}",
            report.batch.failures
        );
        let after = report.batch.written;
        assert!(
            after <= before,
            "{output:?} q{quality}: {after} bytes from {before}"
        );
        let last = events.last().unwrap();
        if output != VideoOutput::Webm && !normalize {
            // H.264 in MP4 already: the original is the best answer, and it says so.
            assert!(last.kept, "{output:?}: {after} bytes from {before}");
        }
    }
}

/// Whether `TAITOS_REQUIRE_FFMPEG` is on (any value but empty or `0`): CI sets it,
/// and there a missing FFmpeg is a broken setup, not a reason to skip.
fn ffmpeg_required() -> bool {
    std::env::var("TAITOS_REQUIRE_FFMPEG").is_ok_and(|value| !value.is_empty() && value != "0")
}
