# Local MCP server

`project-x-mcp` gives AI agents (Claude Desktop, Claude Code, Cursor…) the Taitos image and
PDF tools through the [Model Context Protocol](https://modelcontextprotocol.io).
It is built on the official Rust SDK ([`rmcp`](https://github.com/modelcontextprotocol/rust-sdk))
and speaks MCP over **stdio**: the agent's application starts the binary as a child process.
It opens no network port and sends nothing online; files stay on the machine.
Pure Rust, without Poppler or Homebrew: it builds as is on macOS, Linux and Windows.

## Tools

| Tool | What it does |
| --- | --- |
| `convert_images` | PNG / JPEG / WebP (and HEIC/HEIF with the `heic` feature) to WebP, PNG or JPEG, one file or a whole folder |
| `create_pdf` | One PDF from images and/or PDFs, in the given order (images → PDF, merge) |
| `compress_pdf` | Shrinks a PDF (`light`, `balanced`, `strong`), with an optional target size in KB |
| `pdf_page_count` | Number of pages in a PDF |
| `organize_pdf` | Keeps, removes, reorders and rotates pages (`"3,1-2"`), into a new PDF |
| `split_pdf` | One PDF per page, in a new folder |
| `pdf_to_images` | Exports the pages as PNG, JPEG or WebP, in a new folder |
| `preview_file` | JPEG preview of an image or of the first page of a PDF, that the agent can look at |

Common rules: absolute paths only; by default the output is written next to the input
(`report-compressed.pdf`, `report-pages/`…); an existing file is never replaced unless the
agent passes `overwrite: true`, and an output folder must be new.

## Install

```bash
cargo install --path . --features mcp --bin project-x-mcp
```

The binary is then in `~/.cargo/bin/project-x-mcp` (`%USERPROFILE%\.cargo\bin\project-x-mcp.exe`
on Windows). Without installing: `cargo build --release --features mcp --bin project-x-mcp`, then
use `target/release/project-x-mcp`.

### Restrict access to some folders

By default the server can read and write anywhere the user can. With `--allow`
(repeatable), it refuses any path outside these folders, including through `..` or a symbolic link:

```bash
project-x-mcp --allow ~/Documents --allow ~/Downloads
```

In the configurations below, add these options to `args`. The applications do not go
through a shell: write full absolute paths, without `~`.

## Claude Desktop

Settings → Developer → Edit Config, or directly the file
`~/Library/Application Support/Claude/claude_desktop_config.json` (macOS) /
`%APPDATA%\Claude\claude_desktop_config.json` (Windows):

```json
{
  "mcpServers": {
    "taitos": {
      "command": "/Users/you/.cargo/bin/project-x-mcp",
      "args": ["--allow", "/Users/you/Documents"]
    }
  }
}
```

Restart Claude Desktop; the tools appear in the conversation's tools menu.

## Claude Code

```bash
claude mcp add taitos -- /Users/you/.cargo/bin/project-x-mcp --allow /Users/you/Documents
```

Add `--scope user` to have it in every project, or `--scope project` to write it
to `.mcp.json` and share it with the repository. Check with `claude mcp list` or `/mcp`.

## Cursor

In `~/.cursor/mcp.json` (every project) or `.cursor/mcp.json` (this project):

```json
{
  "mcpServers": {
    "taitos": {
      "command": "/Users/you/.cargo/bin/project-x-mcp",
      "args": ["--allow", "/Users/you/Documents"]
    }
  }
}
```

Then enable the server in Cursor Settings → MCP.

## Test

```bash
cargo test --features mcp --test mcp
```

The tests drive the server the way a client would: JSON-RPC messages over the stdio
transport (handshake, `tools/list`, `tools/call`). To try it by hand:
`npx @modelcontextprotocol/inspector target/debug/project-x-mcp`.

The server writes its diagnostics to stderr only: stdout is reserved for MCP messages.
