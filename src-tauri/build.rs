use std::{env, fs, path::PathBuf};

fn main() {
    remove_copied_ffmpeg();
    tauri_build::build()
}

/// `tauri_build` copies the resources next to the dev executable by writing over
/// the files already there. On macOS a program rewritten in place keeps the code
/// signature the kernel read the first time it ran, and is then killed on launch
/// (SIGKILL): the app passed over its FFmpeg. Removing the copy first makes a new
/// file every time.
fn remove_copied_ffmpeg() {
    // OUT_DIR is target/<profile>/build/<crate>-<hash>/out.
    let Some(target) = env::var_os("OUT_DIR")
        .and_then(|out| PathBuf::from(out).ancestors().nth(3).map(PathBuf::from))
    else {
        return;
    };
    for name in ["ffmpeg", "ffprobe", "ffmpeg.exe", "ffprobe.exe"] {
        // A copy still running (Windows) cannot be removed; it is then left as is.
        let _ = fs::remove_file(target.join("ffmpeg").join(name));
    }
}
