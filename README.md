# TwoStrangers Translator

A Chrome / Edge (Manifest V3) extension for [TwoStrangers](https://twostrangers.social/) — a chat where two random strangers get matched.

It translates the conversation in both directions, so you can actually talk to whoever you get matched with:

- **Incoming**: keeps the stranger's original message and appends a Simplified Chinese translation underneath.
- **Outgoing**: when you type Chinese, it translates your message into the other person's language before sending. You can also lock the outgoing language to one of 16 languages.
- **Link fix**: the site blocks links in messages; an optional rewrite turns them into a sendable, still-readable form.
- **Peripherals (0.2.x)**: in-page HUD, WebSocket frame inspector, chat export, image sending via a public host, per-site exit proxy switch, human-like typing, reply suggestions.

Default engine: Google Translate's public endpoint (no API key needed).
Optional fallback: a local OpenAI-compatible LLM endpoint.

## Install (unpacked)

1. Open `chrome://extensions` (or `edge://extensions`) and enable **Developer mode**.
2. Click **Load unpacked** and pick this folder (the one containing `manifest.json`).
3. Open the extension popup, choose an engine and click **Test connection**.
4. Refresh an open TwoStrangers chat page.

No build step. No dependencies.

## How it works

- **Incoming translation** reads `.msg.msg--them` inside `#messages.messages`; own, system and card messages are skipped. Short/empty/emoji/number-only messages are skipped; messages over 1000 chars are left as-is.
- **Outgoing translation** hooks the main input (`textarea#messageInput.composer__input`). It intercepts Enter at the `keydown` capture phase and submit at the `submit` capture phase, then writes the translated text back and submits the form.
- **Target language**: defaults to the language of the other person's latest message (detected by the translation response). If unknown, it uses English. You can fix it to one of 16 languages in the popup.
- **Google engine**: `https://translate.googleapis.com/translate_a/single` (`client=gtx`, `sl=auto`, `dt=t`, `tl`, `q`). If it fails, the extension retries the same text once through the local LLM engine (if configured).
- **Local LLM engine**: `POST /v1/chat/completions` on the configured endpoint (default `http://127.0.0.1:3425/v1`, no Authorization header). It expects `choices[0].message.content`.

## Privacy

- With the default Google engine, the text to translate is sent to `translate.googleapis.com` over HTTPS.
- With the local LLM engine, requests go only to the endpoint you configure.
- Settings are stored in `chrome.storage.local`. No analytics, no accounts, no telemetry.
- The optional image-send feature uploads the chosen image to `pomf.lain.la` and puts the returned link into the chat input.

## Known limitations

- Built against TwoStrangers' v96 DOM. If the site changes its class names, input box or submit logic, selectors may need updating.
- Google's free endpoint may rate-limit or change format.
- Language detection is heuristic/model-based; short sentences and mixed-language lines can be detected wrongly.
- It is machine translation — good enough to chat, not for anything official.

## Tests

Node.js v23.11.0. From this folder:

```sh
node --check content.js && node --check background.js && node --check popup.js
node --check tsx-core.js && node --check ws-hook.js && node --check hud.js
node --test tests/translation.test.cjs tests/tsx.test.cjs
```

32 tests, all offline. The live Google / local-LLM checks are separate scripts (`tests/google.cjs`, `tests/magpie.cjs`) and are not part of the offline suite.

## 中文说明

[README.zh-CN.md](README.zh-CN.md) — 完整的中文使用说明与内部实现记录。

## License

[MIT](LICENSE)
