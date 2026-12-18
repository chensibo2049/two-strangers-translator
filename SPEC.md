# TwoStrangers 翻译插件 — 规格（v1）

给 twostrangers.social 聊天页做一个 Chrome / Edge 的 Manifest V3 扩展：

1. **对方发来的消息**（任何语言）→ 自动翻成**简体中文**，**原文保留**，译文显示在原文下方。
2. **我方输入中文**发送时 → 自动翻成**对方的语言**（检测对方最近一条消息的语言；检测不到用英语），发出去的是译文。

用户是中文用户，插件自己的 UI 文案用中文。

## 现场（已实测，2026-12-18，站点前端 version v96）

- 聊天页：`https://twostrangers.social/chat`（也支持 `/` 首页内的聊天态）
- DOM：
  - 消息容器：`#messages.messages`
  - 对方消息：`<div class="msg msg--them bidi" dir="auto">TEXT</div>`
  - 我方消息：`<div class="msg msg--me bidi" dir="auto">TEXT</div>`
  - 系统消息：`.msg.msg--sys`（含 `.msg--match`，带 `data-peer="s:🇸🇦:沙烏地阿拉伯"`）
  - 结束/卡片：`.msg--end`、`.msg--card` —— **不要翻译它们**
  - 输入框：`textarea#messageInput.composer__input`（`maxlength=1000`）
  - 发送：form 的 submit（`composer.js` 里 `els.form.addEventListener('submit', handleSubmit)`），Enter 发送、Shift+Enter 换行、Ctrl/Cmd+Enter 也发
  - 页面上还有第二个 textarea `.fc__input`（好友聊天？）— 不要动它，只处理 `#messageInput`
- 站点 CSP 是 report-only（不拦），但稳妥起见**网络请求放 background service worker**（host_permissions 里放 `http://127.0.0.1:3425/*` 和 `http://localhost:3425/*`）

## 翻译后端（本机 magpie，OpenAI 兼容，不需要 Authorization）

- Base：`http://127.0.0.1:3425/v1`
- 端点：`POST /v1/chat/completions`，body 标准 OpenAI：`{model, messages, temperature, max_tokens}`
- 实测可用模型：`lk888/gem-3.8-flash`（非 reasoning，短句翻译 ~3.3s，返回 `choices[0].message.content`）
- 可配置（chrome.storage.local 里存 `{baseUrl, model}`），默认就是上面这个
- 注意：**不要用** `auto/...`、`group/...` 这些走 reasoning 的模型（会只出 reasoning_content 不出 content）

## 功能细节

### A. 收消息（自动 → 简体中文）

- 用 MutationObserver 盯 `#messages`（以及 document 级，防止整个 #messages 被重建）；对每个 `.msg.msg--them`：
  - 取原文（`innerText`，先排除我们自己注入的节点）
  - 去重：节点打 `data-tsx` 标记；另有一个 `text -> translation` 的缓存（bg 内存 Map），重复文本不重翻
  - 跳过：空/纯空白、超过 1000 字符、纯数字/表情/单字符噪声（比如 "ok"、"k"、"😂" 这类可以跳过不做）
  - 若原文本身就是中文（含汉字且无假名/韩文/其他文字）→ 不翻
  - 调 bg 翻译，得到中文译文
  - 译文 == 原文（忽略空白）→ 不插入
  - 插入：`<div class="tsx-tr" data-tsx="1" dir="auto">译文</div>` 作为该 `.msg` 的子节点（在原文之后）；打 `data-tsx` 防止观察器回头再处理
  - 样式：小一号字、灰一点、左边一道细竖线、`user-select: text`；不要撑破布局、不要抢事件（`pointer-events: none` 或者留文本可选）
- **原文原封不动保留**。

### B. 发消息（中文 → 对方语言）

- 中文判定：`/[\u4e00-\u9fff]/`（含中文才处理）
- 目标语言 `peerLang`：
  - 每次收到对方消息的翻译结果里带上检测出的语言（让模型返回 JSON：`{"lang":"<ISO 639-1>","zh":"<中文译文>"}`，解析失败时 fallback 到纯文本译文）
  - `peerLang` = 对方最近一条非中文消息的 lang；没有就用 `'en'`
  - 若 peerLang 是 `zh` 之类 → 也回落到 `'en'`
- 拦截发送：在 document 上 **capture 阶段**监听 `submit` 事件：如果 form 里是 `#messageInput`，值含中文，且插件开启：
  - `preventDefault()` + `stopImmediatePropagation()`
  - 调 bg 翻译（to = peerLang，比如 id / ja / ar / es ...）
  - 把 textarea 值改成译文，并 `dispatchEvent(new Event('input', {bubbles:true}))`（站点靠 input 事件同步状态）
  - 再触发发送（`form.requestSubmit()` 或点发送按钮），用 flag 防止二次拦截死循环
  - 显示一个小 toast："已译为 English" 之类（2 秒消失，自建 DOM，不依赖站点）
  - 翻译失败：放行原中文（别把用户卡死），toast 提示失败
  - 如果译文和原文一样或检测出对方语言也是中文 → 直接放行
  - 调翻译期间要防止用户重复按 Enter（busy flag）
- 也可以顺便支持「单击一个小的 译 按钮」手动翻译当前输入（可选，不做也行）

### C. 设置 / popup

- `action.default_popup`：`popup.html`
  - 总开关（启用收消息翻译 / 启用发消息翻译）
  - 显示当前后端（baseUrl + model），可改
  - 「测试连接」：调一次翻译，显示结果/耗时
  - 状态文案中文
- 设置存 `chrome.storage.local`，content script 用 `chrome.storage.onChanged` 实时同步

### D. manifest（MV3）

```json
{
  "manifest_version": 3,
  "name": "TwoStrangers 翻译",
  "version": "0.1.0",
  "description": "TwoStrangers 聊天自动翻译：对方消息翻成中文（保留原文），我发中文自动译成对方语言。",
  "permissions": ["storage"],
  "host_permissions": ["https://twostrangers.social/*", "http://127.0.0.1:3425/*", "http://localhost:3425/*"],
  "background": { "service_worker": "background.js" },
  "content_scripts": [{
    "matches": ["https://twostrangers.social/*"],
    "js": ["content.js"],
    "css": ["content.css"],
    "run_at": "document_idle"
  }],
  "action": { "default_popup": "popup.html", "default_title": "TwoStrangers 翻译" },
  "icons": { "16": "icons/icon16.png", "48": "icons/icon48.png", "128": "icons/icon128.png" }
}
```

（content.js 用纯 JS 不要构建步骤；别引外部库）

## 文件

```
翻译插件/
  manifest.json
  background.js
  content.js
  content.css
  popup.html
  popup.js
  icons/icon16.png icon48.png icon128.png
  README.md      ← 中文：怎么装（chrome://extensions 开发者模式 → 加载已解压的扩展）、怎么用、已知限制
```

icon 用 python PIL 或纯代码生成一个简单图（比如「译」字或两个对话气泡），没有 PIL 就写个最简 PNG 也行。

## 验收（自己先验）

1. 语法过：`node --check content.js background.js popup.js`
2. 逻辑单测（node）：中文判定、语言检测结果解析（JSON 及 fallback）、去重（同文本只翻一次）
3. 真实调一次 magpie：翻译 "Hello, how are you today?" → 中文 ✓；翻译中文 "你好，今天过得怎么样？" to en → ✓
4. README 写清楚安装步骤

## 约束

- 只改这个目录（`~/AlmaProjects/靶场/两陌生人/翻译插件/`）
- 别对 twostrangers 站点发任何请求（除了调试读页面 DOM 的情况也不要；这里不用）
- 别碰别的项目/别的目录
