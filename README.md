# TwoStrangers Translator

[![License: MIT](https://img.shields.io/badge/License-MIT-3ddc97?style=flat-square)](LICENSE)
[![Manifest V3](https://img.shields.io/badge/Chrome%20%2F%20Edge-Manifest%20V3-1a73e8?style=flat-square)](manifest.json)
[![Version](https://img.shields.io/badge/version-0.3.0-0f1720?style=flat-square)](CHANGELOG.md)

![TwoStrangers Translator banner](docs/banner.png)

A Chrome / Edge (Manifest V3) extension for [TwoStrangers](https://twostrangers.social/) — a chat where two random strangers get matched.

It translates the conversation both ways, so you can actually talk to whoever you get matched with:

- **Incoming** — the other person's message keeps its original text, with a **简体中文** translation right underneath.
- **Outgoing** — type Chinese and it goes out in the other person's language. You can also lock the outgoing language to one of 16 languages.
- **Link rewrite** — the site blocks links in messages; an optional rewrite turns them into a sendable, still-readable form.
- **Peripherals** — in-page HUD, WebSocket frame inspector, chat export, image sending via a public host, per-site exit proxy switch, human-like typing.

Google Translate only. No API key, no account, no telemetry.

![Chat preview — original message with translation underneath](docs/preview-chat.png)

<sub>Chat preview is an illustrative mock. The popup screenshot below is rendered from the extension's own `popup.html`.</sub>

![Extension popup](docs/preview-popup.png)

## Install (unpacked)

1. Open `chrome://extensions` (or `edge://extensions`) and turn on **Developer mode**.
2. Click **Load unpacked** and pick this folder (the one that contains `manifest.json`).
3. Open the extension popup, pick your settings and click **测试连接 / Test connection** — it sends one fixed English greeting through Google Translate.
4. Refresh an open TwoStrangers chat page.

No build step. No dependencies.

## Features

| Feature | What it does |
|---|---|
| Incoming translation | Reads `.msg.msg--them` inside `#messages.messages`, skips own / system / card messages and short noise (numbers, emoji, `ok`, > 1000 chars), and appends 简体中文 below the original. |
| Outgoing translation | Hooks the composer (`textarea#messageInput.composer__input`) at the `keydown` (capture) and `submit` (capture) stages. Messages containing Han characters are translated before sending. |
| Send language (`发送语言`) | Default **Auto**: follow the other person's latest detected language (fallback: English). Or lock to `en ja ko zh es fr de ru ar th vi id pt it tr hi` in the popup. |
| Switches | Incoming, outgoing, HUD, human typing, link rewrite. Changes apply immediately. |
| Link rewrite | `https://example.com` → `https: //example 。 com` — breaks the site's `contact-filter` regexes while staying readable. |
| HUD / protocol monitor | A `TSX` pill in the corner: my country / peer country / room / ticket countdown / message counters, plus a WebSocket frame inspector. |
| Chat export | Download the current chat (me / them / sys + translations) as JSON. |
| Image send | Picks an image (≤ 8 MB), uploads it to `pomf.lain.la`, and puts the returned link into the composer. |
| Exit proxy switch | Build a PAC for `twostrangers.social` only, using `chrome.proxy` — other sites stay direct. Refresh the page to reconnect. |
| Human-like typing | Types the translated text into the composer character by character (30–90 ms/char) before submitting. |

## How it works

- **Incoming**: a `MutationObserver` watches `#messages`. Messages already translated are marked and skipped. A small in-memory cache (300 entries in the service worker) avoids re-fetching the same text.
- **Outgoing**: Enter is intercepted at `keydown` capture; click/submit is intercepted at `submit` capture. While waiting, repeated Enter or clicks submit only once. Changing the draft or settings cancels the pending auto-submit.
- **Google endpoint**: `https://translate.googleapis.com/translate_a/single` with `client=gtx`, `sl=auto`, `dt=t`, `tl`, `q` — a 6-second timeout; response `data[0]` segments are concatenated, source language is normalized from `data[2]` (e.g. `zh-CN` → `zh`).
- **Storage**: settings live in `chrome.storage.local`.

## Privacy

- With the default (and only) engine, text to translate is sent to `translate.googleapis.com` over HTTPS.
- Image send uploads the chosen image to `pomf.lain.la` and puts the returned link into the composer.
- No analytics, no accounts, no telemetry.
- Settings stay in `chrome.storage.local`.

If you do not want a message sent to Google, turn off translation in the popup first.

## Known limitations

- Built against TwoStrangers' v96 DOM. If the site changes its class names, input box or submit logic, selectors may need updating.
- Google's free endpoint can rate-limit or change its response format.
- Language detection comes from Google's response and can be wrong for short or mixed-language lines.
- Machine translation — good enough to chat, not for anything official.
- The exit proxy switch only affects `twostrangers.social` (PAC-based, `chrome.proxy` scope `regular`).

## Repo layout

```
manifest.json          MV3 manifest (version 0.3.0)
background.js          service worker: Google translation, image upload, settings
content.js             chat-page hooks: incoming / outgoing translation, link rewrite
tsx-core.js            pure helpers (link rewrite, PAC, export, parsing) — unit tested
hud.js                 in-page HUD, protocol monitor, export / image buttons
ws-hook.js             MAIN-world WebSocket wrapper
popup.html / popup.js  settings popup
content.css            injected styles
icons/                 extension icons
tests/                 offline unit tests (node --test)
docs/                  screenshots for this README
```

## Tests

Node.js v23.11.0. From this folder:

```sh
node --check background.js content.js tsx-core.js hud.js ws-hook.js popup.js
node --test tests/translation.test.cjs tests/tsx.test.cjs
```

The offline suite uses Node's built-in test runner; it stubs `fetch` and `chrome`, and never touches the network.

## 中文说明

[README.zh-CN.md](README.zh-CN.md)

## License

[MIT](LICENSE)
