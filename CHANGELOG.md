# Changelog

## 0.3.0 — 2026-12-18

- Google Translate is now the only translation engine. Removed the local LLM / gateway engine, its settings, its fallback and the reply-candidate feature.
- Removed `127.0.0.1:3425` / `localhost:3425` host permissions.
- Dropped the `engine`, `baseUrl`, `model` settings from storage.
- Added README screenshots and badges.

## 0.2.1 — 2026-12-18

- Link rewrite: turns links into a form the site's contact filter accepts (`https: //example 。 com`).
- Optionally rewrites link-only messages even with outgoing translation off.

## 0.2.0 — 2026-12-18

- "Peripherals": in-page HUD, WebSocket frame inspector, chat export, image send via pomf, per-site exit proxy switch, human-like typing, reply candidates.

## 0.1.0 — 2026-12-18

- First working version: auto-translate incoming messages to Simplified Chinese and outgoing Chinese messages to the other person's language, with send-language lock.
