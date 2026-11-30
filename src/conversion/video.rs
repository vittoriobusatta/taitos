//! Video conversion and compression.
//!
//! The encoding is done by FFmpeg, a separate program that runs on this
//! computer: nothing is uploaded. On macOS and Windows the copy shipped with the
//! app is the only one used; on Linux it is the system's. `ffprobe` is used when
//! it sits next to that `ffmpeg`; without it, `ffmpeg` itself says what a video is.

use std::{
    collections::HashMap,
    env, fs,
    io::{BufRead, BufReader, Read},
    path::{Path, PathBuf},
    process::{Command, Stdio},
    sync::{
        Mutex, OnceLock,
        atomic::{AtomicBool, AtomicUsize, Ordering},
    },
    thread,
    time::{Duration, Instant},
};

use super::{
    BatchReport, Collision, ConversionResult,
    options::{NameParts, persist, render_name, today},
    output_parent,
};

/// Extensions read as videos, lowercase.
/// A GIF is read like a video: it moves, and FFmpeg decodes it.
pub const VIDEO_EXTENSIONS: [&str; 7] = ["mp4", "mov", "m4v", "webm", "mkv", "avi", "gif"];

pub fn is_video(path: &Path) -> bool {
    path.extension()
        .and_then(|value| value.to_str())
        .is_some_and(|value| VIDEO_EXTENSIONS.contains(&value.to_ascii_lowercase().as_str()))
}

/// What a video becomes.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum VideoOutput {
    /// H.264 and AAC in an MP4 file: plays everywhere.
    Mp4,
    /// The same kind of file, re-encoded to be much smaller.
    Lighter,
    /// VP9 and Opus in a WebM file, for websites.
    Webm,
    /// An animated GIF, without sound, at most 480 px high.
    Gif,
    /// An animated WebP: like a GIF, ten to thirty times lighter.
    AnimatedWebp,
    /// The sound track alone, as an M4A file.
    Audio,
}

/// What happens to the sound track of a video output.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub enum AudioTrack {
    #[default]
    Keep,
    /// A lower bitrate: 96 kb/s.
    Light,
    Remove,
}

/// Settings of a video export.
#[derive(Clone, Debug)]
pub struct VideoOptions {
    pub output: VideoOutput,
    /// 1–100. 70 is visually close to the source.
    pub quality: u8,
    /// Shortest side in pixels ("1080" for 1080p); 0 keeps the original. Never enlarges.
    pub max_height: u32,
    /// Frames per second; 0 keeps the original. Never adds frames.
    pub fps: u32,
    pub audio: AudioTrack,
    /// Brings every video to the same loudness.
    pub normalize: bool,
    /// Keeps the recording date and the other tags of the source.
    pub keep_date: bool,
    /// One video at a time on a few threads: slower, and the computer stays cool.
    pub eco: bool,
    /// Output name without the extension; same tokens as image exports.
    pub name_pattern: String,
    pub collision: Collision,
    /// What `{date}` becomes, as `YYYY-MM-DD`; today (UTC) when empty.
    pub date: String,
    /// The part of a video to keep, in seconds from its start, by input path.
    /// Videos without an entry are kept whole.
    pub trims: HashMap<PathBuf, Trim>,
}

/// The part of a video kept: from `start` to `end`, in seconds.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Trim {
    pub start: f64,
    pub end: f64,
}

impl Trim {
    /// The part of a video of `duration` seconds this trim really keeps, or `None`
    /// when it keeps the whole video (or makes no sense).
    fn within(self, duration: f64) -> Option<Self> {
        let start = self.start.max(0.0);
        let end = if duration > 0.0 {
            self.end.min(duration)
        } else {
            self.end
        };
        // NaN (a broken duration) keeps nothing either.
        let kept = end - start;
        if kept.is_nan()
            || kept <= 0.05
            || (start < 0.05 && duration > 0.0 && end > duration - 0.05)
        {
            return None;
        }
        Some(Self { start, end })
    }
}

impl Default for VideoOptions {
    fn default() -> Self {
        Self {
            output: VideoOutput::Mp4,
            quality: 70,
            max_height: 0,
            fps: 0,
            audio: AudioTrack::Keep,
            normalize: false,
            keep_date: true,
            eco: false,
            name_pattern: "{nom}".into(),
            collision: Collision::Rename,
            date: String::new(),
            trims: HashMap::new(),
        }
    }
}

/// What FFmpeg reads from a video file.
#[derive(Clone, Debug)]
pub struct VideoInfo {
    pub path: PathBuf,
    /// File size in bytes.
    pub size: u64,
    /// In seconds.
    pub duration: f64,
    /// As displayed: a phone video filmed upright is taller than wide.
    pub width: u32,
    pub height: u32,
    pub fps: f64,
    pub has_audio: bool,
    pub codec: String,
    /// Bitrate of the video track in kb/s; 0 when unknown.
    pub bitrate: u32,
    /// Bitrate of the sound track in kb/s; 0 when unknown or silent.
    pub audio_bitrate: u32,
    /// Empty when the video is silent.
    pub audio_codec: String,
}

/// Sent while a video is encoded (`result` is `None`) and once when it is finished.
#[derive(Clone)]
pub struct VideoProgress {
    pub input: PathBuf,
    /// Videos finished so far, this one included when `result` is set.
    pub done: usize,
    pub total: usize,
    /// How far this video is, 0 to 1.
    pub fraction: f32,
    /// Size in bytes of the written file, or why it failed.
    pub result: Option<Result<u64, String>>,
    /// Left out: its output name was taken ([`Collision::Skip`]).
    pub skipped: bool,
    /// Re-encoded, it would have been heavier: the original was copied as it is.
    pub kept: bool,
    /// The file written, once it is.
    pub output: Option<PathBuf>,
}

/// What [`convert_videos`] did.
pub struct VideoReport {
    pub batch: BatchReport,
    /// Stopped before the end: the videos already written stay.
    pub cancelled: bool,
}

// ---------------------------------------------------------------- tools

struct Tools {
    ffmpeg: PathBuf,
    /// Absent from the copy shipped with the app: `ffmpeg -i` is read instead.
    ffprobe: Option<PathBuf>,
    encoders: String,
    /// Whether libvpx-vp9 really encodes here: see `Tools::has`.
    vp9: OnceLock<bool>,
}

/// The folder of the copy shipped with the app, when the app has one.
static SHIPPED: OnceLock<PathBuf> = OnceLock::new();

/// Tells where the app keeps its own FFmpeg. Call it once at startup, before
/// any video is read; later calls are ignored.
pub fn set_video_tools_folder(folder: PathBuf) {
    let _ = SHIPPED.set(folder);
}

const MISSING: &str = "FFmpeg is not installed: videos need it.";

fn executable(name: &str) -> String {
    if cfg!(windows) {
        format!("{name}.exe")
    } else {
        name.to_string()
    }
}

/// Folders searched for `ffmpeg`, most specific first.
///
/// On macOS and Windows only the copy that comes with the app is used, never one
/// installed on the computer (Homebrew, PATH): every machine then reads and
/// encodes the same way. Linux has no copy: the .deb depends on the system's.
fn tool_folders() -> Vec<PathBuf> {
    let mut folders = Vec::new();
    // An explicit choice, for tests and for trying another build.
    if let Some(folder) = env::var_os("TAITOS_FFMPEG_DIR") {
        folders.push(PathBuf::from(folder));
    }
    if let Some(folder) = SHIPPED.get() {
        folders.push(folder.clone());
    }
    // Next to the executable, or in the bundle's resources: the command line and
    // dev builds find target/<profile>/ffmpeg/ffmpeg this way.
    if let Ok(exe) = env::current_exe()
        && let Some(folder) = exe.parent()
    {
        for base in [
            folder.to_path_buf(),
            folder.join("../Resources"),
            folder.join("resources"),
        ] {
            folders.push(base.join("ffmpeg"));
            folders.push(base);
        }
    }
    if !cfg!(any(target_os = "macos", windows)) {
        if let Some(path) = env::var_os("PATH") {
            folders.extend(env::split_paths(&path));
        }
        // Apps opened from the desktop do not get the terminal's PATH.
        for folder in ["/usr/bin", "/usr/local/bin", "/snap/bin"] {
            folders.push(PathBuf::from(folder));
        }
    }
    folders
}

fn command(program: &Path) -> Command {
    let mut command = Command::new(program);
    command.stdin(Stdio::null());
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        // CREATE_NO_WINDOW: no console flashes over the app.
        command.creation_flags(0x0800_0000);
    }
    command
}

fn tools() -> ConversionResult<&'static Tools> {
    static TOOLS: OnceLock<Option<Tools>> = OnceLock::new();
    TOOLS
        .get_or_init(|| {
            let name = executable("ffmpeg");
            // The first one that runs: a copy made for another kind of computer is passed over.
            tool_folders()
                .iter()
                .map(|folder| folder.join(&name))
                .filter(|path| path.is_file())
                .find_map(|ffmpeg| {
                    let output = command(&ffmpeg)
                        .args(["-hide_banner", "-encoders"])
                        .output();
                    let output = match output {
                        Ok(output) if output.status.success() => output,
                        // Said once: a copy that does not run is otherwise passed over silently.
                        Ok(output) => {
                            eprintln!(
                                "FFmpeg: {} does not run ({}), passed over.",
                                ffmpeg.display(),
                                output.status
                            );
                            return None;
                        }
                        Err(error) => {
                            eprintln!(
                                "FFmpeg: {} does not run ({error}), passed over.",
                                ffmpeg.display()
                            );
                            return None;
                        }
                    };
                    let encoders = String::from_utf8_lossy(&output.stdout).into_owned();
                    // Only the `ffprobe` that came with this `ffmpeg`: the same videos are then read
                    // the same way on every machine that runs the copy shipped with the app.
                    let ffprobe = ffmpeg
                        .parent()
                        .map(|folder| folder.join(executable("ffprobe")))
                        .filter(|path| path.is_file());
                    Some(Tools {
                        ffmpeg,
                        ffprobe,
                        encoders,
                        vp9: OnceLock::new(),
                    })
                })
        })
        .as_ref()
        .ok_or_else(|| MISSING.into())
}

impl Tools {
    fn has(&self, encoder: &str) -> bool {
        let listed = self
            .encoders
            .lines()
            .any(|line| line.split_whitespace().nth(1) == Some(encoder));
        // The Windows FFmpeg shipped with the app has a libvpx built without runtime CPU
        // detection: it uses AVX-512 everywhere, and stops with an illegal instruction
        // (0xC000001D) on most processors. Listed is not enough: ten frames are encoded the way a conversion does.
        listed && (encoder != "libvpx-vp9" || *self.vp9.get_or_init(|| self.encodes_vp9()))
    }

    fn encodes_vp9(&self) -> bool {
        let tried = command(&self.ffmpeg)
            .args([
                "-hide_banner",
                "-loglevel",
                "error",
                "-f",
                "lavfi",
                "-i",
                "testsrc2=size=640x360:rate=30",
                "-frames:v",
                "10",
                "-c:v",
                "libvpx-vp9",
                "-b:v",
                "1000k",
                "-crf",
                "32",
                "-pix_fmt",
                "yuv420p",
                "-row-mt",
                "1",
                "-deadline",
                "good",
                "-cpu-used",
                "3",
                "-f",
                "null",
                "-",
            ])
            .output();
        match tried {
            Ok(output) if output.status.success() => true,
            Ok(output) => {
                eprintln!(
                    "FFmpeg: libvpx-vp9 does not run on this computer ({}): no WebM.",
                    failure(&String::from_utf8_lossy(&output.stderr), output.status)
                );
                false
            }
            Err(_) => false,
        }
    }
}

/// Whether FFmpeg was found: without it, videos cannot be read.
pub fn video_available() -> bool {
    tools().is_ok()
}

/// Whether WebM can be written: FFmpeg was found and its VP9 encoder runs here.
pub fn webm_available() -> bool {
    tools().is_ok_and(|tools| tools.has("libvpx-vp9"))
}

/// The `ffmpeg` that is used, when one was found.
pub fn ffmpeg_path() -> Option<&'static Path> {
    tools().ok().map(|tools| tools.ffmpeg.as_path())
}

// ---------------------------------------------------------------- probe

fn parse_rate(value: &str) -> f64 {
    match value.split_once('/') {
        Some((n, d)) => {
            let (n, d) = (
                n.parse::<f64>().unwrap_or(0.0),
                d.parse::<f64>().unwrap_or(0.0),
            );
            if d > 0.0 { n / d } else { 0.0 }
        }
        None => value.parse().unwrap_or(0.0),
    }
}

/// What the probe says of a video, before the rotation is applied.
#[derive(Debug, Default, PartialEq)]
struct Probe {
    duration: f64,
    width: u32,
    height: u32,
    fps: f64,
    /// In degrees: a phone held upright stores its frames lying down.
    rotation: f64,
    has_audio: bool,
    codec: String,
    /// In kb/s, 0 when not given.
    video_kbps: u32,
    audio_kbps: u32,
    audio_codec: String,
}

/// Reads the length, size and codecs of a video.
pub fn video_info(path: &Path) -> ConversionResult<VideoInfo> {
    let tools = tools()?;
    let probe = match &tools.ffprobe {
        Some(ffprobe) => probe_with_ffprobe(ffprobe, path)?,
        None => probe_with_ffmpeg(&tools.ffmpeg, path)?,
    };
    let (mut width, mut height) = (probe.width, probe.height);
    if (probe.rotation.abs().round() as i64) % 180 == 90 {
        std::mem::swap(&mut width, &mut height);
    }
    let size = fs::metadata(path).map(|meta| meta.len()).unwrap_or(0);
    // Not every file states the bitrate of its tracks: the whole file, less the sound, is close.
    let bitrate = if probe.video_kbps > 0 {
        probe.video_kbps
    } else if probe.duration > 0.0 {
        ((size as f64 * 8.0 / 1000.0 / probe.duration) as u32).saturating_sub(probe.audio_kbps)
    } else {
        0
    };
    Ok(VideoInfo {
        path: path.to_path_buf(),
        size,
        duration: probe.duration,
        width,
        height,
        fps: probe.fps,
        has_audio: probe.has_audio,
        codec: probe.codec,
        bitrate,
        audio_bitrate: probe.audio_kbps,
        audio_codec: probe.audio_codec,
    })
}

fn probe_with_ffprobe(ffprobe: &Path, path: &Path) -> ConversionResult<Probe> {
    let output = command(ffprobe)
        .args(["-v", "error", "-show_entries"])
        .arg(
            "format=duration:stream=codec_type,codec_name,width,height,avg_frame_rate,duration,bit_rate\
             :stream_disposition=attached_pic:stream_side_data=rotation:stream_tags=rotate",
        )
        .args(["-of", "default=noprint_wrappers=0"])
        .arg(path)
        .output()?;
    if !output.status.success() {
        return Err(read_error(&String::from_utf8_lossy(&output.stderr)).into());
    }

    let mut streams: Vec<HashMap<String, String>> = Vec::new();
    let mut format = HashMap::new();
    let mut in_format = false;
    for line in String::from_utf8_lossy(&output.stdout).lines() {
        match line.trim() {
            "[STREAM]" => streams.push(HashMap::new()),
            "[FORMAT]" => in_format = true,
            "[/FORMAT]" => in_format = false,
            line => {
                let Some((key, value)) = line.split_once('=') else {
                    continue;
                };
                if in_format {
                    format.insert(key.to_string(), value.to_string());
                } else if let Some(stream) = streams.last_mut() {
                    stream
                        .entry(key.to_string())
                        .or_insert_with(|| value.to_string());
                }
            }
        }
    }
    let of_type = |kind: &str| {
        streams.iter().find(|stream| {
            stream.get("codec_type").is_some_and(|value| value == kind)
                // The cover image of a music file is not a video.
                && stream.get("DISPOSITION:attached_pic").is_none_or(|value| value != "1")
        })
    };
    let video = of_type("video").ok_or(NO_VIDEO)?;
    let audio = of_type("audio");
    let number = |key: &str| {
        video
            .get(key)
            .and_then(|value| value.parse::<u32>().ok())
            .unwrap_or(0)
    };
    let kbps = |stream: Option<&HashMap<String, String>>| {
        stream
            .and_then(|stream| stream.get("bit_rate"))
            .and_then(|value| value.parse::<u64>().ok())
            .map_or(0, |bits| (bits / 1000) as u32)
    };
    Ok(Probe {
        video_kbps: kbps(Some(video)),
        audio_kbps: kbps(audio),
        audio_codec: audio
            .and_then(|stream| stream.get("codec_name"))
            .cloned()
            .unwrap_or_default(),
        duration: format
            .get("duration")
            .or_else(|| video.get("duration"))
            .and_then(|value| value.parse::<f64>().ok())
            .unwrap_or(0.0),
        width: number("width"),
        height: number("height"),
        fps: video
            .get("avg_frame_rate")
            .map_or(0.0, |value| parse_rate(value)),
        rotation: video
            .get("rotation")
            .or_else(|| video.get("TAG:rotate"))
            .and_then(|value| value.parse::<f64>().ok())
            .unwrap_or(0.0),
        has_audio: audio.is_some(),
        codec: video.get("codec_name").cloned().unwrap_or_default(),
    })
}

const NO_VIDEO: &str = "This file has no video track.";

/// Without `ffprobe`: `ffmpeg -i` describes the file before saying it was given nothing to write.
fn probe_with_ffmpeg(ffmpeg: &Path, path: &Path) -> ConversionResult<Probe> {
    let output = command(ffmpeg)
        .args(["-hide_banner", "-i"])
        .arg(path)
        .output()?;
    let text = String::from_utf8_lossy(&output.stderr);
    match parse_description(&text) {
        Some(probe) => Ok(probe),
        // The file was opened and holds no video: say that, not FFmpeg's complaint about the missing output.
        None if text.contains("Input #0") => Err(NO_VIDEO.into()),
        None => Err(read_error(&text).into()),
    }
}

/// The codec that opens a stream description: `aac` in `aac (LC) (mp4a / …), 44100 Hz`.
fn first_word(description: &str) -> String {
    description
        .split([' ', ','])
        .next()
        .unwrap_or_default()
        .to_string()
}

/// The `1495 kb/s` piece of a stream description.
fn kbps_of(description: &str) -> u32 {
    description
        .split(", ")
        .find_map(|piece| {
            piece
                .trim()
                .split(" kb/s")
                .next()
                .filter(|_| piece.contains(" kb/s"))?
                .trim()
                .parse()
                .ok()
        })
        .unwrap_or(0)
}

/// `00:01:24.50` in seconds.
fn parse_clock(value: &str) -> Option<f64> {
    let mut parts = value.trim().split(':');
    let (hours, minutes, seconds) = (parts.next()?, parts.next()?, parts.next()?);
    Some(
        hours.parse::<f64>().ok()? * 3600.0
            + minutes.parse::<f64>().ok()? * 60.0
            + seconds.parse::<f64>().ok()?,
    )
}

/// `1920x1080` at the start of a piece of a stream line.
fn parse_size(piece: &str) -> Option<(u32, u32)> {
    let word = piece.split_whitespace().next()?;
    let (width, height) = word.split_once('x')?;
    let (width, height) = (width.parse::<u32>().ok()?, height.parse::<u32>().ok()?);
    (width > 0 && height > 0).then_some((width, height))
}

/// Reads what `ffmpeg -i` prints about a file:
///
/// ```text
/// Input #0, mov,mp4,m4a,3gp,3g2,mj2, from 'clip.mov':
///   Duration: 00:00:42.03, start: 0.000000, bitrate: 35492 kb/s
///   Stream #0:0[0x1](und): Video: hevc (Main 10) (hvc1 / 0x31637668), yuv420p10le(tv, bt2020nc), 3840x2160, 35300 kb/s, 59.94 fps, 59.94 tbr, 600 tbn (default)
///       Side data:
///         displaymatrix: rotation of -90.00 degrees
///   Stream #0:1[0x2](und): Audio: aac (LC) (mp4a / 0x6134706D), 44100 Hz, stereo, fltp, 189 kb/s (default)
/// ```
///
/// `None` when no video stream is described.
fn parse_description(text: &str) -> Option<Probe> {
    let mut probe = Probe::default();
    let mut found = false;
    // Whether the lines being read are those of the video stream kept.
    let mut in_video = false;
    for line in text
        .lines()
        .skip_while(|line| !line.starts_with("Input #0"))
    {
        let line = line.trim();
        // What comes after the inputs describes an output.
        if line.starts_with("Output #") || line.starts_with("Stream mapping") {
            break;
        }
        if let Some(rest) = line.strip_prefix("Duration:") {
            if probe.duration == 0.0 {
                probe.duration = rest.split(',').next().and_then(parse_clock).unwrap_or(0.0);
            }
        } else if line.starts_with("Stream #") {
            in_video = false;
            if let Some((_, audio)) = line.split_once(": Audio: ") {
                // Of several sound tracks, the first is the one converted.
                if !probe.has_audio {
                    probe.has_audio = true;
                    probe.audio_codec = first_word(audio);
                    probe.audio_kbps = kbps_of(audio);
                }
            } else if let Some((_, video)) = line.split_once(": Video: ") {
                // The cover image of a music file is not a video; of several videos, the first is kept.
                if found || line.contains("(attached pic)") {
                    continue;
                }
                found = true;
                in_video = true;
                probe.codec = first_word(video);
                probe.video_kbps = kbps_of(video);
                let pieces = || video.split(", ");
                if let Some((width, height)) = pieces().find_map(parse_size) {
                    (probe.width, probe.height) = (width, height);
                }
                let rate = |unit: &str| {
                    pieces().find_map(|piece| {
                        piece.trim().strip_suffix(unit)?.trim().parse::<f64>().ok()
                    })
                };
                probe.fps = rate(" fps").or_else(|| rate(" tbr")).unwrap_or(0.0);
            }
        } else if in_video {
            if let Some((_, rest)) = line.split_once("rotation of ") {
                probe.rotation = rest
                    .split_whitespace()
                    .next()
                    .and_then(|value| value.parse().ok())
                    .unwrap_or(0.0);
            } else if let Some(rest) = line.strip_prefix("rotate") {
                // Older FFmpeg: `rotate          : 90` among the stream's tags.
                if let Some(value) = rest
                    .trim_start()
                    .strip_prefix(':')
                    .and_then(|value| value.trim().parse().ok())
                {
                    probe.rotation = value;
                }
            }
        }
    }
    found.then_some(probe)
}

/// The last line FFmpeg wrote, which says what went wrong.
fn read_error(stderr: &str) -> String {
    stderr
        .lines()
        .rev()
        .map(str::trim)
        .find(|line| !line.is_empty())
        .unwrap_or("FFmpeg could not read this file.")
        .to_string()
}

/// A JPEG frame from the start of the video, at most `max` pixels on its longest side.
pub fn video_thumbnail(path: &Path, max: u32) -> ConversionResult<Vec<u8>> {
    let tools = tools()?;
    let scale =
        format!("scale={max}:{max}:force_original_aspect_ratio=decrease:force_divisible_by=2");
    // One second in skips the black frame many videos start with; shorter videos use their first frame.
    for seek in ["1", "0"] {
        let output = command(&tools.ffmpeg)
            .args(["-hide_banner", "-loglevel", "error", "-ss", seek, "-i"])
            .arg(path)
            .args([
                "-frames:v",
                "1",
                "-vf",
                &scale,
                "-f",
                "image2pipe",
                "-c:v",
                "mjpeg",
                "-q:v",
                "4",
                "pipe:1",
            ])
            .output()?;
        if output.status.success() && !output.stdout.is_empty() {
            return Ok(output.stdout);
        }
    }
    Err("No frame could be read from this video.".into())
}

/// `count` JPEG frames spread over the whole video, each at most `height` pixels high:
/// the strip under the player. A frame that cannot be read is left empty.
pub fn video_frames(path: &Path, count: usize, height: u32) -> ConversionResult<Vec<Vec<u8>>> {
    let tools = tools()?;
    let info = video_info(path)?;
    let count = count.clamp(1, 40);
    let scale = format!("scale=-2:{height}:force_divisible_by=2");
    let mut frames = Vec::with_capacity(count);
    for index in 0..count {
        let at = info.duration * (index as f64 + 0.5) / count as f64;
        let output = command(&tools.ffmpeg)
            .args([
                "-hide_banner",
                "-loglevel",
                "error",
                "-ss",
                &format!("{at:.3}"),
                "-i",
            ])
            .arg(path)
            .args([
                "-frames:v",
                "1",
                "-vf",
                &scale,
                "-f",
                "image2pipe",
                "-c:v",
                "mjpeg",
                "-q:v",
                "6",
                "pipe:1",
            ])
            .output()?;
        frames.push(if output.status.success() {
            output.stdout
        } else {
            Vec::new()
        });
    }
    Ok(frames)
}

/// The pixels of a still image FFmpeg can read but the app cannot (HEIC, HEIF),
/// as a PPM, turned the right way up.
///
/// An iPhone photo holds several images: the photo itself, cut into tiles that
/// a "tile grid" puts back together, a small preview and, since the iPhone 12,
/// a half-size grayscale HDR gain map. Left to choose, FFmpeg takes the largest
/// single image, which is that gain map: the photo, gray and dark. So the image
/// is named: the largest tile grid, else the primary (`default`) image.
pub(super) fn decode_still(path: &Path) -> ConversionResult<Vec<u8>> {
    let tools = tools().map_err(|_| HEIF_NEEDS_FFMPEG)?;
    let output = command(&tools.ffmpeg)
        .args(["-hide_banner", "-i"])
        .arg(path)
        .output()?;
    let layout = parse_still(&String::from_utf8_lossy(&output.stderr));
    if let Some(grid) = &layout.grid {
        // FFmpeg 8.1 puts the tiles together itself and names the result `[0:g:N]`.
        if let Some(pixels) = run_still(
            tools,
            path,
            &[],
            &["-map", &format!("[0:g:{}]", grid.index)],
        ) {
            return Ok(pixels);
        }
        // An older one hands over the tiles, which are put together here.
        if let Some(pixels) = stitch_grid(tools, path, grid) {
            return Ok(pixels);
        }
    } else if let Some(stream) = layout.stream
        && let Some(pixels) = run_still(tools, path, &[], &["-map", &format!("0:{stream}")])
    {
        return Ok(pixels);
    }
    let output = command(&tools.ffmpeg)
        .args(["-hide_banner", "-loglevel", "error"])
        .args(STILL_THREADS)
        .arg("-i")
        .arg(path)
        .args(STILL_OUTPUT)
        .output()?;
    if output.status.success() && !output.stdout.is_empty() {
        return Ok(output.stdout);
    }
    Err(read_error(&String::from_utf8_lossy(&output.stderr)).into())
}

const HEIF_NEEDS_FFMPEG: &str = "HEIC and HEIF photos are read by FFmpeg, which was not found.";

/// One photo is decoded on two threads: a batch already runs several photos at
/// once, and letting each FFmpeg take every core makes the computer hot.
const STILL_THREADS: [&str; 2] = ["-threads", "2"];

const STILL_OUTPUT: [&str; 9] = [
    "-frames:v",
    "1",
    "-f",
    "image2pipe",
    "-c:v",
    "ppm",
    "-pix_fmt",
    "rgb24",
    "pipe:1",
];

/// One frame as a PPM, `None` if FFmpeg fails.
fn run_still(tools: &Tools, path: &Path, before: &[&str], after: &[&str]) -> Option<Vec<u8>> {
    let output = command(&tools.ffmpeg)
        .args(["-hide_banner", "-loglevel", "error"])
        .args(STILL_THREADS)
        .args(before)
        .arg("-i")
        .arg(path)
        .args(after)
        .args(STILL_OUTPUT)
        .output()
        .ok()?;
    (output.status.success() && !output.stdout.is_empty()).then_some(output.stdout)
}

#[derive(Debug, Default, PartialEq)]
struct StillLayout {
    /// The largest tile grid.
    grid: Option<TileGrid>,
    /// Without a grid: the primary image, else the largest.
    stream: Option<usize>,
}

#[derive(Debug, PartialEq)]
struct TileGrid {
    index: usize,
    rotation: f64,
}

/// Reads what `ffmpeg -i` prints about a HEIF file:
///
/// ```text
///   Stream group #0:0[0x31]: Tile Grid: hevc (Main Still Picture) (hvc1 / 0x31637668), yuvj420p(pc), 4032x3024 (default)
///     Side data:
///       Display Matrix: rotation of -90.00 degrees
///   Stream #0:48[0x32]: Video: hevc (Main Still Picture) (hvc1 / 0x31637668), yuvj420p(pc), 320x240, 1 fps, 1 tbr, 1 tbn
///   Stream #0:49[0x33]: Video: hevc (Rext) (hvc1 / 0x31637668), gray(pc), 2016x1512, 1 fps, 1 tbr, 1 tbn
/// ```
fn parse_still(text: &str) -> StillLayout {
    // The index after `#0:`, up to `[` or `:`.
    let index = |rest: &str| -> Option<usize> {
        rest.strip_prefix("0:")?
            .split(|c: char| !c.is_ascii_digit())
            .next()?
            .parse()
            .ok()
    };
    let area = |line: &str| {
        line.split(", ")
            .find_map(parse_size)
            .map_or(0, |(w, h)| u64::from(w) * u64::from(h))
    };
    let mut grids: Vec<(usize, u64, f64)> = Vec::new();
    // Index, area, whether it is the primary image.
    let mut streams: Vec<(usize, u64, bool)> = Vec::new();
    let mut in_grid = false;
    for line in text.lines().map(str::trim) {
        if line.starts_with("Output #") || line.starts_with("Stream mapping") {
            break;
        }
        if let Some(rest) = line.strip_prefix("Stream group #") {
            in_grid = false;
            if line.contains(": Tile Grid:")
                && let Some(group) = index(rest)
            {
                grids.push((group, area(line), 0.0));
                in_grid = true;
            }
        } else if let Some(rest) = line.strip_prefix("Stream #") {
            in_grid = false;
            if line.contains(": Video:")
                && !line.contains("(attached pic)")
                && let Some(stream) = index(rest)
            {
                streams.push((stream, area(line), line.ends_with("(default)")));
            }
        } else if in_grid
            && let Some((_, rest)) = line.split_once("rotation of ")
            && let Some(grid) = grids.last_mut()
        {
            grid.2 = rest
                .split_whitespace()
                .next()
                .and_then(|value| value.parse().ok())
                .unwrap_or(0.0);
        }
    }
    let grid = grids
        .iter()
        .max_by_key(|grid| grid.1)
        .map(|&(index, _, rotation)| TileGrid { index, rotation });
    let stream = streams
        .iter()
        .find(|stream| stream.2)
        .or_else(|| streams.iter().max_by_key(|stream| stream.1))
        .map(|stream| stream.0);
    StillLayout { grid, stream }
}

/// Puts the tiles of a grid together, for an FFmpeg that hands them over one
/// by one. Where each tile goes is asked of `ffprobe`.
fn stitch_grid(tools: &Tools, path: &Path, grid: &TileGrid) -> Option<Vec<u8>> {
    let output = command(tools.ffprobe.as_ref()?)
        .args(["-v", "error", "-show_stream_groups", "-of", "compact"])
        .arg(path)
        .output()
        .ok()?;
    let text = String::from_utf8_lossy(&output.stdout);
    let line = text
        .lines()
        .find(|line| line.starts_with(&format!("stream_group|index={}|", grid.index)))?;
    let filter = grid_filter(line, grid.rotation)?;
    // Each tile carries the photo's rotation: it is applied once, to the whole.
    run_still(
        tools,
        path,
        &["-noautorotate"],
        &["-filter_complex", &filter, "-map", "[photo]"],
    )
}

/// The filter that puts the tiles described by one line of
/// `ffprobe -show_stream_groups -of compact` together, crops and turns the photo.
fn grid_filter(line: &str, rotation: f64) -> Option<String> {
    let mut size = (None, None, 0, 0);
    let mut tiles: Vec<(String, String, String)> = Vec::new();
    // The group's own fields come first; its streams follow, each from a bare `stream`.
    for field in line.split('|').take_while(|field| *field != "stream") {
        let Some((key, value)) = field.split_once('=') else {
            continue;
        };
        let key = key.rsplit(':').next().unwrap_or(key);
        match key {
            "width" => size.0 = value.parse::<u32>().ok(),
            "height" => size.1 = value.parse::<u32>().ok(),
            "horizontal_offset" => size.2 = value.parse().unwrap_or(0),
            "vertical_offset" => size.3 = value.parse().unwrap_or(0),
            "stream_index" => tiles.push((value.to_string(), String::new(), String::new())),
            "tile_horizontal_offset" => tiles.last_mut()?.1 = value.to_string(),
            "tile_vertical_offset" => tiles.last_mut()?.2 = value.to_string(),
            _ => {}
        }
    }
    let (width, height) = (size.0?, size.1?);
    if tiles.is_empty()
        || tiles
            .iter()
            .any(|tile| tile.1.is_empty() || tile.2.is_empty())
    {
        return None;
    }
    let inputs: String = tiles.iter().map(|tile| format!("[0:{}]", tile.0)).collect();
    let layout = tiles
        .iter()
        .map(|tile| format!("{}_{}", tile.1, tile.2))
        .collect::<Vec<_>>()
        .join("|");
    let turn = match (-rotation).rem_euclid(360.0).round() as i64 {
        90 => ",transpose=clock",
        180 => ",hflip,vflip",
        270 => ",transpose=cclock",
        _ => "",
    };
    let (x, y) = (size.2, size.3);
    let stack = if tiles.len() == 1 {
        "null".to_string()
    } else {
        format!("xstack=inputs={}:layout={layout}", tiles.len())
    };
    Some(format!(
        "{inputs}{stack},crop={width}:{height}:{x}:{y}{turn}[photo]"
    ))
}

// ---------------------------------------------------------------- encoding

/// The container and codecs of one output.
#[derive(Clone, Copy, PartialEq, Eq)]
enum Target {
    /// H.264 + AAC, in the container named by the extension.
    H264(&'static str),
    Webm,
    Gif,
    AnimatedWebp,
    Audio,
}

impl Target {
    /// A looping picture without sound: the GIF and its lighter cousin.
    fn animated(self) -> bool {
        matches!(self, Self::Gif | Self::AnimatedWebp)
    }

    fn of(output: VideoOutput, input: &Path) -> Self {
        match output {
            VideoOutput::Mp4 => Self::H264("mp4"),
            VideoOutput::Webm => Self::Webm,
            VideoOutput::Gif => Self::Gif,
            VideoOutput::AnimatedWebp => Self::AnimatedWebp,
            VideoOutput::Audio => Self::Audio,
            VideoOutput::Lighter => {
                let extension = input
                    .extension()
                    .and_then(|value| value.to_str())
                    .unwrap_or_default()
                    .to_ascii_lowercase();
                match extension.as_str() {
                    "webm" => Self::Webm,
                    "mov" => Self::H264("mov"),
                    "mkv" => Self::H264("mkv"),
                    _ => Self::H264("mp4"),
                }
            }
        }
    }

    fn extension(self) -> &'static str {
        match self {
            Self::H264(extension) => extension,
            Self::Webm => "webm",
            Self::Gif => "gif",
            Self::AnimatedWebp => "webp",
            Self::Audio => "m4a",
        }
    }
}

const GIF_HEIGHT: u32 = 480;
const GIF_FPS: u32 = 12;
/// A second output that throws its frames away: it reports how far the reading is.
/// A GIF waits for its palette and an animated WebP is written in one go at the end,
/// so without it FFmpeg's progress would stay at 0 until the very end.
const PROGRESS_TAP: &[&str] = &["-map", "[n]", "-f", "null", "-"];
/// The loudness streaming services aim for.
const LOUDNESS: &str = "loudnorm=I=-16:TP=-1.5:LRA=11";

/// The bound on the shortest side of the output; 0 for none. A GIF never exceeds 480 px.
fn size_limit(target: Target, options: &VideoOptions) -> u32 {
    match target {
        _ if target.animated() && options.max_height == 0 => GIF_HEIGHT,
        _ if target.animated() => options.max_height.min(GIF_HEIGHT),
        _ => options.max_height,
    }
}

/// Frames per second asked of the encoder; 0 keeps the source's. A video made into a GIF
/// slows to 12 by default; a GIF made into another keeps its own rhythm.
fn wanted_fps(target: Target, options: &VideoOptions, info: &VideoInfo) -> u32 {
    if target.animated() && options.fps == 0 && info.codec != "gif" {
        GIF_FPS
    } else {
        options.fps
    }
}

/// The size of the output, never larger than the source. `limit` bounds the shortest side.
fn output_size(info: &VideoInfo, limit: u32) -> (u32, u32) {
    let short = info.width.min(info.height);
    if limit == 0 || short <= limit || short == 0 {
        return (info.width, info.height);
    }
    let scale = f64::from(limit) / f64::from(short);
    // Encoders want even sizes.
    let even = |value: u32| ((f64::from(value) * scale / 2.0).round() as u32 * 2).max(2);
    (even(info.width), even(info.height))
}

/// Rough H.264 bitrate in kb/s for encoders without a quality mode.
fn bitrate(quality: u8, height: u32, lighter: bool) -> u32 {
    let base = if lighter { 2600.0 } else { 5200.0 };
    let size = (f64::from(height.max(240)) / 1080.0).powf(1.5);
    (base * ((f64::from(quality) - 70.0) / 22.0).exp() * size).max(150.0) as u32
}

/// The video bitrate, in kb/s, past which a re-encode is heavier than the source:
/// the source's own, scaled to the output's size and frame rate. 0 when unknown.
fn source_budget(info: &VideoInfo, width: u32, height: u32, fps: f64) -> u32 {
    if info.bitrate == 0 || info.width == 0 || info.height == 0 {
        return 0;
    }
    let area =
        f64::from(width) * f64::from(height) / (f64::from(info.width) * f64::from(info.height));
    let rate = if info.fps > 0.0 && fps > 0.0 {
        (fps / info.fps).min(1.0)
    } else {
        1.0
    };
    (f64::from(info.bitrate) * area.min(1.0).powf(0.75) * rate.sqrt()) as u32
}

/// Google's highest recommended VP9 bitrate for on-demand video at this size, in kb/s,
/// moved by the quality setting (+23 points doubles it, as the CRF scale does).
fn webm_ceiling(width: u32, height: u32, fps: f64, quality: f64) -> u32 {
    // 2610 kb/s for 1080p at 30 images per second, 1485 for 720p (developers.google.com/media/vp9/settings/vod).
    let pixels = (f64::from(width) * f64::from(height) / (1920.0 * 1080.0)).max(0.05);
    let fast = if fps > 35.0 { 1.67 } else { 1.0 };
    (2610.0 * pixels.powf(0.75) * fast * 2f64.powf((quality - 70.0) / 23.0)) as u32
}

/// The sound bitrate, never above what the source has.
fn audio_rate(target: u32, info: &VideoInfo) -> u32 {
    if info.audio_bitrate == 0 {
        target
    } else {
        target.min(info.audio_bitrate.max(48))
    }
}

fn add(args: &mut Vec<String>, values: &[&str]) {
    args.extend(values.iter().map(|value| value.to_string()));
}

/// Every FFmpeg argument between the input and the output path.
/// `fixed_rate` (kb/s) replaces the quality mode by a bitrate: the next tries of a video
/// that came out heavier than its source.
fn encode_args(
    tools: &Tools,
    target: Target,
    options: &VideoOptions,
    info: &VideoInfo,
    fixed_rate: Option<u32>,
) -> ConversionResult<Vec<String>> {
    let quality = f64::from(options.quality.clamp(1, 100));
    let lighter = options.output == VideoOutput::Lighter;
    let metadata = if options.keep_date { "0" } else { "-1" };
    let mut args: Vec<String> = Vec::new();

    if target == Target::Audio {
        if !info.has_audio {
            return Err("This video has no sound.".into());
        }
        add(
            &mut args,
            &["-map", "0:a:0", "-vn", "-c:a", "aac", "-b:a", "128k"],
        );
        if options.normalize {
            add(&mut args, &["-af", LOUDNESS]);
        }
        add(&mut args, &["-map_metadata", metadata]);
        return Ok(args);
    }

    let (mut width, mut height) = output_size(info, size_limit(target, options));
    if matches!(target, Target::H264(_) | Target::Webm) {
        // 4:2:0 video wants even sizes, and GIFs often are not.
        width = (width & !1).max(2);
        height = (height & !1).max(2);
    }
    let mut filters = Vec::new();
    let fps = wanted_fps(target, options, info);
    let mut out_fps = info.fps;
    if fps > 0 && (info.fps <= 0.0 || info.fps > f64::from(fps) + 0.5) {
        filters.push(format!("fps={fps}"));
        out_fps = f64::from(fps);
    }
    // Never more bits than the source had: re-encoding cannot add detail.
    let budget = source_budget(info, width, height, out_fps);
    let budget = if lighter { budget * 7 / 10 } else { budget };
    if (width, height) != (info.width, info.height) {
        filters.push(format!("scale={width}:{height}:flags=lanczos"));
    }

    if target == Target::Gif {
        // One palette for the whole clip, built from the frames themselves.
        filters.push("split=3[a][b][n];[a]palettegen=stats_mode=diff[p];[b][p]paletteuse=dither=bayer:bayer_scale=4[o]".into());
        add(
            &mut args,
            &["-filter_complex", &format!("[0:v:0]{}", filters.join(","))],
        );
        add(&mut args, PROGRESS_TAP);
        add(&mut args, &["-map", "[o]", "-an", "-loop", "0"]);
        return Ok(args);
    }
    if target == Target::AnimatedWebp {
        let encoder = ["libwebp_anim", "libwebp"]
            .into_iter()
            .find(|encoder| tools.has(encoder))
            .ok_or("This FFmpeg cannot write WebP (libwebp is missing).")?;
        filters.push("split[o][n]".into());
        add(
            &mut args,
            &["-filter_complex", &format!("[0:v:0]{}", filters.join(","))],
        );
        add(&mut args, PROGRESS_TAP);
        // Lossy, at the quality a GIF could only dream of. Effort 2 of 6: twice as fast as 4,
        // for 5 % more weight (measured on 480p footage).
        let quality = (quality * 0.75 + 22.5).round().clamp(30.0, 95.0);
        add(
            &mut args,
            &[
                "-map",
                "[o]",
                "-c:v",
                encoder,
                "-lossless",
                "0",
                "-quality",
                &format!("{quality}"),
            ],
        );
        add(
            &mut args,
            &[
                "-compression_level",
                "2",
                "-loop",
                "0",
                "-an",
                "-map_metadata",
                metadata,
            ],
        );
        return Ok(args);
    }

    add(&mut args, &["-map", "0:v:0"]);
    if !filters.is_empty() {
        add(&mut args, &["-vf", &filters.join(",")]);
    }
    if target == Target::Webm {
        if !tools.has("libvpx-vp9") {
            return Err("This FFmpeg cannot write WebM (libvpx-vp9 is missing).".into());
        }
        let crf = (50.0 - 0.26 * quality + if lighter { 4.0 } else { 0.0 })
            .round()
            .clamp(15.0, 55.0);
        // Constrained quality, as Google recommends for on-demand video: the CRF sets the
        // quality, the bitrate is a ceiling (the source's, or Google's for this size).
        let ceiling = webm_ceiling(width, height, out_fps, quality);
        let cap = if budget > 0 {
            budget.min(ceiling)
        } else {
            ceiling
        }
        .max(100);
        if let Some(rate) = fixed_rate {
            // Two passes would be exact; one pass at an average bitrate is close enough.
            add(
                &mut args,
                &[
                    "-c:v",
                    "libvpx-vp9",
                    "-b:v",
                    &format!("{rate}k"),
                    "-maxrate",
                    &format!("{rate}k"),
                ],
            );
            add(&mut args, &["-bufsize", &format!("{}k", rate * 2)]);
        } else {
            add(
                &mut args,
                &[
                    "-c:v",
                    "libvpx-vp9",
                    "-b:v",
                    &format!("{cap}k"),
                    "-crf",
                    &format!("{crf}"),
                ],
            );
        }
        add(
            &mut args,
            &[
                "-row-mt",
                "1",
                "-deadline",
                "good",
                "-cpu-used",
                "3",
                "-pix_fmt",
                "yuv420p",
            ],
        );
    } else {
        if let Some(rate) = fixed_rate {
            let encoder = [
                "libx264",
                "h264_videotoolbox",
                "libopenh264",
                "h264_mf",
                "h264_nvenc",
                "h264_qsv",
                "h264_amf",
            ]
            .into_iter()
            .find(|encoder| tools.has(encoder))
            .ok_or("This FFmpeg has no H.264 encoder.")?;
            add(
                &mut args,
                &[
                    "-c:v",
                    encoder,
                    "-b:v",
                    &format!("{rate}k"),
                    "-maxrate",
                    &format!("{rate}k"),
                ],
            );
            add(&mut args, &["-bufsize", &format!("{}k", rate * 2)]);
            if encoder == "h264_videotoolbox" {
                add(&mut args, &["-allow_sw", "1"]);
            }
        } else if tools.has("libx264") {
            let crf = (36.0 - 0.2 * quality + if lighter { 4.0 } else { 0.0 })
                .round()
                .clamp(14.0, 40.0);
            add(
                &mut args,
                &[
                    "-c:v",
                    "libx264",
                    "-preset",
                    "medium",
                    "-crf",
                    &format!("{crf}"),
                ],
            );
        } else if tools.has("h264_videotoolbox") && cfg!(target_arch = "aarch64") {
            // Builds without x264 on Apple systems: the system encoder has a quality mode too
            // (on Apple chips only; Intel Macs are given a bitrate below).
            let q = (quality - if lighter { 22.0 } else { 10.0 })
                .round()
                .clamp(20.0, 90.0);
            add(
                &mut args,
                &[
                    "-c:v",
                    "h264_videotoolbox",
                    "-q:v",
                    &format!("{q}"),
                    "-allow_sw",
                    "1",
                ],
            );
        } else {
            let encoder = [
                "h264_videotoolbox",
                "libopenh264",
                "h264_mf",
                "h264_nvenc",
                "h264_qsv",
                "h264_amf",
            ]
            .into_iter()
            .find(|encoder| tools.has(encoder))
            .ok_or("This FFmpeg has no H.264 encoder.")?;
            let mut rate = bitrate(options.quality, width.min(height), lighter);
            if budget > 0 {
                rate = rate.min(budget).max(100);
            }
            add(&mut args, &["-c:v", encoder, "-b:v", &format!("{rate}k")]);
        }
        add(&mut args, &["-pix_fmt", "yuv420p"]);
        if let Target::H264("mp4" | "mov") = target {
            add(&mut args, &["-movflags", "+faststart", "-tag:v", "avc1"]);
        }
    }

    if options.audio == AudioTrack::Remove || !info.has_audio {
        add(&mut args, &["-an"]);
    } else {
        let light = options.audio == AudioTrack::Light;
        add(&mut args, &["-map", "0:a:0"]);
        if target == Target::Webm {
            let codec = if tools.has("libopus") {
                "libopus"
            } else {
                "libvorbis"
            };
            let rate = audio_rate(if light { 64 } else { 128 }, info);
            add(&mut args, &["-c:a", codec, "-b:a", &format!("{rate}k")]);
        } else {
            let target = if light { 96 } else { 160 };
            if info.audio_codec == "aac"
                && !options.normalize
                && !light
                && info.audio_bitrate > 0
                && info.audio_bitrate <= target
            {
                // Already AAC and not too heavy: copied as it is, without a second loss.
                add(&mut args, &["-c:a", "copy"]);
            } else {
                add(
                    &mut args,
                    &[
                        "-c:a",
                        "aac",
                        "-b:a",
                        &format!("{}k", audio_rate(target, info)),
                    ],
                );
            }
        }
        if options.normalize {
            add(&mut args, &["-af", LOUDNESS]);
        }
    }
    // Subtitle and data tracks (phone videos carry several) do not fit every container.
    add(&mut args, &["-sn", "-dn", "-map_metadata", metadata]);
    Ok(args)
}

/// The arguments that copy the source into the target as it is, when the source already
/// has the target's codecs and nothing asked would change its picture or sound.
fn copy_args(target: Target, options: &VideoOptions, info: &VideoInfo) -> Option<Vec<String>> {
    let (video_ok, audio_ok) = match target {
        Target::H264(_) => (
            info.codec == "h264",
            matches!(info.audio_codec.as_str(), "aac" | ""),
        ),
        Target::Webm => (
            matches!(info.codec.as_str(), "vp9" | "vp8" | "av1"),
            matches!(info.audio_codec.as_str(), "opus" | "vorbis" | ""),
        ),
        Target::Gif | Target::AnimatedWebp | Target::Audio => return None,
    };
    let unchanged_picture = output_size(info, size_limit(target, options))
        == (info.width, info.height)
        && (options.fps == 0 || info.fps <= 0.0 || info.fps <= f64::from(options.fps) + 0.5);
    let sound = options.audio == AudioTrack::Remove
        || !info.has_audio
        || (options.audio == AudioTrack::Keep && audio_ok);
    if !(video_ok && unchanged_picture && sound && !options.normalize) {
        return None;
    }
    let mut args = Vec::new();
    add(&mut args, &["-map", "0:v:0", "-c:v", "copy"]);
    if options.audio == AudioTrack::Remove || !info.has_audio {
        add(&mut args, &["-an"]);
    } else {
        add(&mut args, &["-map", "0:a:0", "-c:a", "copy"]);
    }
    if let Target::H264("mp4" | "mov") = target {
        add(&mut args, &["-movflags", "+faststart"]);
    }
    let metadata = if options.keep_date { "0" } else { "-1" };
    add(&mut args, &["-sn", "-dn", "-map_metadata", metadata]);
    Some(args)
}

/// How many videos are encoded at once, and the thread limit of each (0: FFmpeg decides).
fn workload(eco: bool, total: usize) -> (usize, usize) {
    if eco {
        (1, super::calm_threads())
    } else {
        let cores = thread::available_parallelism().map_or(4, |count| count.get());
        ((if cores >= 8 { 2 } else { 1 }).min(total.max(1)), 0)
    }
}

/// Encodes one video into `folder`. Returns the size written, `None` when it was skipped.
#[allow(clippy::too_many_arguments)]
fn export_video(
    tools: &Tools,
    input: &Path,
    folder: &Path,
    options: &VideoOptions,
    index: usize,
    total: usize,
    threads: usize,
    cancel: &AtomicBool,
    on_fraction: &dyn Fn(f32),
) -> ConversionResult<Option<Written>> {
    let mut info = video_info(input)?;
    // A trimmed video is, for every rule below, a shorter and lighter video.
    let trim = options
        .trims
        .get(input)
        .and_then(|trim| trim.within(info.duration));
    if let Some(trim) = trim {
        let share = if info.duration > 0.0 {
            ((trim.end - trim.start) / info.duration).clamp(0.0, 1.0)
        } else {
            1.0
        };
        info.size = (info.size as f64 * share) as u64;
        info.duration = trim.end - trim.start;
    }
    let target = Target::of(options.output, input);
    let extension = target.extension();
    let stem = input
        .file_stem()
        .ok_or("The input has no file name.")?
        .to_string_lossy();
    let date = if options.date.is_empty() {
        today()
    } else {
        options.date.clone()
    };
    let name = render_name(
        &options.name_pattern,
        &NameParts {
            stem: &stem,
            index,
            total,
            date: &date,
            width: output_size(&info, size_limit(target, options)).0,
            quality: &options.quality.to_string(),
        },
    );
    if matches!(options.collision, Collision::Skip | Collision::Fail) {
        let taken = folder.join(format!("{name}.{extension}"));
        if taken.exists() {
            return match options.collision {
                Collision::Skip => Ok(None),
                _ => Err(format!("Output already exists: {}", taken.display()).into()),
            };
        }
    }

    let args = encode_args(tools, target, options, &info, None)?;
    // FFmpeg picks the container from the extension. Dropping the path deletes a partial file.
    let partial = tempfile::Builder::new()
        .prefix(".encoding-")
        .suffix(&format!(".{extension}"))
        .tempfile_in(folder)?
        .into_temp_path();
    run_ffmpeg(
        tools,
        input,
        trim,
        &args,
        threads,
        &partial,
        info.duration,
        cancel,
        on_fraction,
    )?;
    let mut size = fs::metadata(&partial)?.len();

    // Re-encoding an already well-compressed video can make it heavier: an encoder aims at a
    // quality, and spends bits copying the flaws of the first compression. Never hand that back.
    let mut kept = false;
    let lighter = options.output == VideoOutput::Lighter;
    // A lighter video must be clearly lighter, or the original is better.
    let limit = if lighter {
        info.size / 10 * 9
    } else {
        info.size
    };
    if matches!(target, Target::H264(_) | Target::Webm) && info.size > 0 && size > limit {
        if let Some(copy) = copy_args(target, options, &info) {
            run_ffmpeg(
                tools,
                input,
                trim,
                &copy,
                threads,
                &partial,
                0.0,
                cancel,
                &|_| {},
            )?;
            size = fs::metadata(&partial)?.len();
            kept = true;
        } else {
            // Another codec or settings that change the picture: encode again at a set bitrate,
            // below the source's, and check the size again after each try.
            let (width, height) = output_size(&info, size_limit(target, options));
            let fps = if options.fps > 0 && info.fps > f64::from(options.fps) + 0.5 {
                f64::from(options.fps)
            } else {
                info.fps
            };
            let budget = source_budget(&info, width, height, fps);
            let shares: &[u32] = if lighter {
                &[60, 40, 25]
            } else {
                &[80, 55, 35]
            };
            for share in shares {
                if budget == 0 || size <= limit {
                    break;
                }
                let rate = (budget * share / 100).max(100);
                let again = encode_args(tools, target, options, &info, Some(rate))?;
                run_ffmpeg(
                    tools,
                    input,
                    trim,
                    &again,
                    threads,
                    &partial,
                    0.0,
                    cancel,
                    &|_| {},
                )?;
                size = fs::metadata(&partial)?.len();
            }
        }
    }

    // Two videos may want the same name (a.mov and a.mp4): name them one at a time.
    static NAMING: Mutex<()> = Mutex::new(());
    let _guard = NAMING
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner());
    let written = persist(partial, folder, &name, extension, options.collision, input)?;
    Ok(written.map(|path| Written { size, kept, path }))
}

/// A video written by [`export_video`].
struct Written {
    size: u64,
    /// The original, copied as it is: re-encoded, it came out heavier.
    kept: bool,
    path: PathBuf,
}

/// Runs FFmpeg on `input` with `args`, writing `output`. `trim` reads only that part of
/// the input. `duration` (seconds) turns its progress into fractions; 0 reports none.
#[allow(clippy::too_many_arguments)]
fn run_ffmpeg(
    tools: &Tools,
    input: &Path,
    trim: Option<Trim>,
    args: &[String],
    threads: usize,
    output: &Path,
    duration: f64,
    cancel: &AtomicBool,
    on_fraction: &dyn Fn(f32),
) -> ConversionResult<()> {
    let mut ffmpeg = command(&tools.ffmpeg);
    ffmpeg.args([
        "-hide_banner",
        "-nostdin",
        "-y",
        "-loglevel",
        "error",
        "-nostats",
        "-progress",
        "pipe:1",
    ]);
    if let Some(trim) = trim {
        // Seeking before the input is fast, and exact once the frames are decoded again.
        // The length goes before the input too: after it, it only cuts the output, and a GIF's
        // palette waits for the end of its input, so FFmpeg would decode (and hold in memory)
        // the whole rest of the video before writing the first image.
        ffmpeg.args([
            "-ss",
            &format!("{:.3}", trim.start),
            "-t",
            &format!("{:.3}", trim.end - trim.start),
        ]);
    }
    ffmpeg.arg("-i").arg(input);
    ffmpeg.args(args);
    if threads > 0 {
        ffmpeg.args(["-threads", &threads.to_string()]);
    }
    let mut child = ffmpeg
        .arg(output)
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()?;

    // Read the errors on the side: a full pipe would block the encoder.
    let mut stderr = child.stderr.take().expect("stderr is piped");
    let errors = thread::spawn(move || {
        let mut text = String::new();
        let _ = stderr.read_to_string(&mut text);
        text
    });
    let stdout = BufReader::new(child.stdout.take().expect("stdout is piped"));
    let mut last = Instant::now();
    for line in stdout.lines().map_while(Result::ok) {
        if cancel.load(Ordering::Relaxed) {
            let _ = child.kill();
            break;
        }
        // Despite its name, `out_time_ms` is in microseconds too.
        let Some(value) = line
            .strip_prefix("out_time_us=")
            .or_else(|| line.strip_prefix("out_time_ms="))
        else {
            continue;
        };
        let (Ok(micros), true) = (value.trim().parse::<f64>(), duration > 0.0) else {
            continue;
        };
        if last.elapsed() >= Duration::from_millis(200) {
            last = Instant::now();
            on_fraction((micros / 1_000_000.0 / duration).clamp(0.0, 0.99) as f32);
        }
    }
    let status = child.wait()?;
    let errors = errors.join().unwrap_or_default();
    if cancel.load(Ordering::Relaxed) {
        return Err(CANCELLED.into());
    }
    if !status.success() {
        return Err(failure(&errors, status).into());
    }
    Ok(())
}

/// Why an encoding failed: FFmpeg's last word, or how it stopped when it said nothing
/// (a crash on Windows ends it without a line, with a code like 0xC0000005).
fn failure(stderr: &str, status: std::process::ExitStatus) -> String {
    if stderr.trim().is_empty() {
        match status.code() {
            Some(code) => format!("FFmpeg stopped without a word (exit code {code:#X})."),
            None => format!("FFmpeg stopped without a word ({status})."),
        }
    } else {
        read_error(stderr)
    }
}

const CANCELLED: &str = "Stopped.";

/// What became of one video: its size in bytes, `None` when skipped, or why it failed.
type VideoResult = Result<Option<u64>, String>;

/// Converts every video into one folder, and reports each of them as it advances.
///
/// Folders in `inputs` are opened one level. `cancel` stops the batch: the
/// video being encoded is dropped, the finished ones stay.
pub fn convert_videos(
    inputs: &[PathBuf],
    options: &VideoOptions,
    output: Option<PathBuf>,
    cancel: &AtomicBool,
    on_progress: &(dyn Fn(VideoProgress) + Sync),
) -> ConversionResult<VideoReport> {
    if !(1..=100).contains(&options.quality) {
        return Err("Quality must be between 1 and 100.".into());
    }
    let Some(first) = inputs.first() else {
        return Err("Provide at least one video.".into());
    };
    let tools = tools()?;

    let mut videos = Vec::new();
    let mut failures = Vec::new();
    for input in inputs {
        if !input.is_dir() {
            videos.push(input.clone());
            continue;
        }
        match list_videos(input) {
            Ok(files) if files.is_empty() => {
                failures.push((input.clone(), "No videos found.".into()))
            }
            Ok(files) => videos.extend(files),
            Err(error) => failures.push((input.clone(), error.to_string())),
        }
    }
    let output = output.unwrap_or_else(|| {
        let base = if first.is_dir() {
            first
        } else {
            output_parent(first)
        };
        base.join("converted")
    });
    if !videos.is_empty() {
        fs::create_dir_all(&output)?;
    }

    let total = videos.len();
    let (workers, threads) = workload(options.eco, total);
    let next = AtomicUsize::new(0);
    let done = AtomicUsize::new(0);
    let results: Mutex<Vec<(usize, VideoResult)>> = Mutex::new(Vec::with_capacity(total));

    thread::scope(|scope| {
        for _ in 0..workers {
            scope.spawn(|| {
                loop {
                    if cancel.load(Ordering::Relaxed) {
                        break;
                    }
                    let index = next.fetch_add(1, Ordering::Relaxed);
                    let Some(input) = videos.get(index) else {
                        break;
                    };
                    let report = |fraction: f32,
                                  result: Option<Result<u64, String>>,
                                  skipped: bool,
                                  kept: bool,
                                  output: Option<PathBuf>| {
                        on_progress(VideoProgress {
                            input: input.clone(),
                            done: done.load(Ordering::Relaxed),
                            total,
                            fraction,
                            result,
                            skipped,
                            kept,
                            output,
                        });
                    };
                    report(0.0, None, false, false, None);
                    let written = export_video(
                        tools,
                        input,
                        &output,
                        options,
                        index + 1,
                        total,
                        threads,
                        cancel,
                        &|fraction| report(fraction, None, false, false, None),
                    )
                    .map_err(|error| error.to_string());
                    if cancel.load(Ordering::Relaxed) && written.is_err() {
                        break;
                    }
                    let kept = matches!(written, Ok(Some(Written { kept: true, .. })));
                    let path = written
                        .as_ref()
                        .ok()
                        .and_then(|written| written.as_ref().map(|written| written.path.clone()));
                    let result = written.map(|written| written.map(|written| written.size));
                    done.fetch_add(1, Ordering::Relaxed);
                    report(
                        1.0,
                        Some(result.clone().map(Option::unwrap_or_default)),
                        matches!(result, Ok(None)),
                        kept,
                        path,
                    );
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
    let (mut converted, mut skipped, mut written) = (0, 0, 0);
    for (index, result) in results {
        match result {
            Ok(None) => skipped += 1,
            Ok(Some(size)) => {
                converted += 1;
                written += size;
            }
            Err(error) => failures.push((videos[index].clone(), error)),
        }
    }
    Ok(VideoReport {
        batch: BatchReport {
            output,
            converted,
            skipped,
            written,
            failures,
        },
        cancelled: cancel.load(Ordering::Relaxed),
    })
}

/// The videos directly inside a folder, sorted by name.
pub fn list_videos(folder: &Path) -> ConversionResult<Vec<PathBuf>> {
    let mut videos = Vec::new();
    for entry in fs::read_dir(folder)? {
        let entry = entry?;
        let path = entry.path();
        if is_video(&path) && entry.file_type()?.is_file() {
            videos.push(path);
        }
    }
    videos.sort();
    Ok(videos)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn info(width: u32, height: u32) -> VideoInfo {
        VideoInfo {
            path: PathBuf::new(),
            size: 0,
            duration: 10.0,
            width,
            height,
            fps: 30.0,
            has_audio: true,
            codec: "h264".into(),
            bitrate: 0,
            audio_bitrate: 0,
            audio_codec: "aac".into(),
        }
    }

    fn options(output: VideoOutput) -> VideoOptions {
        VideoOptions {
            output,
            ..VideoOptions::default()
        }
    }

    #[test]
    fn the_budget_follows_the_source() {
        let mut source = info(1280, 720);
        assert_eq!(
            source_budget(&source, 1280, 720, 30.0),
            0,
            "unknown bitrate: no budget"
        );
        source.bitrate = 1500;
        assert_eq!(source_budget(&source, 1280, 720, 30.0), 1500);
        // Half the pixels: fewer bits, but not half (small pictures cost more per pixel).
        let smaller = source_budget(&source, 640, 360, 30.0);
        assert!((500..900).contains(&smaller), "{smaller}");
        assert!(source_budget(&source, 1280, 720, 15.0) < 1500);
        // Google's ceiling: about 1485 kb/s for 720p at quality 70, twice as much 23 points higher.
        let ceiling = webm_ceiling(1280, 720, 30.0, 70.0);
        assert!((1300..1600).contains(&ceiling), "{ceiling}");
        assert!(webm_ceiling(1280, 720, 30.0, 93.0) > ceiling * 19 / 10);
    }

    #[test]
    fn the_original_is_copied_only_when_nothing_would_change() {
        let source = info(1280, 720);
        let copy = copy_args(Target::H264("mp4"), &options(VideoOutput::Mp4), &source).unwrap();
        assert!(copy.windows(2).any(|pair| pair == ["-c:v", "copy"]));
        assert!(copy.windows(2).any(|pair| pair == ["-c:a", "copy"]));

        let mut smaller = options(VideoOutput::Mp4);
        smaller.max_height = 480;
        assert!(
            copy_args(Target::H264("mp4"), &smaller, &source).is_none(),
            "the picture changes"
        );
        let mut louder = options(VideoOutput::Mp4);
        louder.normalize = true;
        assert!(
            copy_args(Target::H264("mp4"), &louder, &source).is_none(),
            "the sound changes"
        );
        let mut mute = options(VideoOutput::Mp4);
        mute.audio = AudioTrack::Remove;
        assert!(
            copy_args(Target::H264("mp4"), &mute, &source)
                .unwrap()
                .contains(&"-an".to_string())
        );

        let mut phone = info(1920, 1080);
        phone.codec = "hevc".into();
        assert!(
            copy_args(Target::H264("mp4"), &options(VideoOutput::Mp4), &phone).is_none(),
            "HEVC is not H.264"
        );
        assert!(
            copy_args(Target::Webm, &options(VideoOutput::Webm), &source).is_none(),
            "H.264 is not WebM"
        );
        let mut web = info(1280, 720);
        (web.codec, web.audio_codec) = ("vp9".into(), "opus".into());
        assert!(copy_args(Target::Webm, &options(VideoOutput::Webm), &web).is_some());
    }

    #[test]
    fn the_sound_is_never_made_heavier() {
        let mut source = info(1280, 720);
        assert_eq!(audio_rate(128, &source), 128, "unknown: the usual rate");
        source.audio_bitrate = 57;
        assert_eq!(audio_rate(128, &source), 57);
        source.audio_bitrate = 32;
        assert_eq!(
            audio_rate(128, &source),
            48,
            "not below what still sounds right"
        );
        source.audio_bitrate = 320;
        assert_eq!(audio_rate(128, &source), 128);
    }

    #[test]
    fn the_limit_bounds_the_shortest_side() {
        assert_eq!(output_size(&info(3840, 2160), 1080), (1920, 1080));
        // Filmed upright: 1080p still means 1080 across.
        assert_eq!(output_size(&info(2160, 3840), 1080), (1080, 1920));
        assert_eq!(output_size(&info(1280, 720), 1080), (1280, 720));
        assert_eq!(output_size(&info(1280, 720), 0), (1280, 720));
        // Odd results are rounded to even sizes.
        assert_eq!(output_size(&info(1000, 562), 480), (854, 480));
    }

    #[test]
    fn a_lighter_video_keeps_its_container() {
        let target = |name: &str| Target::of(VideoOutput::Lighter, Path::new(name)).extension();
        assert_eq!(target("a.MOV"), "mov");
        assert_eq!(target("a.mp4"), "mp4");
        assert_eq!(target("a.webm"), "webm");
        assert_eq!(target("a.avi"), "mp4");
        assert_eq!(
            Target::of(VideoOutput::Mp4, Path::new("a.mov")).extension(),
            "mp4"
        );
    }

    #[test]
    fn a_trim_keeps_a_part_or_nothing() {
        let trim = |start, end| Trim { start, end }.within(130.0);
        assert_eq!(
            trim(12.0, 20.0),
            Some(Trim {
                start: 12.0,
                end: 20.0
            })
        );
        // The whole video, or past its end: no trim.
        assert_eq!(trim(0.0, 130.0), None);
        assert_eq!(trim(0.0, 200.0), None);
        assert_eq!(
            trim(100.0, 200.0),
            Some(Trim {
                start: 100.0,
                end: 130.0
            })
        );
        // Nothing left.
        assert_eq!(trim(20.0, 20.0), None);
        assert_eq!(trim(30.0, 20.0), None);
    }

    #[test]
    fn frame_rates_are_fractions() {
        assert_eq!(parse_rate("30/1"), 30.0);
        assert!((parse_rate("30000/1001") - 29.97).abs() < 0.01);
        assert_eq!(parse_rate("0/0"), 0.0);
    }

    const PHONE: &str = "\
Input #0, mov,mp4,m4a,3gp,3g2,mj2, from 'IMG_4412.MOV':
  Metadata:
    major_brand     : qt  
    creation_time   : 2026-08-02T17:41:09.000000Z
  Duration: 00:01:24.50, start: 0.000000, bitrate: 35492 kb/s
  Stream #0:0[0x1](und): Video: hevc (Main 10) (hvc1 / 0x31637668), yuv420p10le(tv, bt2020nc/bt2020/arib-std-b67), 3840x2160, 35300 kb/s, 59.94 fps, 59.94 tbr, 600 tbn (default)
    Metadata:
      handler_name    : Core Media Video
    Side data:
      displaymatrix: rotation of -90.00 degrees
  Stream #0:1[0x2](und): Audio: aac (LC) (mp4a / 0x6134706D), 44100 Hz, stereo, fltp, 189 kb/s (default)
  Stream #0:2[0x3](und): Data: none (mebx / 0x7862656D), 0 kb/s (default)
At least one output file must be specified
";

    #[test]
    fn reads_a_phone_video_from_ffmpeg_itself() {
        let probe = parse_description(PHONE).unwrap();
        assert_eq!((probe.width, probe.height), (3840, 2160));
        assert_eq!(probe.rotation, -90.0);
        assert!((probe.duration - 84.5).abs() < 0.001);
        assert!((probe.fps - 59.94).abs() < 0.001);
        assert!(probe.has_audio);
        assert_eq!(probe.codec, "hevc");
        assert_eq!((probe.video_kbps, probe.audio_kbps), (35300, 189));
        assert_eq!(probe.audio_codec, "aac");
    }

    #[test]
    fn reads_other_shapes_of_description() {
        // No sound, no brackets after the size, a rate in thousands further on.
        let webm = "\
Input #0, matroska,webm, from 'silent.webm':
  Metadata:
    ENCODER         : Lavf60.16.100
  Duration: 00:00:01.00, start: 0.000000, bitrate: 318 kb/s
  Stream #0:0: Video: vp9 (Profile 0), yuv420p(tv, progressive), 320x240, SAR 1:1 DAR 4:3, 25 fps, 25 tbr, 1k tbn
    Metadata:
      DURATION        : 00:00:01.000000000
";
        let probe = parse_description(webm).unwrap();
        assert_eq!((probe.width, probe.height, probe.fps), (320, 240, 25.0));
        assert_eq!(probe.duration, 1.0);
        assert!(!probe.has_audio);
        assert_eq!(probe.codec, "vp9");

        // Older FFmpeg: the rotation is a tag, and the size is followed by its ratios.
        let old = "\
Input #0, mov,mp4,m4a,3gp,3g2,mj2, from 'old.mp4':
  Duration: 00:00:02.00, start: 0.000000, bitrate: 871 kb/s
    Stream #0:0(und): Video: h264 (High) (avc1 / 0x31637661), yuv420p, 640x360 [SAR 1:1 DAR 16:9], 787 kb/s, 30 fps, 30 tbr, 15360 tbn, 60 tbc (default)
    Metadata:
      rotate          : 90
";
        let probe = parse_description(old).unwrap();
        assert_eq!(
            (probe.width, probe.height, probe.rotation),
            (640, 360, 90.0)
        );
    }

    #[test]
    fn a_cover_image_is_not_a_video() {
        let song = "\
Input #0, mp3, from 'song.mp3':
  Duration: 00:00:02.04, start: 0.025056, bitrate: 95 kb/s
  Stream #0:0: Audio: mp3, 44100 Hz, mono, fltp, 64 kb/s
  Stream #0:1: Video: mjpeg (Baseline), yuvj420p(pc, bt470bg/unknown/unknown), 200x200 [SAR 1:1 DAR 1:1], 90k tbr, 90k tbn (attached pic)
";
        assert_eq!(parse_description(song), None);
        assert_eq!(
            parse_description("song.txt: Invalid data found when processing input"),
            None
        );
    }

    /// With both programs on the machine, they must agree on real files.
    #[test]
    fn a_trimmed_video_keeps_only_its_part() {
        let Ok(tools) = tools() else {
            eprintln!("FFmpeg not found: video test skipped.");
            return;
        };
        let folder = tempfile::tempdir().unwrap();
        let source = folder.path().join("clip.mp4");
        let made = command(&tools.ffmpeg)
            .args([
                "-hide_banner",
                "-loglevel",
                "error",
                "-y",
                "-f",
                "lavfi",
                "-i",
                "testsrc2=size=320x180:rate=30",
            ])
            .args([
                "-f",
                "lavfi",
                "-i",
                "sine=frequency=440",
                "-t",
                "6",
                "-pix_fmt",
                "yuv420p",
                "-c:a",
                "aac",
            ])
            .arg(&source)
            .status()
            .unwrap();
        assert!(made.success());
        let frames = video_frames(&source, 4, 48).unwrap();
        assert_eq!(frames.len(), 4);
        assert!(
            frames.iter().all(|frame| frame.starts_with(&[0xff, 0xd8])),
            "JPEG frames"
        );
        for output in [VideoOutput::Mp4, VideoOutput::Gif] {
            let out = folder.path().join(format!("{output:?}"));
            let mut options = options(output);
            options.trims.insert(
                source.clone(),
                Trim {
                    start: 1.5,
                    end: 3.5,
                },
            );
            let report = convert_videos(
                std::slice::from_ref(&source),
                &options,
                Some(out.clone()),
                &AtomicBool::new(false),
                &|_| {},
            )
            .unwrap();
            assert_eq!(report.batch.converted, 1, "{:?}", report.batch.failures);
            let written = fs::read_dir(&out).unwrap().next().unwrap().unwrap().path();
            let duration = video_info(&written).unwrap().duration;
            assert!((duration - 2.0).abs() < 0.2, "{output:?}: {duration}");
        }
    }

    /// A GIF goes in like a video: odd sizes, no sound, its own rhythm.
    #[test]
    fn a_video_filmed_upright_stays_upright() {
        let Ok(tools) = tools() else {
            eprintln!("FFmpeg not found: video test skipped.");
            return;
        };
        let folder = tempfile::tempdir().unwrap();
        let make = |args: &[&str], path: &Path| {
            let done = command(&tools.ffmpeg)
                .args(["-hide_banner", "-loglevel", "error", "-y"])
                .args(args)
                .arg(path)
                .status()
                .unwrap();
            assert!(done.success(), "sample {path:?}");
        };
        // Like a phone: frames stored lying down, with a rotation to show them upright.
        let lying = folder.path().join("lying.mp4");
        make(
            &[
                "-f",
                "lavfi",
                "-i",
                "testsrc2=size=640x360:rate=30",
                "-t",
                "1",
                "-pix_fmt",
                "yuv420p",
            ],
            &lying,
        );
        let source = folder.path().join("IMG_0001.mov");
        make(
            &[
                "-display_rotation",
                "90",
                "-i",
                lying.to_str().unwrap(),
                "-c",
                "copy",
            ],
            &source,
        );
        let info = video_info(&source).unwrap();
        assert_eq!((info.width, info.height), (360, 640));
        // The strip under the preview: frames shown upright too.
        for frame in video_frames(&source, 2, 64).unwrap() {
            let frame = image::load_from_memory(&frame).unwrap();
            assert_eq!(frame.height(), 64);
            assert!(frame.width() < frame.height(), "{}", frame.width());
        }

        let mut outputs = vec![VideoOutput::Mp4, VideoOutput::Lighter, VideoOutput::Gif];
        if tools.has("libvpx-vp9") {
            outputs.push(VideoOutput::Webm);
        }
        if tools.has("libwebp_anim") || tools.has("libwebp") {
            outputs.push(VideoOutput::AnimatedWebp);
        }
        for (index, output) in outputs.into_iter().enumerate() {
            for max_height in [0, 240] {
                let out = folder.path().join(format!("{index}-{max_height}"));
                let report = convert_videos(
                    std::slice::from_ref(&source),
                    &VideoOptions {
                        max_height,
                        ..options(output)
                    },
                    Some(out.clone()),
                    &AtomicBool::new(false),
                    &|_| {},
                )
                .unwrap();
                assert_eq!(
                    report.batch.converted, 1,
                    "{output:?} at {max_height}: {:?}",
                    report.batch.failures
                );
                let written = fs::read_dir(&out).unwrap().next().unwrap().unwrap().path();
                let (width, height) = if output == VideoOutput::AnimatedWebp {
                    // FFmpeg does not read animated WebP: the canvas size is in the VP8X chunk.
                    let bytes = fs::read(&written).unwrap();
                    let side = |at: usize| {
                        1 + u32::from_le_bytes([bytes[at], bytes[at + 1], bytes[at + 2], 0])
                    };
                    (side(24), side(27))
                } else {
                    let made = video_info(&written).unwrap();
                    (made.width, made.height)
                };
                assert!(
                    height > width,
                    "{output:?} at {max_height}: {width}x{height}"
                );
                if max_height > 0 {
                    assert_eq!(width, 240, "{output:?}: the shortest side is the width");
                }
            }
        }
    }

    #[test]
    fn a_gif_becomes_a_video_or_an_animated_webp() {
        let Ok(tools) = tools() else {
            eprintln!("FFmpeg not found: video test skipped.");
            return;
        };
        if !tools.has("libwebp_anim") && !tools.has("libwebp") {
            eprintln!("FFmpeg without libwebp: test skipped.");
            return;
        }
        let folder = tempfile::tempdir().unwrap();
        let source = folder.path().join("loop.gif");
        let made = command(&tools.ffmpeg)
            .args([
                "-hide_banner",
                "-loglevel",
                "error",
                "-y",
                "-f",
                "lavfi",
                "-i",
                "testsrc2=size=321x181:rate=10",
            ])
            .args(["-t", "2", "-vf", "scale=321:181"])
            .arg(&source)
            .status()
            .unwrap();
        assert!(made.success());
        assert!(is_video(&source));
        let info = video_info(&source).unwrap();
        assert_eq!((info.width, info.height, info.has_audio), (321, 181, false));

        let out = folder.path().join("webp");
        let report = convert_videos(
            std::slice::from_ref(&source),
            &options(VideoOutput::AnimatedWebp),
            Some(out.clone()),
            &AtomicBool::new(false),
            &|_| {},
        )
        .unwrap();
        assert_eq!(report.batch.converted, 1, "{:?}", report.batch.failures);
        let written = fs::read_dir(&out).unwrap().next().unwrap().unwrap().path();
        assert_eq!(written.extension().unwrap(), "webp");
        let bytes = fs::read(&written).unwrap();
        assert!(bytes.starts_with(b"RIFF") && &bytes[8..12] == b"WEBP");
        assert!(
            bytes.windows(4).any(|chunk| chunk == b"ANIM"),
            "an animated WebP"
        );
        assert!(bytes.len() < fs::metadata(&source).unwrap().len() as usize);

        let out = folder.path().join("mp4");
        let report = convert_videos(
            std::slice::from_ref(&source),
            &options(VideoOutput::Mp4),
            Some(out.clone()),
            &AtomicBool::new(false),
            &|_| {},
        )
        .unwrap();
        assert_eq!(report.batch.converted, 1, "{:?}", report.batch.failures);
        let written = fs::read_dir(&out).unwrap().next().unwrap().unwrap().path();
        let info = video_info(&written).unwrap();
        assert_eq!(
            (info.width, info.height),
            (320, 180),
            "even sizes for H.264"
        );
        assert!((info.duration - 2.0).abs() < 0.2, "{}", info.duration);
    }

    #[test]
    fn ffmpeg_and_ffprobe_agree() {
        let Ok(tools) = tools() else {
            eprintln!("FFmpeg not found: video test skipped.");
            return;
        };
        let Some(ffprobe) = &tools.ffprobe else {
            eprintln!("ffprobe not found: comparison skipped.");
            return;
        };
        let folder = tempfile::tempdir().unwrap();
        let make = |args: &[&str], name: &str| {
            let path = folder.path().join(name);
            let done = command(&tools.ffmpeg)
                .args(["-hide_banner", "-loglevel", "error", "-y"])
                .args(args)
                .arg(&path)
                .status()
                .unwrap();
            assert!(done.success(), "sample {name}");
            path
        };
        let pattern = ["-f", "lavfi", "-i", "testsrc2=size=640x360:rate=30"];
        let beep = ["-f", "lavfi", "-i", "sine=frequency=440"];
        let plain = make(
            &[&pattern[..], &beep[..], &["-t", "2", "-pix_fmt", "yuv420p"]].concat(),
            "plain.mov",
        );
        let silent = make(
            &[&pattern[..], &["-t", "1", "-pix_fmt", "yuv420p"]].concat(),
            "silent.mp4",
        );
        let upright = make(
            &[
                "-display_rotation",
                "90",
                "-i",
                plain.to_str().unwrap(),
                "-c",
                "copy",
            ],
            "upright.mp4",
        );
        for path in [&plain, &silent, &upright] {
            let (by_probe, by_ffmpeg) = (
                probe_with_ffprobe(ffprobe, path).unwrap(),
                probe_with_ffmpeg(&tools.ffmpeg, path).unwrap(),
            );
            assert_eq!(by_ffmpeg.codec, by_probe.codec, "{path:?}");
            assert_eq!(
                (by_ffmpeg.width, by_ffmpeg.height),
                (by_probe.width, by_probe.height),
                "{path:?}"
            );
            assert_eq!(by_ffmpeg.has_audio, by_probe.has_audio, "{path:?}");
            assert_eq!(
                by_ffmpeg.rotation.abs(),
                by_probe.rotation.abs(),
                "{path:?}"
            );
            assert!((by_ffmpeg.fps - by_probe.fps).abs() < 0.01, "{path:?}");
            assert!(
                (by_ffmpeg.duration - by_probe.duration).abs() < 0.05,
                "{path:?}"
            );
            assert_eq!(by_ffmpeg.audio_codec, by_probe.audio_codec, "{path:?}");
            let close = |a: u32, b: u32| a.abs_diff(b) <= b / 20 + 2;
            assert!(
                close(by_ffmpeg.video_kbps, by_probe.video_kbps),
                "{path:?} {by_ffmpeg:?} {by_probe:?}"
            );
            assert!(
                close(by_ffmpeg.audio_kbps, by_probe.audio_kbps),
                "{path:?} {by_ffmpeg:?} {by_probe:?}"
            );
        }
        assert_eq!(
            probe_with_ffmpeg(&tools.ffmpeg, &upright)
                .unwrap()
                .rotation
                .abs(),
            90.0
        );
        // Not a video at all: the reason comes from FFmpeg, not from the missing output.
        let text = folder.path().join("notes.mp4");
        fs::write(&text, "not a video").unwrap();
        let error = probe_with_ffmpeg(&tools.ffmpeg, &text)
            .unwrap_err()
            .to_string();
        assert!(!error.contains("output file"), "{error}");
    }

    const IPHONE_PHOTO: &str = "Input #0, mov,mp4,m4a,3gp,3g2,mj2, from 'IMG_2669.HEIC':
  Duration: N/A, start: 0.000000, bitrate: N/A
  Stream group #0:0[0x31]: Tile Grid: hevc (Main Still Picture) (hvc1 / 0x31637668), yuvj420p(pc, smpte170m/smpte432/bt709), 4032x3024 (default)
    Side data:
      EXIF metadata: (2637 bytes)
      Display Matrix: rotation of -90.00 degrees
  Stream #0:48[0x32]: Video: hevc (Main Still Picture) (hvc1 / 0x31637668), yuvj420p(pc, smpte170m/smpte432/bt709), 320x240, 1 fps, 1 tbr, 1 tbn
    Side data:
      Display Matrix: rotation of -90.00 degrees
  Stream #0:49[0x33]: Video: hevc (Rext) (hvc1 / 0x31637668), gray(pc), 2016x1512, 1 fps, 1 tbr, 1 tbn
";

    #[test]
    fn the_tile_grid_is_chosen_over_the_gain_map() {
        let layout = parse_still(IPHONE_PHOTO);
        assert_eq!(
            layout.grid,
            Some(TileGrid {
                index: 0,
                rotation: -90.0
            })
        );
    }

    #[test]
    fn without_a_grid_the_primary_image_is_chosen() {
        let text = "  Stream #0:0[0x1]: Video: hevc, yuvj420p(pc), 64x64, 1 fps (default)
  Stream #0:1[0x2]: Video: hevc, gray(pc), 128x128, 1 fps
";
        assert_eq!(
            parse_still(text),
            StillLayout {
                grid: None,
                stream: Some(0)
            }
        );
        let text = "  Stream #0:0[0x1]: Video: hevc, yuvj420p(pc), 64x64, 1 fps
  Stream #0:1[0x2]: Video: hevc, yuvj420p(pc), 128x128, 1 fps
";
        assert_eq!(parse_still(text).stream, Some(1));
    }

    #[test]
    fn the_tiles_are_put_together_cropped_and_turned() {
        let line = "stream_group|index=0|id=0x31|nb_streams=2|type=Tile Grid|component_entry/tile_grid:coded_width=1024|component_entry/tile_grid:coded_height=512|component_entry/tile_grid:horizontal_offset=0|component_entry/tile_grid:vertical_offset=0|component_entry/tile_grid:width=1000|component_entry/tile_grid:height=500|subcomponent_entry/tile_offset:stream_index=0|subcomponent_entry/tile_offset:tile_horizontal_offset=0|subcomponent_entry/tile_offset:tile_vertical_offset=0|subcomponent_entry/tile_offset:stream_index=1|subcomponent_entry/tile_offset:tile_horizontal_offset=512|subcomponent_entry/tile_offset:tile_vertical_offset=0|disposition:default=1|stream|index=0|width=512|height=512";
        assert_eq!(
            grid_filter(line, -90.0).as_deref(),
            Some(
                "[0:0][0:1]xstack=inputs=2:layout=0_0|512_0,crop=1000:500:0:0,transpose=clock[photo]"
            )
        );
    }
}
