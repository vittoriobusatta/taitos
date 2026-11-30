# Serveur MCP local

`project-x-mcp` expose les outils image et PDF de Taitos aux agents IA (Claude Desktop,
Claude Code, Cursor…) via le [Model Context Protocol](https://modelcontextprotocol.io).
Il est construit sur le SDK Rust officiel ([`rmcp`](https://github.com/modelcontextprotocol/rust-sdk))
et parle MCP sur **stdio** : l'application de l'agent lance le binaire comme processus enfant.
Il n'ouvre aucun port réseau et n'envoie rien en ligne ; les fichiers restent sur la machine.
Pur Rust, sans Poppler ni Homebrew : il se compile tel quel sur macOS, Linux et Windows.

## Outils

| Outil | Rôle |
| --- | --- |
| `convert_images` | PNG / JPEG / WebP (et HEIC/HEIF avec la feature `heic`) vers WebP, PNG ou JPEG, un fichier ou un dossier entier |
| `create_pdf` | Un PDF à partir d'images et/ou de PDF, dans l'ordre donné (images → PDF, fusion) |
| `compress_pdf` | Réduit un PDF (`light`, `balanced`, `strong`), avec une taille cible optionnelle en Ko |
| `pdf_page_count` | Nombre de pages d'un PDF |
| `organize_pdf` | Garde, retire, réordonne et pivote des pages (`"3,1-2"`), dans un nouveau PDF |
| `split_pdf` | Un PDF par page, dans un nouveau dossier |
| `pdf_to_images` | Exporte les pages en PNG, JPEG ou WebP, dans un nouveau dossier |
| `preview_file` | Aperçu JPEG d'une image ou de la 1re page d'un PDF, que l'agent peut regarder |

Règles communes : chemins absolus uniquement ; par défaut, la sortie est écrite à côté de
l'entrée (`rapport-compressed.pdf`, `rapport-pages/`…) ; un fichier existant n'est jamais
remplacé sauf si l'agent passe `overwrite: true`, et un dossier de sortie doit être nouveau.

## Installation

```bash
cargo install --path . --features mcp --bin project-x-mcp
```

Le binaire est alors dans `~/.cargo/bin/project-x-mcp` (`%USERPROFILE%\.cargo\bin\project-x-mcp.exe`
sous Windows). Sans installer : `cargo build --release --features mcp --bin project-x-mcp`, puis
utiliser `target/release/project-x-mcp`.

### Limiter l'accès à certains dossiers

Par défaut le serveur peut lire et écrire partout où l'utilisateur le peut. Avec `--allow`
(répétable), il refuse tout chemin hors de ces dossiers, y compris via `..` ou un lien symbolique :

```bash
project-x-mcp --allow ~/Documents --allow ~/Downloads
```

Dans les configurations ci-dessous, ajoutez ces options dans `args`. Les applications ne passent
pas par un shell : écrivez des chemins absolus complets, sans `~`.

## Claude Desktop

Réglages → Développeur → Modifier la configuration, ou directement le fichier
`~/Library/Application Support/Claude/claude_desktop_config.json` (macOS) /
`%APPDATA%\Claude\claude_desktop_config.json` (Windows) :

```json
{
  "mcpServers": {
    "taitos": {
      "command": "/Users/vous/.cargo/bin/project-x-mcp",
      "args": ["--allow", "/Users/vous/Documents"]
    }
  }
}
```

Redémarrez Claude Desktop ; les outils apparaissent dans le menu des outils de la conversation.

## Claude Code

```bash
claude mcp add taitos -- /Users/vous/.cargo/bin/project-x-mcp --allow /Users/vous/Documents
```

Ajoutez `--scope user` pour l'avoir dans tous les projets, ou `--scope project` pour l'écrire
dans `.mcp.json` et le partager avec le dépôt. Vérifiez avec `claude mcp list` ou `/mcp`.

## Cursor

Dans `~/.cursor/mcp.json` (tous les projets) ou `.cursor/mcp.json` (ce projet) :

```json
{
  "mcpServers": {
    "taitos": {
      "command": "/Users/vous/.cargo/bin/project-x-mcp",
      "args": ["--allow", "/Users/vous/Documents"]
    }
  }
}
```

Puis activez le serveur dans Cursor Settings → MCP.

## Tester

```bash
cargo test --features mcp --test mcp
```

Les tests pilotent le serveur comme le ferait un client : messages JSON-RPC sur le transport
stdio (poignée de main, `tools/list`, `tools/call`). Pour l'essayer à la main :
`npx @modelcontextprotocol/inspector target/debug/project-x-mcp`.

Le serveur écrit ses diagnostics sur stderr uniquement : stdout est réservé aux messages MCP.
