//! `project-x-mcp`: the local MCP server, for AI agents. See `docs/mcp.md`.
//!
//! Usage: `project-x-mcp [--allow FOLDER]...`. With `--allow`, the server only reads and
//! writes inside those folders. MCP messages use stdout, so diagnostics go to stderr.

use std::{path::PathBuf, process::ExitCode};

use project_x::mcp::{Server, serve_stdio};

fn main() -> ExitCode {
    let mut folders = Vec::new();
    let mut args = std::env::args().skip(1);
    while let Some(arg) = args.next() {
        match arg.as_str() {
            "--allow" => match args.next() {
                Some(folder) => folders.push(PathBuf::from(folder)),
                None => return usage("--allow needs a folder."),
            },
            "-h" | "--help" => {
                eprintln!("Usage: project-x-mcp [--allow FOLDER]...");
                return ExitCode::SUCCESS;
            }
            "-V" | "--version" => {
                eprintln!("project-x-mcp {}", env!("CARGO_PKG_VERSION"));
                return ExitCode::SUCCESS;
            }
            other => return usage(&format!("Unknown argument: {other}")),
        }
    }
    let server = match Server::with_allowed_folders(&folders) {
        Ok(server) => server,
        Err(error) => return usage(&format!("Cannot use the folder {error}")),
    };
    let runtime = match tokio::runtime::Runtime::new() {
        Ok(runtime) => runtime,
        Err(error) => return usage(&error.to_string()),
    };
    match runtime.block_on(serve_stdio(server)) {
        Ok(()) => ExitCode::SUCCESS,
        Err(error) => {
            eprintln!("project-x-mcp: {error}");
            ExitCode::FAILURE
        }
    }
}

fn usage(message: &str) -> ExitCode {
    eprintln!("project-x-mcp: {message}\nUsage: project-x-mcp [--allow FOLDER]...");
    ExitCode::from(2)
}
