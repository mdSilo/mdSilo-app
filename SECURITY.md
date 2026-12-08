# Security Policy

## Reporting a Vulnerability

If you discover a security vulnerability in mdSilo, please **do not** open a public GitHub issue. Instead, report it privately via [GitHub Security Advisories](https://github.com/mdSilo/mdSilo-app/security/advisories/new) on this repository.

Please include:
- A description of the vulnerability and its impact.
- Minimal steps to reproduce (or a proof-of-concept file/URL).
- Affected version and platform (Windows, macOS, Linux, or Web).

We will acknowledge reports promptly and coordinate a fix before public disclosure.

---

## Security Model & Boundaries

mdSilo is a local-first application built with React and Tauri (plus a browser-only Web/PWA build).

### 1. Local Credentials & Secrets
- **Desktop**: API keys and tokens (`ai-config.json`, `sync-credentials.json`, `tts-config.json`) are stored in `<app_data_dir>/secrets/` with owner-only permissions (`0600` on Unix) and are **never** written into the workspace folder or synced via Git.
- **Web**: Browser builds store AI keys in IndexedDB on the device. Never use untrusted shared browsers for sensitive keys, and avoid third-party public CORS proxies for AI requests (mdSilo relays AI requests only through the proxy the user set in Settings > CORS Proxy, never through the site's own proxy or the public one, and refuses an `http://` proxy other than localhost).

### 2. Network Requests, CORS Proxy & AI Web Fetch
- **CORS proxy (`web/cors-proxy-core.mjs`)**: Only permits `http:`/`https:` requests to globally routable public IP addresses (blocking loopback, RFC1918, link-local, CGNAT, and IPv6 ULA/mapped private ranges), enforces response size limits, serves responses with `Content-Security-Policy: sandbox` and `X-Content-Type-Options: nosniff`, and restricts AI relay `POST` requests to an explicit host allowlist (`RELAY_HOSTS`). `RELAY=off` disables the relay entirely (feeds only, no API key accepted); the Worker deployed by `.github/workflows/deploy-web.yml` runs so.
- **AI `fetch_page` tool**: Restricted to public `http:`/`https:` URLs (DNS resolution and redirect hops are verified on desktop) and requires explicit user confirmation before each fetch.

### 3. Untrusted Content (Books, Feeds, Markdown, Diagrams)
- Feed articles, Markdown preview/AI output, and SVG diagrams are sanitized with DOMPurify and strict URL scheme checks (blocking `javascript:`, `data:` HTML/SVG, `vbscript:`, etc.).
- Imported/opened e-books (EPUB, MOBI, FB2, CBZ) have active scripts and dangerous embeds stripped and are rendered under a strict Content Security Policy.
- Web Service Worker virtual files (`/__mdsilo_fs__/`) are served with `Content-Security-Policy: sandbox` and `X-Content-Type-Options: nosniff`.

### 4. Plugin System
- **Sandboxed plugins (default)**: Run inside `<iframe sandbox="allow-scripts">` with an opaque origin, per-plugin CSP isolation, and explicit per-permission gating. Revoking `net` reloads the plugin frame immediately.
- **Trusted plugins (opt-in)**: Run in-process with full access to the app context (similar to Obsidian plugins). Installing or upgrading a plugin into `trusted` mode requires explicit user confirmation, and plugins arriving via Git sync are never automatically enabled.
