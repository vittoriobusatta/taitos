//! Drives the MCP server the way an agent's app does: newline-delimited JSON-RPC messages
//! (MCP stdio transport), here over an in-memory pipe instead of a child process's stdio.

use std::{fs, path::Path};

use image::{Rgb, RgbImage};
use pdf_writer::{Content, Finish, Pdf, Rect, Ref};
use project_x::mcp::Server;
use rmcp::ServiceExt;
use serde_json::{Value, json};
use tokio::io::{
    AsyncBufReadExt, AsyncWriteExt, BufReader, DuplexStream, Lines, ReadHalf, WriteHalf,
};

struct Client {
    writer: WriteHalf<DuplexStream>,
    lines: Lines<BufReader<ReadHalf<DuplexStream>>>,
    next_id: u64,
}

impl Client {
    /// Starts a server and completes the MCP handshake.
    async fn start(server: Server) -> Self {
        let (client_end, server_end) = tokio::io::duplex(1 << 22);
        tokio::spawn(async move {
            let (read, write) = tokio::io::split(server_end);
            if let Ok(service) = server.serve((read, write)).await {
                let _ = service.waiting().await;
            }
        });
        let (read, writer) = tokio::io::split(client_end);
        let mut client = Self {
            writer,
            lines: BufReader::new(read).lines(),
            next_id: 1,
        };
        let init = client
            .request(
                "initialize",
                json!({
                    "protocolVersion": "2025-11-25",
                    "capabilities": {},
                    "clientInfo": { "name": "test", "version": "0" }
                }),
            )
            .await;
        assert_eq!(init["result"]["serverInfo"]["name"], "taitos");
        assert!(init["result"]["capabilities"]["tools"].is_object());
        assert!(
            init["result"]["instructions"]
                .as_str()
                .unwrap()
                .contains("nothing is uploaded")
        );
        client
            .send(json!({ "jsonrpc": "2.0", "method": "notifications/initialized" }))
            .await;
        client
    }

    async fn send(&mut self, message: Value) {
        let mut line = serde_json::to_vec(&message).unwrap();
        line.push(b'\n');
        self.writer.write_all(&line).await.unwrap();
        self.writer.flush().await.unwrap();
    }

    async fn request(&mut self, method: &str, params: Value) -> Value {
        let id = self.next_id;
        self.next_id += 1;
        self.send(json!({ "jsonrpc": "2.0", "id": id, "method": method, "params": params }))
            .await;
        loop {
            let line = self
                .lines
                .next_line()
                .await
                .unwrap()
                .expect("server closed");
            let message: Value = serde_json::from_str(&line).unwrap();
            if message["id"] == id {
                return message;
            }
        }
    }

    /// Calls a tool and returns its result (`isError` is false or missing on success).
    async fn call(&mut self, tool: &str, arguments: Value) -> Value {
        let response = self
            .request(
                "tools/call",
                json!({ "name": tool, "arguments": arguments }),
            )
            .await;
        assert!(response["error"].is_null(), "{tool}: {response}");
        response["result"].clone()
    }

    async fn ok(&mut self, tool: &str, arguments: Value) -> Value {
        let result = self.call(tool, arguments).await;
        assert_ne!(result["isError"], true, "{tool} failed: {result}");
        result["structuredContent"].clone()
    }

    async fn fails(&mut self, tool: &str, arguments: Value) -> String {
        let result = self.call(tool, arguments).await;
        assert_eq!(result["isError"], true, "{tool} should fail: {result}");
        result["content"][0]["text"].as_str().unwrap().to_owned()
    }
}

fn path(path: &Path) -> String {
    path.to_string_lossy().into_owned()
}

fn write_image(path: &Path, width: u32, height: u32) {
    RgbImage::from_fn(width, height, |x, y| {
        Rgb([(x * 7) as u8, (y * 5) as u8, 128])
    })
    .save(path)
    .unwrap();
}

fn write_pdf(output: &Path, pages: usize) {
    let mut pdf = Pdf::new();
    let (catalog, tree) = (Ref::new(1), Ref::new(2));
    let page_ids: Vec<_> = (0..pages).map(|i| Ref::new(3 + 2 * i as i32)).collect();
    pdf.catalog(catalog).pages(tree);
    pdf.pages(tree)
        .kids(page_ids.iter().copied())
        .count(pages as i32);
    for (index, id) in page_ids.into_iter().enumerate() {
        let content_id = Ref::new(4 + 2 * index as i32);
        let mut page = pdf.page(id);
        page.parent(tree)
            .media_box(Rect::new(0.0, 0.0, 200.0, 300.0))
            .contents(content_id);
        page.finish();
        let mut content = Content::new();
        content.rect((index * 20) as f32, 10.0, 20.0, 20.0);
        content.fill_nonzero();
        pdf.stream(content_id, &content.finish());
    }
    fs::write(output, pdf.finish()).unwrap();
}

#[tokio::test]
async fn lists_every_tool_with_schemas_and_hints() {
    let mut client = Client::start(Server::new()).await;
    let tools = client.request("tools/list", json!({})).await;
    let tools = tools["result"]["tools"].as_array().unwrap();
    let mut names: Vec<_> = tools
        .iter()
        .map(|tool| tool["name"].as_str().unwrap())
        .collect();
    names.sort();
    assert_eq!(
        names,
        [
            "compress_pdf",
            "convert_images",
            "create_pdf",
            "organize_pdf",
            "pdf_page_count",
            "pdf_to_images",
            "preview_file",
            "split_pdf",
        ]
    );
    for tool in tools {
        assert_eq!(tool["inputSchema"]["type"], "object", "{tool}");
        assert_eq!(tool["annotations"]["openWorldHint"], false, "{tool}");
        assert!(!tool["description"].as_str().unwrap().is_empty());
    }
    let count = tools
        .iter()
        .find(|tool| tool["name"] == "pdf_page_count")
        .unwrap();
    assert_eq!(count["annotations"]["readOnlyHint"], true);
    assert!(count["outputSchema"].is_object());
}

#[tokio::test]
async fn converts_images_and_never_replaces_files_unasked() {
    let work = tempfile::tempdir().unwrap();
    let dir = work.path().canonicalize().unwrap();
    let photo = dir.join("photo.png");
    write_image(&photo, 64, 48);
    let mut client = Client::start(Server::new()).await;

    let result = client
        .ok(
            "convert_images",
            json!({ "inputs": [path(&photo)], "format": "jpg", "quality": 80 }),
        )
        .await;
    let jpg = dir.join("photo.jpg");
    assert_eq!(result["output"], path(&jpg));
    assert_eq!(result["converted"], 1);
    assert_eq!(image::open(&jpg).unwrap().width(), 64);

    let error = client
        .fails(
            "convert_images",
            json!({ "inputs": [path(&photo)], "format": "jpg" }),
        )
        .await;
    assert!(error.contains("already exists"), "{error}");
    client
        .ok(
            "convert_images",
            json!({ "inputs": [path(&photo)], "format": "jpg", "overwrite": true }),
        )
        .await;

    // A folder is a batch, written to a new "converted" folder.
    let second = dir.join("second.png");
    write_image(&second, 10, 10);
    let batch = client
        .ok(
            "convert_images",
            json!({ "inputs": [path(&dir)], "format": "webp" }),
        )
        .await;
    assert_eq!(batch["output"], path(&dir.join("converted")));
    // photo.png and photo.jpg both map to photo.webp: the second is reported, not replaced.
    assert_eq!(batch["converted"], 2, "{batch}");
    assert_eq!(batch["failures"].as_array().unwrap().len(), 1, "{batch}");
    assert!(dir.join("converted/second.webp").exists());

    let error = client
        .fails(
            "convert_images",
            json!({ "inputs": ["relative.png"], "format": "png" }),
        )
        .await;
    assert!(error.contains("absolute path"), "{error}");
}

#[tokio::test]
async fn builds_merges_compresses_and_reorganizes_pdfs() {
    let work = tempfile::tempdir().unwrap();
    let dir = work.path().canonicalize().unwrap();
    let scan = dir.join("scan.png");
    write_image(&scan, 300, 200);
    let report = dir.join("report.pdf");
    write_pdf(&report, 3);
    let mut client = Client::start(Server::new()).await;

    let pages = client
        .ok("pdf_page_count", json!({ "input": path(&report) }))
        .await;
    assert_eq!(pages["pages"], 3);

    let merged = dir.join("all.pdf");
    let result = client
        .ok(
            "create_pdf",
            json!({ "inputs": [path(&report), path(&scan)], "output": path(&merged) }),
        )
        .await;
    assert_eq!(result["output"], path(&merged));
    assert!(result["size"].as_u64().unwrap() > 0);
    let count = client
        .ok("pdf_page_count", json!({ "input": path(&merged) }))
        .await;
    assert_eq!(count["pages"], 4);

    let compressed = client
        .ok(
            "compress_pdf",
            json!({ "input": path(&merged), "level": "strong" }),
        )
        .await;
    assert_eq!(compressed["output"], path(&dir.join("all-compressed.pdf")));
    assert!(compressed["after"].as_u64().unwrap() > 0);

    let organized = client
        .ok(
            "organize_pdf",
            json!({ "input": path(&merged), "pages": "4,1", "rotation": 90 }),
        )
        .await;
    assert_eq!(organized["output"], path(&dir.join("all-organized.pdf")));
    assert_eq!(organized["pages"], 2);

    let removed = client
        .ok(
            "organize_pdf",
            json!({
                "input": path(&merged),
                "output": path(&dir.join("short.pdf")),
                "pages": "2-3",
                "mode": "remove"
            }),
        )
        .await;
    assert_eq!(removed["pages"], 2);

    let error = client
        .fails(
            "organize_pdf",
            json!({ "input": path(&merged), "pages": "9" }),
        )
        .await;
    assert!(!error.is_empty());
}

#[tokio::test]
async fn splits_exports_and_previews_pages() {
    let work = tempfile::tempdir().unwrap();
    let dir = work.path().canonicalize().unwrap();
    let report = dir.join("report.pdf");
    write_pdf(&report, 3);
    let mut client = Client::start(Server::new()).await;

    let split = client
        .ok(
            "split_pdf",
            json!({ "input": path(&report), "pages": "1,3" }),
        )
        .await;
    assert_eq!(split["output_folder"], path(&dir.join("report-split")));
    assert_eq!(split["files"].as_array().unwrap().len(), 2);
    let error = client
        .fails("split_pdf", json!({ "input": path(&report) }))
        .await;
    assert!(error.contains("already exists"), "{error}");

    let images = client
        .ok(
            "pdf_to_images",
            json!({ "input": path(&report), "format": "png" }),
        )
        .await;
    assert_eq!(images["output_folder"], path(&dir.join("report-pages")));
    let files = images["files"].as_array().unwrap();
    assert_eq!(files.len(), 3);
    assert!(image::open(files[0].as_str().unwrap()).is_ok());

    let preview = client
        .call(
            "preview_file",
            json!({ "input": path(&report), "max_side": 64 }),
        )
        .await;
    assert_ne!(preview["isError"], true, "{preview}");
    let block = &preview["content"][0];
    assert_eq!(block["type"], "image");
    assert_eq!(block["mimeType"], "image/jpeg");
    use base64::Engine;
    let jpeg = base64::engine::general_purpose::STANDARD
        .decode(block["data"].as_str().unwrap())
        .unwrap();
    let thumb = image::load_from_memory(&jpeg).unwrap();
    assert!(thumb.width().max(thumb.height()) <= 64);
}

#[tokio::test]
async fn allowed_folders_confine_reads_and_writes() {
    let allowed = tempfile::tempdir().unwrap();
    let outside = tempfile::tempdir().unwrap();
    let inside_pdf = allowed.path().join("in.pdf");
    let outside_pdf = outside.path().join("out.pdf");
    write_pdf(&inside_pdf, 2);
    write_pdf(&outside_pdf, 2);
    let server = Server::with_allowed_folders(&[allowed.path().to_path_buf()]).unwrap();
    let mut client = Client::start(server).await;

    let count = client
        .ok("pdf_page_count", json!({ "input": path(&inside_pdf) }))
        .await;
    assert_eq!(count["pages"], 2);
    let error = client
        .fails("pdf_page_count", json!({ "input": path(&outside_pdf) }))
        .await;
    assert!(error.contains("outside"), "{error}");
    let escape = format!("{}/../{}", path(allowed.path()), "escape.pdf");
    let error = client
        .fails(
            "compress_pdf",
            json!({ "input": path(&inside_pdf), "output": escape }),
        )
        .await;
    assert!(error.contains("outside"), "{error}");
    let error = client
        .fails(
            "compress_pdf",
            json!({ "input": path(&inside_pdf), "output": path(&outside.path().join("x.pdf")) }),
        )
        .await;
    assert!(error.contains("outside"), "{error}");
}

#[tokio::test]
async fn rejects_bad_arguments_as_protocol_errors() {
    let mut client = Client::start(Server::new()).await;
    let response = client
        .request(
            "tools/call",
            json!({ "name": "convert_images", "arguments": { "inputs": [], "format": "gif" } }),
        )
        .await;
    // Either a JSON-RPC error or a tool error, never a success.
    assert!(
        !response["error"].is_null() || response["result"]["isError"] == true,
        "{response}"
    );
    let response = client
        .request(
            "tools/call",
            json!({ "name": "no_such_tool", "arguments": {} }),
        )
        .await;
    assert!(!response["error"].is_null(), "{response}");
}

/// What agents see of each tool: name, description, hints and argument schemas.
/// A change here changes how agents call Taitos: review the snapshot diff
/// (`cargo insta review`) and accept it only when the change is meant.
#[tokio::test]
async fn tool_list_matches_the_snapshot() {
    let mut client = Client::start(Server::new()).await;
    let response = client.request("tools/list", json!({})).await;
    let mut tools = response["result"]["tools"].as_array().unwrap().clone();
    tools.sort_by(|a, b| a["name"].as_str().cmp(&b["name"].as_str()));
    insta::assert_json_snapshot!("tools", tools);
}

/// The `project-x-mcp` program itself, over its real stdin and stdout, as an
/// agent's app starts it.
mod binary {
    use std::{
        io::{BufRead, BufReader, Write},
        process::{Command, Stdio},
    };

    use serde_json::{Value, json};

    fn bin() -> &'static std::path::Path {
        assert_cmd::cargo::cargo_bin!("project-x-mcp")
    }

    #[test]
    fn answers_help_version_and_bad_arguments() {
        assert_cmd::Command::new(bin())
            .arg("--help")
            .assert()
            .success()
            .stderr(predicates::str::contains("Usage: project-x-mcp"));
        assert_cmd::Command::new(bin())
            .arg("--version")
            .assert()
            .success()
            .stderr(predicates::str::contains(env!("CARGO_PKG_VERSION")));
        assert_cmd::Command::new(bin())
            .arg("--nope")
            .assert()
            .code(2)
            .stderr(predicates::str::contains("Unknown argument: --nope"));
        assert_cmd::Command::new(bin())
            .arg("--allow")
            .assert()
            .code(2)
            .stderr(predicates::str::contains("--allow needs a folder"));
    }

    #[test]
    fn serves_tools_over_stdio_and_exits_when_stdin_closes() {
        let work = tempfile::tempdir().unwrap();
        let mut child = Command::new(bin())
            .arg("--allow")
            .arg(work.path())
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::inherit())
            .spawn()
            .unwrap();
        let mut stdin = child.stdin.take().unwrap();
        let mut lines = BufReader::new(child.stdout.take().unwrap()).lines();
        let mut send = |message: Value| {
            writeln!(stdin, "{message}").unwrap();
            stdin.flush().unwrap();
        };

        send(json!({
            "jsonrpc": "2.0", "id": 1, "method": "initialize",
            "params": {
                "protocolVersion": "2025-11-25",
                "capabilities": {},
                "clientInfo": { "name": "test", "version": "0" }
            }
        }));
        let init: Value = serde_json::from_str(&lines.next().unwrap().unwrap()).unwrap();
        assert_eq!(init["id"], 1);
        assert_eq!(init["result"]["serverInfo"]["name"], "taitos");

        send(json!({ "jsonrpc": "2.0", "method": "notifications/initialized" }));
        send(json!({ "jsonrpc": "2.0", "id": 2, "method": "tools/list" }));
        let list: Value = serde_json::from_str(&lines.next().unwrap().unwrap()).unwrap();
        assert_eq!(list["id"], 2);
        assert_eq!(list["result"]["tools"].as_array().unwrap().len(), 8);

        // Closing stdin is how an agent's app stops the server.
        drop(stdin);
        assert!(child.wait().unwrap().success());
    }
}
