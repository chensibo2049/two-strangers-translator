# TwoStrangers 翻译

[![License: MIT](https://img.shields.io/badge/License-MIT-3ddc97?style=flat-square)](LICENSE)
[![Manifest V3](https://img.shields.io/badge/Chrome%20%2F%20Edge-Manifest%20V3-1a73e8?style=flat-square)](manifest.json)
[![Version](https://img.shields.io/badge/version-0.3.0-0f1720?style=flat-square)](CHANGELOG.md)

![TwoStrangers 翻译扩展横幅](docs/banner.png)

[English README](README.md) · [安装方法](#安装) · [隐私说明](#隐私)

Chrome / Edge（Manifest V3）扩展，适配 [TwoStrangers](https://twostrangers.social/) 的聊天页。

- **对方消息**：原文保留，下方追加简体中文译文。
- **自己发消息**：输入中文自动译成对方的语言再发送；也可以在弹窗把发送语言锁定为 16 种语言之一。
- **链接改写**：站点会拦链接，插件自动把链接改成能发出去、人还能看懂的写法。
- **测试外设**：页内 HUD、WS 协议监视器、聊天导出、图床发图、出口切换、拟人打字。

只用谷歌翻译。不需要 API key，不需要账号，没有埋点。

![聊天效果图](docs/preview-chat.png)

<sub>聊天效果图为示意 mock；下方弹窗截图由扩展自己的 `popup.html` 渲染。</sub>

![扩展弹窗](docs/preview-popup.png)

## 安装

1. 打开 `chrome://extensions`（或 `edge://extensions`），开启「开发者模式」。
2. 点「加载已解压的扩展程序」，选择本 README 所在文件夹（直接包含 `manifest.json` 的这一层）。
3. 在扩展菜单中打开「TwoStrangers 翻译」，调整开关和发送语言；点「测试连接」会用谷歌翻译发一句固定的英文问候语。
4. 刷新已打开的 TwoStrangers 聊天页。

无需安装依赖或构建。

## 功能

| 功能 | 说明 |
|---|---|
| 接收消息翻译 | 只翻 `#messages.messages` 内的 `.msg.msg--them`；跳过自己的消息、系统消息、匹配/结束/卡片消息，以及纯数字、表情、单字符、`ok` 和超过 1000 字符的内容。原文下方显示译文。 |
| 发送消息翻译 | 只处理主输入框 `textarea#messageInput.composer__input`。输入含汉字时先翻译再发送；键盘发送在 `keydown` 捕获阶段拦截，点击发送在 `submit` 捕获阶段拦截，等待期间重复操作只提交一次。 |
| 发送语言 | 默认「自动」：跟随对方最近一条被翻译消息的语言；无法识别时用英语。可在弹窗锁定 `en ja ko zh es fr de ru ar th vi id pt it tr hi` 之一，即时生效。 |
| 开关 | 接收消息、发送消息、页内 HUD、拟人打字、链接自动改写。改动即时生效。 |
| 链接自动改写 | `https://example.com` → `https: //example 。 com`。绕过站点的 contact-filter，路径和查询串保留。 |
| 页内 HUD / 协议监视器 | 左下角 `TSX` 胶囊：我的国家 / 对方国家 / 房间 / ticket 倒计时 / 消息计数；`协议` 打开 WS 帧抽屉。 |
| 导出聊天记录 | 下载当前聊天（me / them / sys 全文与译文）为 JSON。 |
| 图片发送 | 选图（≤ 8 MB）→ 上传到 `pomf.lain.la` → 返回直链 → 插进输入框发送。 |
| 出口切换 | 给 `twostrangers.social` 单独生成 PAC 走指定代理（`chrome.proxy`，scope regular），其它网站直连；应用后刷新页面重连。 |
| 拟人打字 | 发送前把译文逐字敲进输入框（30–90ms/字，标点与长文本有调整），再提交。 |

## 隐私

- 翻译请求由扩展后台发往 `https://translate.googleapis.com/translate_a/single`（`client=gtx`、`sl=auto`、`dt=t`、`tl`、`q`），超时 6 秒。待译文本会经由 HTTPS 发给 Google。
- 图片发送会把选中的图片上传到 `pomf.lain.la`，并把返回的链接放进输入框。
- 设置保存在 `chrome.storage.local`。没有分析、没有账号、没有埋点。
- 不想把消息发给 Google，就在弹窗里先关掉翻译。

## 已知限制

- 按 TwoStrangers v96 的 DOM 编写；站点改类名 / 输入框 / 提交逻辑后可能要重新适配。
- 谷歌免费接口可能限流或改格式。
- 语言识别来自谷歌响应，短句和混合语言可能判断不准。
- 机器翻译的水平，聊天够用，正式用途另说。
- 出口切换只影响 `twostrangers.social`（PAC，`chrome.proxy`）。

## 目录

```
manifest.json          MV3 清单（版本 0.3.0）
background.js          service worker：谷歌翻译、图片上传、设置
content.js             聊天页钩子：收发翻译、链接改写
tsx-core.js            纯函数（链接改写、PAC、导出、解析），可单测
hud.js                 页内 HUD、协议监视、导出/图片按钮
ws-hook.js             MAIN world 的 WebSocket 包装
popup.html / popup.js  设置弹窗
content.css            注入样式
icons/                 图标
tests/                 离线单测（node --test）
docs/                  README 用截图
```

## 自测

Node.js v23.11.0。在本目录运行：

```sh
node --check background.js content.js tsx-core.js hud.js ws-hook.js popup.js
node --test tests/translation.test.cjs tests/tsx.test.cjs
```

离线单测用 Node 自带 test runner，stub 掉 `fetch` 与 `chrome`，不碰网络。

## License

[MIT](LICENSE)
