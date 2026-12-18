# TwoStrangers 翻译

Chrome / Edge 的 Manifest V3 扩展，适配 TwoStrangers v96 的 `/chat` 和首页聊天态。对方消息保留原文，下方追加简体中文。自己提交含汉字的消息时，先翻译再发送；默认自动译成对方语言，也可在弹窗把发送语言锁定为固定语言。

**发送前请注意**　如果翻译失败、超时或译文超过 1000 字符，插件会把中文原文交给站点发送，并显示提示。等待时改动草稿、切换聊天、切换发送语言或更改设置，插件会取消这次自动提交。

## 安装

1. 默认使用谷歌翻译。确保 Chrome / Edge 可通过系统代理访问 `translate.googleapis.com`。仅在需要备用引擎或选择本机翻译时启动 magpie。
2. Chrome 打开 `chrome://extensions`，Edge 打开 `edge://extensions`。开启「开发者模式」。
3. 点「加载已解压的扩展程序」，选择本 README 所在的 `翻译插件` 文件夹，确保该层直接包含 `manifest.json`。无需安装依赖或构建。
4. 从扩展菜单打开「TwoStrangers 翻译」，选择引擎并点「测试连接」。弹窗会显示实际使用的引擎、译文和耗时。修改引擎、地址或模型后点「保存配置」。「发送语言」下拉切换即时生效，无需保存。
5. 刷新已打开的聊天页。旧版升级请先在扩展管理页点「重新加载」，如浏览器提示新增权限，确认允许访问 `https://translate.googleapis.com/*`。旧配置未选过引擎时默认使用谷歌，保留原 magpie 配置。若不希望向 Google 发送消息，请先选择「本机 magpie」并保存，再刷新聊天页。

## 使用

- **接收消息**默认开启。只翻译 `#messages.messages` 内的 `.msg.msg--them`，略过自己、系统、匹配、结束和卡片消息。纯中文、空白、纯数字或表情、单字符、`ok` 和超过 1000 字符的内容会跳过。译文与原文仅空白不同也不会显示。
- **发送消息**默认开启。只处理主输入框 `textarea#messageInput.composer__input`。支持悬停且指针精细的设备可直接按 Enter 发送，其他设备可用 Ctrl/Cmd + Enter 或点击发送。插件不拦截 Shift + Enter、Alt + Enter 或输入法确认键。
- 键盘发送在 `keydown` 捕获阶段拦截，点击发送在 `submit` 捕获阶段拦截。两者共用翻译流程，等待期间连按 Enter 或再点发送只提交一次。译文写回输入框后，插件触发 `input`，再用 `form.requestSubmit()` 提交。
- **发送语言**默认「自动」（`outLock` 为空）：目标语言来自本次匹配中最近一条参与翻译的对方消息；未识别、仍在等待识别、结果为中文或关闭接收翻译时，默认发英语。在弹窗「发送语言」选固定语言（English、日本語、한국어、简体中文、Español、Français、Deutsch、Русский、العربية、ไทย、Tiếng Việt、Bahasa Indonesia、Português、Italiano、Türkçe、हिन्दी 共 16 种，对应 `en`、`ja`、`ko`、`zh`、`es`、`fr`、`de`、`ru`、`ar`、`th`、`vi`、`id`、`pt`、`it`、`tr`、`hi`）后，发送的中文都译为该语言，不再跟随对方；切回「自动」即恢复跟随。该设置只影响发送，接收消息始终译为简体中文。只要输入中含汉字就会触发，包括部分日语文本。
- 两个开关和发送语言即时生效。弹窗把 `outLock` 写入 `chrome.storage.local`，已打开的聊天页通过 `chrome.storage.onChanged` 同步，下一次发送即按新设置选择目标语言；等待翻译期间切换 `outLock` 会取消旧请求，不会按旧语言自动提交。页面重新加载时也会读取已保存的 `outLock`。关闭接收会移除已显示的译文，重新开启会恢复译文并重试失败项。关闭发送后，输入内容由站点直接处理。修改引擎、接口或模型后仍需点「保存配置」，保存时也会一并保存当前发送语言。

## 翻译引擎与隐私

| 引擎 | 文本去向与失败处理 |
| --- | --- |
| 谷歌翻译（默认 `google`） | 待译文本通过 HTTPS GET 的 `q` 参数发给 Google。网络错误、6 秒超时、HTTP 错误、响应异常、空译文或发送译文过长时，自动把同一段原文交给本机 magpie 重试一次 |
| 本机 magpie（`llm`） | 扩展只请求本机接口，失败时不会改用谷歌。magpie 是否转发给上游取决于其路由配置 |

当所选引擎及可用的备用引擎均失败时，接收消息只保留原文，发送消息按原有规则提交中文并提示。测试连接使用固定英文问候语，绕过缓存。如果显示「谷歌翻译失败，已用本机 magpie」，请检查浏览器的系统代理和扩展权限。

- 谷歌免费接口为 `https://translate.googleapis.com/translate_a/single`，请求参数为 `client=gtx`、`sl=auto`、`dt=t`、`tl` 和 `q`。收消息用 `tl=zh-CN`，发消息用 `outLock` 指定的语言；自动模式下用对方的语言（无法识别时用英语）。按顺序拼接 `data[0]` 中各段的首项，源语言取 `data[2]` 中第一个连字符前的部分并转小写，例如 `zh-CN` 归一化为 `zh`。免费接口可能限流或变更格式。
- 所有翻译请求均在扩展后台发出，使用浏览器的网络设置。扩展不修改代理，端口 7892 仅用于本机 curl 自测。
- magpie 默认地址 `http://127.0.0.1:3425/v1`，也可用 `http://localhost:3425/v1`。请求 `POST /v1/chat/completions`，不带 Authorization，单次超时 25 秒。默认模型 `lk888/gem-3.8-flash`，需返回 `choices[0].message.content`，不接受 `auto/` 或 `group/`。
- 设置保存在 `chrome.storage.local`。`outLock` 为空表示自动跟随对方，否则为固定发送语言代码。后台保存配置、测试连接及处理翻译请求时会校验 `outLock`，只接受空字符串或上述 16 个语言代码，其余值返回「请选择有效的发送语言」。
- 引擎、接口、模型、翻译方向（含固定后的目标语言）和原文均相同的请求会合并，后台内存最多保留 300 条成功结果，服务工作线程重启后清空。

语言识别依赖模型，短句、混合语言和只有汉字的日语可能识别不准。对方消息返回纯文本时会直接显示译文，语言按未知处理。站点若替换消息类名、输入框，或更改键盘发送条件和表单提交逻辑，可能需要重新适配。

## 自测

使用 Node.js v23.11.0。在本目录运行以下命令即可复测。`google.cjs` 通过 curl 和 `http://127.0.0.1:7892` 代理请求 Google，保留扩展后台的 URL 构造和响应解析，禁止用 magpie 回退结果通过测试。`magpie.cjs` 显式选择 `llm`，只测试本机接口。

```sh
node --check content.js && node --check background.js && node --check popup.js
node --test tests/translation.test.cjs
node tests/google.cjs
node tests/magpie.cjs
```

| 验收项 | 实测结果 |
| --- | --- |
| 语法与资源 | 3 个扩展脚本及 3 个测试脚本语法通过。清单含 Google 主机权限，弹窗控件、两种引擎选项检查通过；`#outLock` 共 17 个选项（空值自动 + 16 种语言），全部通过后台白名单校验 |
| 离线逻辑 | 21/21 通过。覆盖谷歌请求编码、多段拼接、源语言归一化、三字母语言代码、引擎切换与缓存隔离、网络及 HTTP 异常、回退与重试、弹窗配置、发送语言锁定后不跟随对方、切回自动恢复跟随、加载已保存的 `outLock` 及清除后回落自动、弹窗即时保存与保存配置携带 `outLock`、17 个下拉选项及全部锁定语言的白名单校验与非法值拒绝、等待翻译期间切换发送语言时取消旧请求，以及原有收发逻辑 |
| 谷歌印尼语译中文 | `Halo! Apa kabar hari ini?` → `你好！你今天怎么样？`，识别为 `id`，409 ms，通过 |
| 谷歌中文译英语 | `你好，今天过得怎么样？` → `Hello, how are you today?`，原始响应识别为 `zh-CN`，436 ms，通过 |
| Enter 回归（计入上面 21 项） | 模拟 `keydown`，修复前未拦截，修复后通过。验证普通 Enter、Ctrl/Cmd + Enter、连按并点击发送只提交一次。Shift、Alt、输入法组合态、键码 229、非精细指针下的普通 Enter、英文、其他输入框和关闭发送翻译时均放行 |
| magpie 英译中 | `Hello, how are you today?` → `你好，你今天怎么样？`，识别为 `en`，18233 ms，通过 |
| magpie 中译英 | `你好，今天过得怎么样？` → `Hello, how's your day going?`，5384 ms，通过 |

两次谷歌实测均通过 `background.js` 消息入口，经 7892 代理收到真实响应并解析成功，未触发备用引擎。谷歌与 magpie 四项真实调用为之前会话的记录；补充 `outLock` 的本次会话只运行了语法检查、离线单测和弹窗选项白名单核对，没有重新请求 Google / magpie，也未在真实浏览器中加载扩展或向聊天对象发送消息。耗时仅代表对应测试。DOM、表单、弹窗和 Chrome 扩展事件使用 Node 模拟。未请求 TwoStrangers 站点。

## 0.2.0 外设（测试工具）

0.2.0 在翻译之上加了一组「测试外设」。需要重新加载扩展（`chrome://extensions` 点刷新），页面刷新后生效。

| 功能 | 说明 |
| --- | --- |
| **页内 HUD** | 左下角 `TSX` 胶囊，点开展开状态条：我的国家（WS `country` 帧）/ 对方国家（`data-peer`）/ 房间 / ticket 倒计时 / 连接状态 / ↑↓ 消息数 / 最近 60 秒条数。按钮：`协议` `导出` `图片` `候选`。popup 里可关。 |
| **WS 协议监视器** | `ws-hook.js`（MAIN world）包住 `window.WebSocket`，把 `open/in/out/close` 帧通过 `postMessage` 交给 `hud.js`。点 `协议` 打开右侧抽屉：时间、方向、类型、预览，点行展开完整 JSON，可清空。最多保留 500 帧。 |
| **导出聊天记录** | `导出` 按钮：`#messages` 里有 me/them/sys 全文和译文 → 下载 `twostrangers-chat-YYYYMMDD-HHmmss.json`。 |
| **图片发送** | `图片` 按钮 → 选图（≤8MB）→ 后台 POST 到免费图床 `https://pomf.lain.la/upload.php`（字段 `files[]`）→ 返回 `https://pomf2.lain.la/f/xxx.png` → 把链接插进输入框，按 Enter 发送。 |
| **出口切换** | popup「出口（仅 twostrangers.social）」：填 名称/类型(http,https,socks5)/主机/端口 → 添加并应用 → 生成 PAC 只让 twostrangers.social 走这条代理（`chrome.proxy`，scope regular），其余直连。**应用后刷新页面重连**，对方看到的国家就是新出口的国家。`恢复直连` 清掉。 |
| **拟人打字** | popup 开关。开启后发送时把译文逐字敲进输入框（30–90ms/字，标点多停 150–400ms，长文本按约 3 秒摊薄），再提交。 |
| **回复候选** | `候选` 按钮：取最后一条对方消息 → 后台调本机 magpie（现有 baseUrl/model）→ 3 条中文候选 chip → 点一条填进输入框，再按 Enter 走正常翻译发送。 |

新文件：`tsx-core.js`（纯函数，可在 Node 单测）、`ws-hook.js`（MAIN world 抓包）、`hud.js`（isolated world 的 HUD/面板/导出/发图/候选）。
新增权限：`proxy`；新增 host：`pomf.lain.la` / `pomf2.lain.la`。

### 0.2.0 自测

```sh
node --check tsx-core.js && node --check ws-hook.js && node --check hud.js
node --test tests/translation.test.cjs tests/tsx.test.cjs   # 31/31
```

- `tests/tsx.test.cjs`：国旗、`data-peer` 解析、ticket 到期、WS 帧提取、PAC 生成/出口描述、导出文档、manifest 0.2.0 检查、popup 控件检查、background `uploadImage`/`suggest`。
- 图床实测（curl 经 7892）：`POST https://pomf.lain.la/upload.php` 字段 `files[]` → `{"success":true,"files":[{"url":"https://pomf2.lain.la/f/…png"}]}`，直链 200 image/png。

### 0.2.1 链接发送（绕过 contact-filter）

TwoStrangers 的 `shared/contact-filter.js` 会**硬拦所有链接**（`scheme://`、`www.`、裸域名、带路径的域名…），
命中时站点提示「这看起来像链接…无法传送链接」并往 hub 报 `cb` 帧（hub 侧也按同一份规则拦）。

插件里开了「链接自动改写」（popup 开关，默认开）后，发送前会把链接改写成**过得了 filter、人还能看懂**的写法：

| 原样（被拦） | 改写后（能发） |
| --- | --- |
| `https://example.com` | `https: //example 。 com` |
| `https://example.com/a?x=1#h` | `https: //example 。 com/a?x=1#h` |
| `example.com` | `example 。 com` |
| `www.example.com` | `www 。 example 。 com` |

- 做法：`://` → `: //`（断掉 scheme 正则）；域名里的 `.` → ` 。 `（全角句号前后带空格，`normalize()` 不会把它转回 `.`）。路径、查询串原样保留。
- 只改「链接 token」，其余文字不动；纯英文链接消息也会被插件拦截改写（以前只有含中文才会走插件）。
- 中文 + 链接的消息：先谷歌翻译，再改写链接，然后发。
- 改完 toast「链接已改写后发送（防拦截）」。

实现在 `tsx-core.js` 的 `fixLinks()`；测试 `tests/tsx.test.cjs` 用**原版 contact-filter**（`tests/fixtures/contact-filter.mjs`）验证：改前 `findHard` 命中、改后为 null。
