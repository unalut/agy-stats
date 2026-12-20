<div align="center">
  <img src="../assets/logo.svg" alt="AGY Stats logo" width="84" height="84" />
  <h1>AGY Stats</h1>
  <p>
    <strong>100% local, strictly read-only usage analytics dashboard for Google Antigravity.</strong><br />
    Track sessions, tokens, cache efficiency, model speed, project costs, and coding streaks — right inside your Antigravity sidebar.<br />
    <sub>Built with <strong>Google Antigravity</strong> with full respect for the Google Antigravity Terms of Service.</sub>
  </p>

  <p>
    If <strong>AGY Stats</strong> saves you time or gives you clearer visibility into your AI workflows, consider supporting its development and maintenance:
  </p>

  <p>
    <a href="https://github.com/sponsors/unalut" aria-label="Sponsor @unalut on GitHub Sponsors">
      <img src="https://img.shields.io/badge/Sponsor%20%40unalut-GitHub%20Sponsors-EA4AAA?style=for-the-badge&logo=githubsponsors&logoColor=white" alt="" />
    </a>
  </p>

  <p>
    <sub>You can also support the project by starring the repository, reporting bugs, or submitting PRs for updated model pricing catalogs! Thanks in advance :)</sub>
  </p>
</div>

---

## Screenshots

AGY Stats automatically adapts to your Antigravity **Dark** and **Light** themes and responsive layout (full sidebar view or narrow aux pane).

<table>
  <tr>
    <th align="center">Dark Theme</th>
    <th align="center">Light Theme</th>
  </tr>
  <tr>
    <td><img src="../assets/screenshot-dark.png" alt="AGY Stats Dark Theme Dashboard" width="100%" /></td>
    <td><img src="../assets/screenshot-light.png" alt="AGY Stats Light Theme Dashboard" width="100%" /></td>
  </tr>
</table>

<sub><em>Screenshots rendered using synthetic demo data.</em></sub>

---

## One-Click Install via Antigravity Agent

Don't want to run terminal commands yourself? Copy and paste the prompt below directly into **Google Antigravity**, and let your agent install, build, and verify **AGY Stats** for you:

```text
Install the AGY Stats plugin for Google Antigravity from https://github.com/unalut/agy-stats:

1. Verify that Node.js >= 22.5.0 is available on this machine (if not, tell me how to upgrade before continuing).
2. Clone https://github.com/unalut/agy-stats.git into my Antigravity plugins directory (~/.gemini/config/plugins/agy-stats on macOS/Linux, or %USERPROFILE%\.gemini\config\plugins\agy-stats on Windows). If that folder already exists as a git repo, pull the latest changes instead.
3. Run `npm install`, `npm run build`, and `npm test` inside the plugin directory to verify the build and isolated tests pass.
4. If the `agy` CLI is installed, run `agy plugin validate` on the plugin directory.
5. Do NOT hand-edit `~/.gemini/config/config.json`. Once installation succeeds, give me the link or steps to enable **AGY Stats** in Plugins / Customizations (and mention restarting Antigravity if the newly added plugin directory does not appear yet).
```

---

## Features

- **Native Antigravity Integration**: Runs as an MCP App plugin with both `global` (left sidebar) and `aux_pane` entrypoints, inheriting host theme and style variables automatically.
- **100% Local & Strictly Read-Only**: Reads Antigravity's local SQLite databases using Node.js's built-in `node:sqlite` (`{ readOnly: true }` + `PRAGMA query_only = ON`) with a fallback to local JSONL transcripts. Zero outbound network calls.
- **Permanent Local History Archive**: Automatically snapshots privacy-minimal numeric telemetry into `history-archive.json` inside the plugin's own data directory, so your totals remain accurate even if you delete old conversations or remove project folders from disk.
- **Activity & Streak Tracking**: Interactive daily and hourly bar charts (switchable between **Steps** and **Tokens**) with hover/keyboard tooltips, active-day counts, and DST-safe longest & current streak calculations.
- **Token Composition & Efficiency**: Visual breakdown of Input, Output + Reasoning, Cache Reads, and Cache Writes, paired with Cache Hit Rate, Cost per Session, Cost per 1M Tokens, Tokens/Steps per Session, and Reasoning Share.
- **Model Breakdown with Speed Telemetry**: Groups model variants cleanly by provider and effort level, sorted by Tokens or Estimated Cost. Expand any model row to inspect Input/Output/Reasoning/Cache counts, **Avg Streaming TPS**, and **Median TTFT**.
- **Project / Folder Analytics**: Breaks down usage per workspace folder (including deleted folders marked with a `deleted` badge and unassigned chats), shows top models per project, and lets you filter the entire dashboard with one click.
- **Multi-Machine Export & Import CLI**: Merge historical usage from another computer (e.g., laptop → desktop) safely with `--dry-run`, deterministic deduplication, and automatic timestamped backups.
- **Offline API-Equivalent Cost Estimation**: Estimates what your token usage would cost if billed directly via public provider APIs using an offline reference pricing catalog (`src/server/pricing-catalog.json`) compiled from publicly available online API rates — not actual Antigravity billing. Supports instant **USD (`$`) / EUR (`€`)** switching and **English (`EN`) / Turkish (`TR`)** UI localization.

---

## Privacy, Security & Terms of Service

**Built with Google Antigravity — strictly respecting its Terms of Service.**  
AGY Stats is designed from the ground up to stay within documented plugin boundaries and keep all of your data strictly on your machine:

| Aspect | Guarantee |
| :--- | :--- |
| **Terms of Service** | Uses **only** official, documented Antigravity MCP App plugin interfaces (`plugin.json`, `mcp_config.json`, stdio MCP server, `@modelcontextprotocol/ext-apps`). Never patches, hooks, injects into, or interferes with Antigravity binaries, authentication, quotas, or cloud endpoints. |
| **Network Activity** | **Zero outbound requests.** Never calls, proxies, scrapes, or automates any remote Antigravity or third-party API. All scanning, pricing, and rendering run 100% offline. |
| **Antigravity Files** | **Strictly read-only.** SQLite connections enforce `{ readOnly: true }` and `PRAGMA query_only = ON`. Never mutates Antigravity databases or `config.json`. |
| **Local Plugin Data** | Writes only inside its isolated plugin data directory (`scan-cache.json`, `history-archive.json`, `preferences.json`). |
| **Archive Contents** | Stores **only** timestamps, workspace paths, model identifiers, token counts, and timing numbers — **never** chat messages, user prompts, conversation titles, or source code. |

> *Note: AGY Stats is an independent community-built open-source plugin created with Google Antigravity and is not officially affiliated with or endorsed by Google.*

---

## Manual Installation

### Prerequisites

- **Google Antigravity**
- **Node.js `>= 22.5.0`** (uses built-in `node:sqlite` — no native addon compilation required)

### Install as an Antigravity Plugin

Clone the repository directly into your Antigravity plugins directory and build the single-file UI bundle:

```bash
git clone https://github.com/unalut/agy-stats.git ~/.gemini/config/plugins/agy-stats
cd ~/.gemini/config/plugins/agy-stats
npm install
npm run build
```

Then open **Plugins / Customizations** in Antigravity and enable **AGY Stats** (restart Antigravity if the newly added plugin directory is not yet listed). Once enabled, **Statistics** appears directly in your left sidebar and can also be opened via chat prompts such as:

- *"Open my Antigravity usage statistics"*
- *"Show my token consumption and cache hit rate over the last 7 days"*
- *"Summarize my most used models this month"*

### Standalone Local Preview

You can also inspect your local statistics directly in any browser using the localhost-only preview server (`127.0.0.1`):

```bash
npm run build
npm run preview
```

Open `http://127.0.0.1:4179/?preview=1` (append `&theme=dark` or `&theme=light` to preview a specific theme).

---

## Multi-Machine History Sync (CLI)

Use the read-only Export & Import CLI to combine Antigravity usage history across multiple machines into your permanent local archive without ever touching Antigravity's own databases.

### 1. Export from your source machine

Creates a compact, privacy-minimal JSON archive (containing zero chat text or titles):

```bash
npm run export-history -- ./agy-history-export.json
```

*(Optional: pass `--antigravity-dir=/path/to/.gemini/antigravity` to export from a backup directory.)*

### 2. Preview & import on your target machine

Always safe to preview first with `--dry-run`:

```bash
# Preview what will be added/updated without modifying anything
npm run import-history -- ./agy-history-export.json --dry-run

# Perform the merge (automatically creates a timestamped backup of history-archive.json)
npm run import-history -- ./agy-history-export.json
```

You can also import directly from a copied `.gemini/antigravity` (or `conversations/`) folder:

```bash
npm run import-history -- /path/to/copied/antigravity --dry-run
npm run import-history -- /path/to/copied/antigravity
```

A running AGY Stats MCP server automatically detects and reloads the updated `history-archive.json` on the next refresh.

---

## Architecture

```text
~/.gemini/antigravity/  (Strictly Read-Only)
├── conversation_summaries.db
├── conversations/<uuid>.db        ──► proto-wire.mjs + sqlite-reader.mjs
└── brain/<uuid>/.../transcript.jsonl ──► transcript-reader.mjs (fallback)
                                              │
                                              ▼
                                      scanner.mjs (incremental mtime+WAL cache
                                                   + permanent history-archive.json)
                                              │
                                              ▼
                                      aggregator.mjs + model-catalog.mjs
                                      (offline pricing-catalog.json)
                                              │
                                              ▼
                                      mcp-server.mjs (Stdio MCP Server)
                                              │
                                              ▼
                                      dist/app.html (Single-file Vite bundle)
```

### Exposed MCP Interface

| Type | Name / URI | Visibility | Description |
| :--- | :--- | :--- | :--- |
| Resource | `ui://agy-stats/app.html` | Host UI | Single-file HTML/CSS/JS dashboard (`text/html;profile=mcp-app`) |
| Tool | `open_statistics` | Model + UI (`global`, `aux_pane`) | Opens the dashboard and returns a concise text summary + structured payload |
| Tool | `get_statistics` | App-only | Fetches filtered stats (`range`, `startDate`, `endDate`, `project`, `forceRefresh`) |
| Tool | `save_preferences` | App-only | Persists currency (`USD`/`EUR`) and language (`en`/`tr`) locally |

---

## Offline API Cost Estimates & Updating Pricing

> **Note on Cost Figures:** All dollar/euro amounts shown in AGY Stats are **approximations based on publicly available online API pricing**. They represent what the same token volume would roughly cost **if used and billed directly through provider APIs** — they do **not** reflect your actual Antigravity plan, subscription, credits, or billing charges.

Reference model rates and mappings live in [`src/server/pricing-catalog.json`](../src/server/pricing-catalog.json). You can add new models or update estimated rates directly in that JSON file without modifying any runtime code.

---

## Development

```bash
# Type-check UI TypeScript
npm run typecheck

# Build single-file UI bundle -> dist/app.html
npm run build

# Run unit & MCP stdio integration tests (fully isolated, never reads real user data)
npm test

# Launch local preview server on http://127.0.0.1:4179
npm run preview
```

---

## Support & Sponsorship

If **AGY Stats** saves you time or gives you clearer visibility into your AI workflows, consider supporting its development and maintenance:

<p>
  <a href="https://github.com/sponsors/unalut" aria-label="Sponsor @unalut on GitHub Sponsors">
    <img src="https://img.shields.io/badge/Sponsor%20%40unalut-GitHub%20Sponsors-EA4AAA?style=for-the-badge&logo=githubsponsors&logoColor=white" alt="" />
  </a>
</p>

You can also support the project by starring the repository, reporting bugs, or submitting PRs for updated model pricing catalogs! Thanks in advance :)

---

## License

GNU General Public License v3.0 (GPLv3) © 2026 [Utku Ünal / SUMA Berlin](https://www.sumaberlin.de). See [LICENSE](../LICENSE) for details.

*Provided as-is without warranty of any kind. For commercial / dual licensing inquiries, contact [SUMA Berlin](https://www.sumaberlin.de).*
