<!-- Displayed inside Antigravity's Plugin Details UI. See .github/README.md for the full GitHub repository README. -->

## Features

- **Native Antigravity Integration**: Runs as an MCP App plugin with both `global` (left sidebar) and `aux_pane` entrypoints, inheriting host theme and style variables automatically.
- **100% Local & Strictly Read-Only**: Reads Antigravity's local SQLite databases using Node.js's built-in `node:sqlite` (`{ readOnly: true }` + `PRAGMA query_only = ON`) with a fallback to local JSONL transcripts. Zero outbound network calls.
- **Permanent Local History Archive**: Automatically snapshots privacy-minimal numeric telemetry into `history-archive.json` inside the plugin's own data directory, so your totals remain accurate even if you delete old conversations or remove project folders from disk.
- **Activity & Streak Tracking**: Interactive daily and hourly bar charts (switchable between **Steps** and **Tokens**) with hover/keyboard tooltips, active-day counts, and DST-safe longest & current streak calculations.
- **Token Composition & Efficiency**: Visual breakdown of Input, Output + Reasoning, Cache Reads, and Cache Writes, paired with Cache Hit Rate, Cost per Session, Cost per 1M Tokens, Tokens/Steps per Session, and Reasoning Share.
- **Model Breakdown with Speed Telemetry**: Groups model variants cleanly by provider and effort level, sorted by Tokens or Estimated Cost. Expand any model row to inspect Input/Output/Reasoning/Cache counts, **Avg Streaming TPS**, and **Median TTFT**.
- **Project / Folder Analytics**: Breaks down usage per workspace folder (including deleted folders marked with a `deleted` badge and unassigned chats), shows top models per project, and lets you filter the entire dashboard with one click.
- **Multi-Machine Export & Import CLI**: Merge historical usage from another computer safely with `--dry-run`, deterministic deduplication, and automatic timestamped backups.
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

## Offline API Cost Estimates & Updating Pricing

> **Note on Cost Figures:** All dollar/euro amounts shown in AGY Stats are **approximations based on publicly available online API pricing**. They represent what the same token volume would roughly cost **if used and billed directly through provider APIs** — they do **not** reflect your actual Antigravity plan, subscription, credits, or billing charges.

Reference model rates and mappings live in [`src/server/pricing-catalog.json`](src/server/pricing-catalog.json). You can add new models or update estimated rates directly in that JSON file without modifying any runtime code.

---

## License

GNU General Public License v3.0 (GPLv3) © 2026 [Utku Ünal / SUMA Berlin](https://www.sumaberlin.de). See [LICENSE](LICENSE) for details.

*Provided as-is without warranty of any kind. For commercial / dual licensing inquiries, contact [SUMA Berlin](https://www.sumaberlin.de).*
