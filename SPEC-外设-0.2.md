# TwoStrangers 外设 0.2.0 — SPEC

现状：0.1.0 翻译插件（manifest / background.js / content.js / content.css / popup.* / tests / README）。
本次把它扩成**测试外设**：页内 HUD、WebSocket 抓包监视器、对方资料、聊天记录导出、图片发送、出口国家切换、拟人打字、回复候选。

**要求：不破坏现有翻译功能（收消息翻译 / 发消息翻译 / outLock / google + magpie 引擎）。现有单测必须继续通过，新增功能补单测。**

---

## 0. 基础

- `manifest.json`：version → `0.2.0`；`permissions` 加 `"proxy"`（保留 storage）；
  `host_permissions` 加 `"https://pomf.lain.la/*"`, `"https://pomf2.lain.la/*"`；
  新增 MAIN-world 脚本条目：
  ```json
  { "matches": ["https://twostrangers.social/*"], "js": ["ws-hook.js"], "run_at": "document_start", "world": "MAIN" }
  ```
- 新文件：`ws-hook.js`（MAIN world）、`hud.js`（或并入 content.js，看结构方便）。
- 新设置（chrome.storage.local，都有默认值）：`hud: true`、`humanTyping: false`、`proxies: []`、`activeProxyId: ''`。

## 1. WS 抓包（ws-hook.js，MAIN world）

`run_at: document_start` 要早于站点建连。用继承包装 `window.WebSocket`：

```js
(function () {
  const Native = window.WebSocket;
  if (!Native || native.__tsx) return;
  class TSXWebSocket extends Native {
    constructor(url, protocols) {
      if (protocols === undefined) super(url); else super(url, protocols);
      window.postMessage({ __tsx: 'ws', kind: 'open', url: String(url) }, '*');
      this.addEventListener('message', (e) => {
        window.postMessage({ __tsx: 'ws', kind: 'in', data: typeof e.data === 'string' ? e.data : '[binary]' }, '*');
      });
      const origSend = this.send.bind(this);
      this.send = (d) => { window.postMessage({ __tsx: 'ws', kind: 'out', data: String(d) }, '*'); return origSend(d); };
      this.addEventListener('close', (e) => window.postMessage({ __tsx: 'ws', kind: 'close', code: e.code, reason: e.reason }, '*'));
    }
  }
  window.WebSocket = TSXWebSocket;
})();
```
（注意别重复包装；`window.postMessage` 的第二个参数用 `'*'`。）

content 端（isolated world）听 `window.addEventListener('message', ...)`，`e.data && e.data.__tsx === 'ws'` 时：
- `open`：解析 url 的 `ticket` / `r`（room）→ 记 `wsUrl`、`room`，并按 ticket 第一段（unix 秒）算到期倒计时。
- `in`：JSON.parse → 提取：
  - `t: 'hello'` → `helloFeatures`、`protoVersion`
  - `t: 'country'` → `myCountry = {code,name}`
  - `t: 'matched'` → `matched = 整个帧`（里面可能有 country / distance / premium 等，原样存）
  - `t: 'online'` → `onlineCount`
  - `t: 'msg'` → 对方消息（计入收发）
- 所有帧（含 out）进 ring buffer（最多 500 条）：`{ts, dir:'in'|'out', text, type}`。

## 2. HUD（页内状态条）

所有 `https://twostrangers.social/*` 页面都挂（至少 /chat 与首页聊天态）。
用 **Shadow DOM** 隔离样式，`position: fixed; left: 12px; bottom: 12px; z-index: 2147483000`，用自己的 class，`pointer-events: auto`（只对自己），不要挡站点点击。

- **收起态**：一个小圆角胶囊按钮 `TSX`（点开/收起），显示一个小红点可省。
- **展开态**（一行或者两行）：
  `🇨🇳 CN · 对方 🇸🇦 沙烏地阿拉伯 · 房间 glb · ticket 3h48m · ● 已连接 · ↑2↓5 · 12条/分`
  - 我的国家：`myCountry`（code → 国旗 emoji，用 2 字母→regional indicator 函数）；没有就 `—`
  - 对方：从 `.msg--match[data-peer]` 的 `data-peer`（形如 `s:🇸🇦:沙烏地阿拉伯`）解析；或从 matched 帧里取（有就显示）
  - 房间：ws URL `r` 参数，或 `glb`
  - ticket 倒计时：sessionStorage `ts.ticket`（JSON `{t:"<expiry>.<id>.<sig>"}`）第一段 unix 秒 → 每秒更新；过期显示 `已过期`
  - 连接状态：ws hook `open` → 已连接；`close` → 断开
  - 消息计数：`↑` 我发出的 msg 数、`↓` 收到的 msg 数；`N条/分` 最近 60s 发出的条数
- 按钮：`协议`（开监视器）、`导出`、`图片`。
- 每秒刷新一次（setInterval），页面卸载时清掉。
- 设置 `hud: false` 时整条不显示。

## 3. 协议监视器

- 从 HUD 的「协议」按钮打开：右侧滑出抽屉（fixed right 0 top 0 bottom 0，宽 ~380px，可关闭），Shadow DOM。
- 列表：时间 `HH:MM:SS.mmm`、方向 `↑`（out）/`↓`（in）、类型 `t`、预览。
  - 每行点了能展开完整文本（`white-space: pre-wrap; word-break: break-all`）。
  - 只显示最近 200 条，可「清空」。
  - 顶部显示: 帧总数、连接状态、hello features。
- 别影响聊天页面操作（遮住区可滚动；抽屉 `pointer-events:auto`）。

## 4. 对方资料卡

- 在 HUD 展开态里已显示对方国家；再加个小点击区（比如点对方那一段）→ 弹出小卡（或抽屉里一段）：
  - 国旗 + 国家名（从 data-peer）
  - 语言（用翻译记录里 `peer.lang`，如有）
  - `matched` 帧里有的其它字段（原样列出，JSON 缩进）
- 简单点：也可以直接把 matched 帧的 JSON 放进协议监视器里看，资料卡不单做。至少 HUD 里要显示对方国家和旗帜。

## 5. 导出聊天记录

- HUD「导出」按钮 → 收集 `#messages .msg` 顺序遍历：
  - `.msg--me` → `{side:'me', text}`
  - `.msg--them` → `{side:'them', text, translation: 该 msg 下 .tsx-tr 的文本或 null}`
  - `.msg--sys` / `.msg--end` / `.msg--card` → `{side:'sys', text}`
- 结构：`{exportedAt: ISO, url: location.href, myCountry, peer, room, messages:[...]}`，用 Blob + `<a download>` 下 JSON，文件名 `twostrangers-chat-YYYYMMDD-HHmmss.json`。
- （可选）再给一个「复制 JSON」——用 navigator.clipboard。

## 6. 图片发送（图床 pomf.lain.la）

- 已验证：`POST https://pomf.lain.la/upload.php`，multipart 字段名 **`files[]`** → 返回
  `{"success":true,"files":[{"hash":"…","name":"…","url":"https://pomf2.lain.la/f/xxxxx.png","size":69}]}`。
  用 `files[0].url`。
- content: HUD「图片」按钮 → 建一个隐藏 `<input type="file" accept="image/*">`，change 后：
  - 限制 ≤ 8MB；读成 base64，`chrome.runtime.sendMessage({type:'uploadImage', name, mime, data})`
  - background: 把 base64 转 Blob/Uint8Array → FormData（`files[]`）→ fetch（带 host_permissions）→ 解析，返回 `{ok:true, url}` / `{ok:false, error}`
  - content 拿到 url → 把 url 追加进 `#messageInput`（光标处或末尾，前加空格），dispatch `input` 事件，focus，toast「已插入图片链接，按 Enter 发送」
  - 不自动发送。
- background 里的 `uploadImage` 要校验字段（name/mime/data 字符串）。
- 失败 toast 提示。

## 7. 出口国家切换（chrome.proxy，popup 里）

- popup 加一节「出口（仅对 twostrangers.social 生效，实验）」：
  - 列表/下拉：所有已保存的代理 + 「直连」；显示当前 active。
  - 添加代理表单：名称（比如 "日本"）、类型（http / https / socks5）、host、port → 存进 `proxies`。
  - 每项可删。
  - 「应用」按钮：
    - 直连 → `chrome.proxy.settings.clear({scope:'regular'})`
    - 代理 → 生成 PAC 并 `chrome.proxy.settings.set({value:{mode:'pac_script', pacScript:{data:pac}}, scope:'regular'})`
    - PAC 模板：
      ```js
      function FindProxyForURL(url, host) {
        if (dnsDomainIs(host, 'twostrangers.social')) return 'PROXY 1.2.3.4:8080';
        return 'DIRECT';
      }
      ```
      type: http/https → `PROXY host:port`；socks5 → `SOCKS5 host:port`。
  - 应用后提示「已应用，刷新聊天页生效」。
  - 一个「当前：直连 / 代理名」状态显示（`chrome.proxy.settings.get` 读 mode 判断）。
- 附带默认给一条 `本机 7892 · http · 127.0.0.1:7892`（可删），方便本机测试。
- 写一个纯函数 `buildPac(host, port, type)` 便于单测（断言字符串里含 `FindProxyForURL`、`twostrangers.social`、`PROXY`）。

## 8. 拟人打字（humanTyping，默认关）

- popup 加一个开关「拟人打字：逐字输入后再发送」。
- content 的 `translateAndSend`：翻译完成后如果不启用人设就直接 `input.value = text; dispatch input; requestSubmit()`。
  启用时：把 `text` 逐字写进 `input.value`，每个字后 dispatch `input`，延迟随机 30–90ms；遇到 `，。！？,.!?\n` 多停 150–400ms。写完再 `requestSubmit()`（沿用现有 resubmitting 防重入）。
- 期间要保留「翻译中/输入中」的 busy 状态，不能重复触发；用户在此期间手动改了内容就中止（现有检查已有 input.value !== original，注意 humanTyping 时 original vs text 的对比要处理好）。

## 9. 回复候选（用 magpie，可做可不做，做了加分）

- HUD 加按钮「候选」：取最后一条 `.msg--them` 的原文 → `background` 新增 `type:'suggest'`：
  - 用现有 magpie 设置（baseUrl/model）调 `/chat/completions`，system 提示：
    「你在匿名聊天网站上和人聊天。根据对方的话，写 3 条简短自然的中文回复候选，每行一条，不要编号、不要解释。」
  - 返回 `{ok:true, items:[3条]}`。
  - content 弹出 3 个 chip，点一个 → 填进 `#messageInput`（中文），用户按 Enter 走正常翻译发送。
- 失败就给 toast。

---

## 测试要求

1. `node --check` 所有 js。
2. 现有 `node --test tests/translation.test.cjs` 必须全绿（按需更新模拟 DOM，让它支持新增代码路径）。
3. 新增纯函数单测：
   - 国家 code → 国旗 emoji
   - data-peer 解析（`s:🇸🇦:沙烏地阿拉伯` → {flag:'🇸🇦', name:'沙烏地阿拉伯'}）
   - ticket 到期解析
   - buildPac（3 种 type）
   - WS 帧 json 提取（hello / country / matched）
   - 导出结构（可选）
4. README 加「0.2.0 外设」一节：HUD、协议监视器、导出、图片（图床 URL）、出口切换、拟人打字、候选。
5. 别碰 twostrangers 站点做真实请求（测试用模拟）。
