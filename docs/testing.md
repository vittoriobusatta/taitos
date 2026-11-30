# Testing

Everything below runs on macOS, Windows and Linux. The tests need nothing
installed except Rust, and FFmpeg for the video and HEIC tests (they skip
themselves, and say so, when FFmpeg is missing).

## Run the tests

```bash
cargo test --features mcp      # every test, the MCP server's included
cargo test --test cli          # one file of tests/
cargo test fit_size            # the tests whose name contains "fit_size"
```

CI runs them with [cargo-nextest](https://nexte.st), which runs each test in
its own process and prints a clearer summary. To use it locally:

```bash
cargo install cargo-nextest --locked
cargo nextest run --features mcp
```

Before pushing, the same checks as CI:

```bash
cargo fmt --all --check
cargo clippy --all-targets --features mcp -- -D warnings
```

## What CI runs, and where

[`.github/workflows/ci.yml`](../.github/workflows/ci.yml) checks formatting,
Clippy and the tests, and runs Clippy on the desktop app.

| Event | Systems |
| --- | --- |
| Pull request | Linux |
| Push to master | Linux, macOS, Windows |
| "Run workflow" in the Actions tab, on any branch | Linux, macOS, Windows |

Linux catches nearly every bug and never waits for a runner, so pull requests
run there only. For a change that may behave differently on macOS or Windows
(file paths, FFmpeg, video encoders), start the workflow by hand on the
branch before merging: its results show on the pull request.

Changes to Markdown files, `docs/` or `LICENSE` alone run nothing.

CI builds the tests with the `ci` Cargo profile (in `Cargo.toml`): the same as
`dev`, except that Taitos itself is compiled unoptimized. That takes 15 s
instead of 1 min 45 s. The heavy work happens in the dependencies, which stay
optimized: only the PDF tests slow down, from 5 to 9 s, and nextest runs them
alongside the video tests (18 s), so the whole run takes about as long.

Only master saves the Rust build cache; pull requests restore it. If every
branch saved its own, they would fill the repository's 10 GB of cache and
push out master's.

## What is tested where

| File | What it covers |
| --- | --- |
| `src/**` (`#[cfg(test)]`) | Unit tests of private helpers: names, collisions, metadata, page ranges, video budgets and probes |
| `tests/images.rs` | Image conversion through the library: every format to every format, quality, resizing, per-file settings, refused inputs, and property tests |
| `tests/batch.rs` | Batch progress reports |
| `tests/pdf_tools.rs` | Merging, reordering, rotating, splitting, compressing and rendering PDFs |
| `tests/cli.rs` | The `project_x` command line, run as a real process |
| `tests/mcp.rs` | The MCP server, over an in-memory pipe and as the real `project-x-mcp` program (needs `--features mcp`) |
| `tests/video.rs` | Video conversion through FFmpeg |
| `tests/heic.rs` | HEIC photos read through FFmpeg 7 or later |

## Test helpers

These crates are dev-dependencies only: they are never built into the app.

- [assert_cmd](https://docs.rs/assert_cmd) and [predicates](https://docs.rs/predicates)
  run the command-line programs and check their exit code and output.
- [rstest](https://docs.rs/rstest) runs one test over a table of cases
  (`#[case]`) or every combination of values (`#[values]`).
- [proptest](https://docs.rs/proptest) feeds a test random inputs to check a
  rule that must hold for any input, such as "a resized image is never larger
  than the original". When it finds a failing input, it shrinks it to the
  smallest one and prints it.
- [insta](https://insta.rs) compares a value with a snapshot saved in
  `tests/snapshots/`.

## Snapshots

`tests/snapshots/mcp__tools.snap` records what AI agents see of the MCP tools:
names, descriptions, hints and argument schemas. When a change to `src/mcp.rs`
changes them, the `tool_list_matches_the_snapshot` test fails and shows the
difference. If the change is meant, accept the new snapshot and commit it:

```bash
cargo install cargo-insta --locked
cargo insta test --features mcp --review
```

Without cargo-insta, `INSTA_UPDATE=always cargo test --features mcp --test mcp`
overwrites the snapshot; review the diff with git before committing.

## FFmpeg in tests

The video and HEIC tests use the same FFmpeg as the app: the copy fetched by
`npm run ffmpeg` (macOS, Windows), or the system's (Linux). Set
`PROJECT_X_FFMPEG_DIR` to the folder of another `ffmpeg` to try it.

CI sets `TAITOS_REQUIRE_FFMPEG=1`: a missing FFmpeg then fails the tests
instead of skipping them, so a broken CI setup cannot pass unnoticed.

HEIC needs FFmpeg 7.0 or later. Linux systems that ship an older one (Ubuntu
24.04 has 6.1) skip the HEIC test, and the app cannot open HEIC photos there.

## Continuous integration

`.github/workflows/ci.yml` runs on every pull request and every push to
`master`:

- **Formatting**: `cargo fmt --all --check`.
- **Clippy and tests** on macOS, Windows and Linux: Clippy with warnings as
  errors, then every test with cargo-nextest (profile `ci` in
  `.config/nextest.toml`).
- **Desktop app (Linux)**: type-checks and builds the interface, then runs
  Clippy on the Tauri app.

The release workflow (`release.yml`, see [releasing.md](releasing.md)) is
separate and only builds installers.
