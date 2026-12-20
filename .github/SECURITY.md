# Security Policy

## Supported Versions

Only the latest release of **AGY Stats** is actively supported with security updates.

| Version | Supported |
| :--- | :--- |
| `1.x` (latest) | ✅ |

## Security Model

AGY Stats is designed as a 100% local, strictly read-only Antigravity MCP App plugin:

- **Zero outbound network requests**
- **Strictly read-only SQLite access** (`{ readOnly: true }` and `PRAGMA query_only = ON`)
- **Isolated local writes** restricted to AGY Stats' own plugin data directory
- **No chat content, prompts, titles, or credentials** are ever stored in the local archive

## Reporting a Vulnerability

If you discover a security vulnerability, please **do not** open a public GitHub issue.

Instead, please report it privately using **GitHub Private Vulnerability Reporting** under the **Security** tab of this repository (`Security → Advisories → Report a vulnerability`), or reach out via [sumaberlin.de](https://www.sumaberlin.de).

Please include:

- A clear description of the issue and potential impact
- Steps to reproduce or a minimal proof of concept
- Affected version and Node.js / OS environment

You can expect an acknowledgment within a few days and a coordinated disclosure once a fix is ready.
