// TwoStrangers 外设 0.2.0：isolated world。WS 抓包状态、页内 HUD、协议监视器、
// 对方资料卡、聊天导出、图片上传、回复候选。全部 UI 放在 Shadow DOM 内，避免被站点样式污染。
(function () {
  'use strict';

  const core = globalThis.TSXPure;
  if (!core) return;
  const {
    countryToFlag,
    parsePeer,
    parseTicketExpiry,
    formatCountdown,
    extractFrame,
    peerFromMatched,
    buildExportDocument,
    exportFilename
  } = core;

  const HOST_ID = 'tsx-hud-host';
  const MAX_FRAMES = 500;
  const MONITOR_LIMIT = 200;
  const MAX_IMAGE_BYTES = 8 * 1024 * 1024;

  const state = {
    hud: true,
    wsUrl: '',
    room: 'glb',
    connected: false,
    everConnected: false,
    myCountry: null,
    peerLang: '',
    matched: null,
    onlineCount: null,
    helloFeatures: null,
    protoVersion: null,
    wsTicketExpiry: null,
    inCount: 0,
    outCount: 0,
    outTimes: [],
    frames: [],
    frameTotal: 0,
    nextFrameId: 1,
    expanded: false,
    monitorOpen: false,
    profileOpen: false,
    suggestBusy: false,
    lastPeerText: ''
  };

  let host = null;
  let shadow = null;
  let refs = null;
  let toastTimer = null;
  let tickTimer = null;
  let booted = false;

  // ---------- 小工具 ----------

  function el(tag, props = {}, children = []) {
    const node = document.createElement(tag);
    for (const [key, value] of Object.entries(props)) {
      if (key === 'class') node.className = value;
      else if (key === 'text') node.textContent = value;
      else if (key === 'hidden') node.hidden = Boolean(value);
      else if (key.startsWith('on') && typeof value === 'function') {
        node.addEventListener(key.slice(2).toLowerCase(), value);
      } else if (key === 'dataset') Object.assign(node.dataset, value);
      else node.setAttribute(key, value);
    }
    for (const child of [].concat(children)) {
      if (child == null) continue;
      node.append(child);
    }
    return node;
  }

  function pad(n, width = 2) {
    return String(n).padStart(width, '0');
  }

  function formatTime(ts) {
    const d = new Date(ts);
    return `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}.${pad(d.getMilliseconds(), 3)}`;
  }

  function previewOf(text) {
    const s = String(text == null ? '' : text).replace(/\s+/g, ' ').trim();
    return s.length > 120 ? `${s.slice(0, 120)}…` : s;
  }

  function formatFeatures(features) {
    if (features == null) return '—';
    if (Array.isArray(features)) return features.length ? features.join(', ') : '[]';
    if (typeof features === 'object') {
      try { return JSON.stringify(features); } catch { return '—'; }
    }
    return String(features);
  }

  function connLabel() {
    if (state.connected) return '已连接';
    return state.everConnected ? '断开' : '未连接';
  }

  function formatMyCountry(country) {
    if (!country) return '—';
    const flag = countryToFlag(country.code);
    const label = country.code || country.name || '';
    return [flag, label].filter(Boolean).join(' ') || '—';
  }

  function formatPeer(peer) {
    if (!peer) return '—';
    const name = peer.name || '';
    const flag = peer.flag || '';
    if (!name && !flag) return '—';
    return `${flag ? `${flag} ` : ''}${name || '未知'}`;
  }

  // ---------- 状态读取（DOM / sessionStorage / 消息通道） ----------

  function currentPeer() {
    try {
      const nodes = document.querySelectorAll('.msg--match[data-peer]');
      for (let i = nodes.length - 1; i >= 0; i--) {
        const parsed = parsePeer(nodes[i].getAttribute('data-peer'));
        if (parsed) return parsed;
      }
    } catch {
      // 忽略
    }
    return peerFromMatched(state.matched) || null;
  }

  function readSessionTicket() {
    try {
      const raw = sessionStorage.getItem('ts.ticket');
      if (!raw) return null;
      const parsed = JSON.parse(raw);
      return parseTicketExpiry(parsed && typeof parsed.t === 'string' ? parsed.t : '');
    } catch {
      return null;
    }
  }

  function currentTicketExpiry() {
    const candidates = [readSessionTicket(), state.wsTicketExpiry].filter(v => typeof v === 'number');
    if (!candidates.length) return null;
    return Math.max(...candidates);
  }

  function readPeerLang() {
    try {
      if (typeof window.__tsxPeerLang === 'string') return window.__tsxPeerLang;
    } catch {
      // 忽略
    }
    return state.peerLang;
  }

  function pruneOutTimes(now = Date.now()) {
    const cutoff = now - 60000;
    while (state.outTimes.length && state.outTimes[0] < cutoff) state.outTimes.shift();
  }

  // ---------- WS 抓包消息 ----------

  function handleWsOpen(url) {
    state.wsUrl = url;
    state.connected = true;
    state.everConnected = true;
    let params = null;
    try {
      const base = typeof location !== 'undefined' && location.href ? location.href : undefined;
      params = new URL(url, base).searchParams;
    } catch {
      params = null;
    }
    if (params) {
      const ticket = params.get('ticket');
      state.wsTicketExpiry = ticket ? parseTicketExpiry(ticket) : null;
      state.room = params.get('r') || 'glb';
    } else {
      state.wsTicketExpiry = null;
      state.room = 'glb';
    }
    afterChange();
  }

  function handleWsFrame(dir, raw) {
    const text = typeof raw === 'string' ? raw : String(raw == null ? '' : raw);
    const info = extractFrame(text);
    const frame = {
      id: state.nextFrameId++,
      ts: Date.now(),
      dir,
      text,
      type: info.type,
      expanded: false
    };
    state.frames.push(frame);
    if (state.frames.length > MAX_FRAMES) state.frames.shift();
    state.frameTotal += 1;

    if (info.parsed) {
      const fields = info.fields;
      if (dir === 'in') {
        if ('helloFeatures' in fields) state.helloFeatures = fields.helloFeatures;
        if ('protoVersion' in fields) state.protoVersion = fields.protoVersion;
        if ('myCountry' in fields && fields.myCountry) state.myCountry = fields.myCountry;
        if ('matched' in fields) state.matched = fields.matched;
        if ('onlineCount' in fields) state.onlineCount = fields.onlineCount;
        if (fields.msg) {
          state.inCount += 1;
          state.lastPeerText = fields.msg.text || state.lastPeerText;
        }
      } else if (dir === 'out' && fields.msg) {
        state.outCount += 1;
        state.outTimes.push(frame.ts);
      }
    }
    afterChange();
  }

  function handleHookMessage(message) {
    switch (message.kind) {
      case 'open':
        handleWsOpen(String(message.url || ''));
        break;
      case 'in':
        handleWsFrame('in', message.data);
        break;
      case 'out':
        handleWsFrame('out', message.data);
        break;
      case 'close':
        state.connected = false;
        afterChange();
        break;
      default:
        break;
    }
  }

  function onWindowMessage(event) {
    if (event.source !== window) return;
    const data = event.data;
    if (!data || typeof data !== 'object') return;
    if (data.__tsx === 'hook-ready') {
      try { window.postMessage({ __tsx: 'hud-ready' }, '*'); } catch { /* 忽略 */ }
      return;
    }
    if (data.__tsx !== 'ws') return;
    handleHookMessage(data);
  }

  function onPeerLangEvent(event) {
    state.peerLang = typeof event.detail === 'string' ? event.detail : '';
    if (refs && state.profileOpen) renderProfile();
  }

  window.addEventListener('message', onWindowMessage);
  document.addEventListener('tsx-peer-lang', onPeerLangEvent);
  try { window.postMessage({ __tsx: 'hud-ready' }, '*'); } catch { /* 忽略 */ }

  // ---------- 设置 ----------

  try {
    chrome.storage.local.get({ hud: true }).then((stored) => {
      state.hud = stored.hud !== false;
      if (refs) renderHud();
    }).catch(() => {});
    chrome.storage.onChanged.addListener((changes, area) => {
      if (area !== 'local' || !changes.hud) return;
      state.hud = changes.hud.newValue !== false;
      if (refs) renderHud();
    });
  } catch {
    // 测试环境无 storage
  }

  // ---------- Shadow DOM CSS ----------

  const CSS = `
[hidden] { display: none !important; }
* { box-sizing: border-box; }
.pill-wrap { display: flex; align-items: center; }
.pill {
  pointer-events: auto; display: inline-flex; align-items: center; gap: 5px;
  border: 1px solid rgba(255,255,255,.16); border-radius: 999px;
  padding: 6px 12px; background: #18243b; color: #f2f7ff;
  font: 600 12px/1.2 system-ui, -apple-system, "PingFang SC", "Microsoft YaHei", sans-serif;
  cursor: pointer; box-shadow: 0 2px 10px rgba(0,0,0,.28);
}
.pill:hover { background: #22324f; }
.red-dot { width: 7px; height: 7px; border-radius: 50%; background: #ff5b5b; display: inline-block; }
.bar {
  display: flex; flex-wrap: wrap; align-items: center; gap: 3px 6px;
  max-width: min(820px, calc(100vw - 24px)); padding: 6px 8px;
  border-radius: 14px; background: rgba(24, 36, 59, .95); color: #eef4fb;
  font: 12px/1.4 system-ui, -apple-system, "PingFang SC", "Microsoft YaHei", sans-serif;
  box-shadow: 0 4px 18px rgba(0,0,0,.32); pointer-events: auto;
}
.bar .pill { padding: 4px 8px; font-size: 11px; box-shadow: none; }
.seg { white-space: nowrap; }
.sep { opacity: .45; }
.peer-btn {
  pointer-events: auto; border: 1px solid rgba(255,255,255,.1); background: rgba(255,255,255,.08);
  color: inherit; border-radius: 8px; padding: 2px 6px;
  font: inherit; cursor: pointer; white-space: nowrap;
}
.peer-btn:hover { background: rgba(255,255,255,.16); }
.conn.on { color: #57e39a; }
.conn.off { color: #ff8b8b; }
.conn.idle { color: #9fb0c3; }
.acts { display: inline-flex; gap: 4px; margin-left: 2px; }
.act {
  pointer-events: auto; border: 1px solid rgba(255,255,255,.16); background: rgba(255,255,255,.08);
  color: #eef4fb; border-radius: 7px; padding: 3px 7px; font: inherit; cursor: pointer;
}
.act:hover { background: rgba(255,255,255,.18); }
.act:disabled { opacity: .5; cursor: default; }
.toast {
  position: fixed; left: 50%; bottom: 92px; transform: translateX(-50%);
  background: rgba(17,26,42,.96); color: #f2f7ff; border: 1px solid rgba(255,255,255,.14);
  padding: 7px 12px; border-radius: 10px; font: 12px/1.4 system-ui, -apple-system, "PingFang SC", sans-serif;
  box-shadow: 0 4px 16px rgba(0,0,0,.35); pointer-events: none; z-index: 2147483005;
  max-width: min(560px, calc(100vw - 32px));
}
.profile {
  position: absolute; left: 0; bottom: calc(100% + 8px);
  width: min(380px, calc(100vw - 24px)); max-height: 60vh; overflow: auto;
  background: #172338; color: #e9f1fb; border: 1px solid rgba(255,255,255,.14);
  border-radius: 12px; padding: 10px 12px; pointer-events: auto;
  box-shadow: 0 8px 28px rgba(0,0,0,.42);
  font: 12px/1.5 system-ui, -apple-system, "PingFang SC", "Microsoft YaHei", sans-serif;
}
.profile-head { display: flex; align-items: center; justify-content: space-between; margin-bottom: 6px; }
.profile-title { display: flex; align-items: center; gap: 8px; font-weight: 600; font-size: 14px; }
.profile-flag { font-size: 20px; line-height: 1; }
.profile-row { margin: 4px 0; color: #c8d5e6; }
.profile-json {
  margin: 6px 0 0; padding: 8px; background: rgba(0,0,0,.28); border-radius: 8px;
  white-space: pre-wrap; word-break: break-all; max-height: 220px; overflow: auto;
  font: 11px/1.45 ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; color: #cfe0f3;
}
.chips {
  position: absolute; left: 0; bottom: calc(100% + 8px);
  display: flex; flex-wrap: wrap; gap: 6px; align-items: flex-start;
  max-width: min(620px, calc(100vw - 24px)); pointer-events: auto;
}
.chip {
  border: 1px solid rgba(255,255,255,.22); background: #f5f8fc; color: #1c2b40;
  border-radius: 14px; padding: 6px 11px; font: 13px/1.35 system-ui, -apple-system, "PingFang SC", sans-serif;
  cursor: pointer; box-shadow: 0 3px 12px rgba(0,0,0,.28); text-align: left; pointer-events: auto;
}
.chip:hover { background: #fff; }
.chips-close {
  border: none; background: #18243b; color: #dbe6f4; border-radius: 50%;
  width: 22px; height: 22px; line-height: 20px; cursor: pointer; font-size: 14px; pointer-events: auto;
}
.drawer {
  position: fixed; top: 0; right: 0; bottom: 0; width: 380px; max-width: 100vw;
  display: flex; flex-direction: column; background: #101826; color: #e6edf5;
  box-shadow: -8px 0 24px rgba(0,0,0,.42); z-index: 2147483001; pointer-events: auto;
  font: 12px/1.45 ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
}
.drawer-top {
  display: flex; align-items: center; justify-content: space-between;
  padding: 10px 12px; border-bottom: 1px solid rgba(255,255,255,.1);
  font: 600 13px/1.3 system-ui, -apple-system, "PingFang SC", sans-serif;
}
.drawer-close {
  border: 1px solid rgba(255,255,255,.16); background: rgba(255,255,255,.08);
  color: #e6edf5; border-radius: 7px; padding: 2px 9px; cursor: pointer; font: inherit;
}
.drawer-stats {
  padding: 6px 12px; color: #9fb0c3; border-bottom: 1px solid rgba(255,255,255,.08);
  word-break: break-all;
}
.drawer-actions {
  display: flex; gap: 6px; padding: 6px 12px; border-bottom: 1px solid rgba(255,255,255,.08);
}
.small-btn {
  border: 1px solid rgba(255,255,255,.16); background: rgba(255,255,255,.08);
  color: #e6edf5; border-radius: 7px; padding: 3px 9px; cursor: pointer;
  font: 12px/1.3 system-ui, -apple-system, "PingFang SC", sans-serif;
}
.small-btn:hover { background: rgba(255,255,255,.18); }
.drawer-list { flex: 1; overflow: auto; padding: 0 10px 16px; overscroll-behavior: contain; }
.mon-row { border-bottom: 1px solid rgba(255,255,255,.07); }
.mon-summary {
  display: flex; gap: 6px; align-items: baseline; padding: 5px 2px; cursor: pointer;
  min-width: 0;
}
.mon-summary:hover { background: rgba(255,255,255,.05); }
.mon-time { color: #7d8da3; flex: none; }
.mon-dir { flex: none; font-weight: 700; }
.mon-dir.out { color: #ffb454; }
.mon-dir.in { color: #5ec8ff; }
.mon-type { color: #b8f28b; flex: none; }
.mon-prev { color: #c7d2de; flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.mon-full {
  white-space: pre-wrap; word-break: break-all; padding: 2px 2px 8px; color: #d7e4f4;
  font-size: 11px; line-height: 1.45; background: rgba(0,0,0,.2); border-radius: 6px;
  margin-bottom: 4px;
}
.drawer-empty { color: #7d8da3; padding: 14px 2px; }
.file-input { display: none; }
`;

  // ---------- UI 构建 ----------

  function buildUI() {
    if (shadow) return;
    host = document.createElement('div');
    host.id = HOST_ID;
    host.style.cssText = 'position:fixed;left:12px;bottom:12px;z-index:2147483000;pointer-events:none;font:12px/1.4 system-ui,sans-serif;';
    shadow = host.attachShadow({ mode: 'open' });
    shadow.append(el('style', { text: CSS }));

    // 收起态胶囊
    const dot = el('span', { class: 'red-dot', hidden: true });
    const pill = el('button', { class: 'pill', type: 'button', title: 'TSX 外设' }, ['TSX', dot]);
    pill.addEventListener('click', () => setExpanded(true));
    const pillWrap = el('div', { class: 'pill-wrap' }, [pill]);

    // 展开态状态条
    const collapseBtn = el('button', { class: 'pill', type: 'button', title: '收起', text: 'TSX' });
    collapseBtn.addEventListener('click', () => setExpanded(false));
    const my = el('span', { class: 'seg', text: '—' });
    const peerBtn = el('button', { class: 'seg peer-btn', type: 'button', text: '对方 —', title: '查看对方资料' });
    peerBtn.addEventListener('click', () => toggleProfile());
    const room = el('span', { class: 'seg', text: 'glb' });
    const ticket = el('span', { class: 'seg', text: '—' });
    const conn = el('span', { class: 'seg conn idle', text: '● 未连接' });
    const counts = el('span', { class: 'seg', text: '↑0↓0' });
    const rate = el('span', { class: 'seg', text: '0条/分' });
    const sep = () => el('span', { class: 'sep', text: '·' });

    const protoBtn = el('button', { class: 'act', type: 'button', text: '协议', title: '打开协议监视器' });
    protoBtn.addEventListener('click', () => toggleMonitor());
    const exportBtn = el('button', { class: 'act', type: 'button', text: '导出', title: '导出聊天记录 JSON' });
    exportBtn.addEventListener('click', () => exportChat());
    const imageBtn = el('button', { class: 'act', type: 'button', text: '图片', title: '上传图片并插入链接' });
    const suggestBtn = el('button', { class: 'act', type: 'button', text: '候选', title: '用本机 magpie 生成回复候选' });
    imageBtn.addEventListener('click', () => triggerImagePicker());
    suggestBtn.addEventListener('click', () => requestSuggestions());

    const bar = el('div', { class: 'bar', hidden: true }, [
      collapseBtn,
      my,
      sep(),
      peerBtn,
      sep(),
      el('span', { class: 'seg' }, ['房间 ', room]),
      sep(),
      el('span', { class: 'seg' }, ['ticket ', ticket]),
      sep(),
      conn,
      sep(),
      counts,
      sep(),
      rate,
      el('span', { class: 'acts' }, [protoBtn, exportBtn, imageBtn, suggestBtn])
    ]);

    // 对方资料卡
    const profileClose = el('button', { class: 'small-btn', type: 'button', text: '关闭' });
    profileClose.addEventListener('click', () => toggleProfile(false));
    const profileBody = el('div', { class: 'profile-body' });
    const profile = el('div', { class: 'profile', hidden: true }, [
      el('div', { class: 'profile-head' }, [
        el('div', { class: 'profile-title', text: '对方资料' }),
        profileClose
      ]),
      profileBody
    ]);

    // 回复候选 chips
    const chips = el('div', { class: 'chips', hidden: true });

    // 协议监视器抽屉
    const drawerClose = el('button', { class: 'drawer-close', type: 'button', text: '×', title: '关闭' });
    drawerClose.addEventListener('click', () => toggleMonitor(false));
    const monStats = el('div', { class: 'drawer-stats', text: '帧 0 · 未连接 · hello —' });
    const monClear = el('button', { class: 'small-btn', type: 'button', text: '清空' });
    monClear.addEventListener('click', () => {
      state.frames = [];
      state.frameTotal = 0;
      renderMonitor();
    });
    const monList = el('div', { class: 'drawer-list' });
    const drawer = el('div', { class: 'drawer', hidden: true }, [
      el('div', { class: 'drawer-top' }, [
        el('div', { text: '协议监视器' }),
        drawerClose
      ]),
      monStats,
      el('div', { class: 'drawer-actions' }, [monClear]),
      monList
    ]);

    // 隐藏文件输入
    const fileInput = el('input', { class: 'file-input', type: 'file', accept: 'image/*' });
    fileInput.addEventListener('change', onFileChange);

    // 轻提示
    const toast = el('div', { class: 'toast', hidden: true });

    shadow.append(pillWrap, bar, profile, chips, drawer, fileInput, toast);
    document.body.append(host);

    refs = {
      pillWrap, dot, bar, my, peerBtn, room, ticket, conn, counts, rate,
      protoBtn, exportBtn, imageBtn, suggestBtn,
      profile, profileBody, chips, drawer, monStats, monList, fileInput, toast
    };
    renderHud();
  }

  function setExpanded(value) {
    state.expanded = value;
    if (!refs) return;
    refs.pillWrap.hidden = value;
    refs.bar.hidden = !value;
    if (!value) {
      state.profileOpen = false;
      refs.profile.hidden = true;
    }
    renderHud();
  }

  function toggleMonitor(force) {
    state.monitorOpen = typeof force === 'boolean' ? force : !state.monitorOpen;
    if (!refs) return;
    refs.drawer.hidden = !state.monitorOpen;
    if (state.monitorOpen) renderMonitor();
  }

  function toggleProfile(force) {
    state.profileOpen = typeof force === 'boolean' ? force : !state.profileOpen;
    if (!refs) return;
    refs.profile.hidden = !state.profileOpen;
    if (state.profileOpen) renderProfile();
  }

  function hudToast(message) {
    if (!refs || !refs.toast) return;
    clearTimeout(toastTimer);
    refs.toast.textContent = message;
    refs.toast.hidden = false;
    toastTimer = setTimeout(() => {
      if (refs && refs.toast) refs.toast.hidden = true;
    }, 2200);
  }

  // ---------- 渲染 ----------

  function renderHud() {
    if (!refs) return;
    host.style.display = state.hud ? '' : 'none';
    if (!state.hud) return;
    refs.pillWrap.hidden = state.expanded;
    refs.bar.hidden = !state.expanded;

    const now = Date.now();
    pruneOutTimes(now);
    state.peerLang = readPeerLang();
    const peer = currentPeer();
    const expiry = currentTicketExpiry();

    refs.my.textContent = formatMyCountry(state.myCountry);
    refs.peerBtn.textContent = `对方 ${formatPeer(peer)}`;
    refs.room.textContent = state.room || 'glb';
    refs.ticket.textContent = expiry == null ? '—' : formatCountdown(expiry, now);

    const connClass = state.connected ? 'on' : (state.everConnected ? 'off' : 'idle');
    refs.conn.className = `seg conn ${connClass}`;
    refs.conn.textContent = `● ${connLabel()}`;
    refs.counts.textContent = `↑${state.outCount}↓${state.inCount}`;
    refs.rate.textContent = `${state.outTimes.length}条/分`;
    refs.dot.hidden = !(state.everConnected && !state.connected);

    if (state.profileOpen) renderProfile();
  }

  function renderProfile() {
    if (!refs || !state.profileOpen) return;
    const peer = currentPeer();
    const body = refs.profileBody;
    body.textContent = '';
    const row = (label, value) => el('div', { class: 'profile-row' }, [`${label}：`, el('span', { text: value })]);
    const head = el('div', { class: 'profile-title' }, [
      el('span', { class: 'profile-flag', text: peer && peer.flag ? peer.flag : '🏳️' }),
      el('span', { text: peer && peer.name ? peer.name : '未知' })
    ]);
    body.append(head);
    body.append(row('国家/地区', peer ? [peer.flag, peer.name].filter(Boolean).join(' ') || '—' : '—'));
    const lang = readPeerLang();
    body.append(row('语言', lang || '未知'));
    if (state.matched) {
      body.append(el('div', { class: 'profile-row', text: 'matched 帧：' }));
      let json = '';
      try { json = JSON.stringify(state.matched, null, 2); } catch { json = String(state.matched); }
      body.append(el('pre', { class: 'profile-json', text: json }));
    } else {
      body.append(el('div', { class: 'profile-row', text: 'matched 帧：尚未收到' }));
    }
  }

  function renderMonitor() {
    if (!refs) return;
    refs.drawer.hidden = !state.monitorOpen;
    if (!state.monitorOpen) return;

    const proto = state.protoVersion != null ? ` · v${state.protoVersion}` : '';
    refs.monStats.textContent = `帧 ${state.frameTotal} · ${connLabel()} · hello ${formatFeatures(state.helloFeatures)}${proto}`;

    const list = refs.monList;
    const atBottom = list.scrollHeight - list.scrollTop - list.clientHeight < 32;
    const prevTop = list.scrollTop;
    list.textContent = '';

    const visible = state.frames.slice(-MONITOR_LIMIT);
    if (!visible.length) {
      list.append(el('div', { class: 'drawer-empty', text: '还没有抓到帧' }));
      return;
    }
    for (const frame of visible) {
      const summary = el('div', { class: 'mon-summary' }, [
        el('span', { class: 'mon-time', text: formatTime(frame.ts) }),
        el('span', { class: `mon-dir ${frame.dir}`, text: frame.dir === 'out' ? '↑' : '↓' }),
        el('span', { class: 'mon-type', text: frame.type || '?' }),
        el('span', { class: 'mon-prev', text: previewOf(frame.text) })
      ]);
      summary.addEventListener('click', () => {
        frame.expanded = !frame.expanded;
        renderMonitor();
      });
      const row = el('div', { class: 'mon-row' }, [summary]);
      if (frame.expanded) {
        row.append(el('div', { class: 'mon-full', text: frame.text }));
      }
      list.append(row);
    }
    list.scrollTop = atBottom ? list.scrollHeight : prevTop;
  }

  function afterChange() {
    renderHud();
    if (state.monitorOpen) renderMonitor();
  }

  function tick() {
    if (!refs) return;
    state.peerLang = readPeerLang();
    renderHud();
  }

  // ---------- 导出聊天记录 ----------

  function textOf(node) {
    if (!node) return '';
    if (typeof node.innerText === 'string' && node.innerText) return node.innerText;
    return typeof node.textContent === 'string' ? node.textContent : '';
  }

  function ownText(node) {
    let text = textOf(node);
    const translation = node.querySelector ? node.querySelector(':scope > .tsx-tr') : null;
    if (translation) {
      const trText = textOf(translation);
      if (trText) {
        if (text.endsWith(trText)) text = text.slice(0, -trText.length);
        else text = text.split(trText).join('');
      }
    }
    return text.trim();
  }

  function collectMessages() {
    const container = document.querySelector('#messages');
    if (!container) return [];
    const out = [];
    for (const node of container.querySelectorAll('.msg')) {
      const cls = node.classList;
      if (!cls) continue;
      if (cls.contains('msg--me')) {
        out.push({ side: 'me', text: ownText(node) });
      } else if (cls.contains('msg--them')) {
        const tr = node.querySelector('.tsx-tr');
        const translation = tr ? textOf(tr).trim() : '';
        out.push({ side: 'them', text: ownText(node), translation: translation || null });
      } else if (cls.contains('msg--sys') || cls.contains('msg--end') || cls.contains('msg--card') || cls.contains('msg--match')) {
        out.push({ side: 'sys', text: ownText(node) });
      }
    }
    return out;
  }

  function exportChat() {
    try {
      const messages = collectMessages();
      const doc = buildExportDocument({
        url: typeof location !== 'undefined' ? location.href : '',
        myCountry: state.myCountry,
        peer: currentPeer(),
        room: state.room || 'glb',
        messages,
        now: new Date()
      });
      const filename = exportFilename(new Date());
      const blob = new Blob([JSON.stringify(doc, null, 2)], { type: 'application/json' });
      const objUrl = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = objUrl;
      a.download = filename;
      a.style.display = 'none';
      document.body.append(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(objUrl), 2000);
      hudToast(`已导出 ${messages.length} 条消息`);
    } catch (error) {
      hudToast(`导出失败：${error && error.message ? error.message : error}`);
    }
  }

  // ---------- 图片上传 ----------

  function readBase64(file) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => {
        const result = String(reader.result || '');
        const comma = result.indexOf(',');
        resolve(comma >= 0 ? result.slice(comma + 1) : result);
      };
      reader.onerror = () => reject(new Error('读取图片失败'));
      reader.readAsDataURL(file);
    });
  }

  function triggerImagePicker() {
    if (!refs || !refs.fileInput) return;
    refs.fileInput.value = '';
    refs.fileInput.click();
  }

  async function onFileChange() {
    const input = refs && refs.fileInput;
    if (!input) return;
    const file = input.files && input.files[0];
    input.value = '';
    if (!file) return;
    if (file.size > MAX_IMAGE_BYTES) {
      hudToast('图片超过 8MB 限制');
      return;
    }
    hudToast('正在上传图片…');
    try {
      const data = await readBase64(file);
      const reply = await chrome.runtime.sendMessage({
        type: 'uploadImage',
        name: file.name || 'image.png',
        mime: file.type || 'application/octet-stream',
        data
      });
      if (!reply || !reply.ok) throw new Error((reply && reply.error) || '上传失败');
      insertImageLink(reply.url);
      hudToast('已插入图片链接，按 Enter 发送');
    } catch (error) {
      hudToast(`图片上传失败：${error && error.message ? error.message : error}`);
    }
  }

  function insertImageLink(url) {
    const input = document.querySelector('textarea#messageInput.composer__input');
    if (!input) {
      hudToast('找不到输入框，链接：' + url);
      return;
    }
    const value = typeof input.value === 'string' ? input.value : '';
    const hasSelection = typeof input.selectionStart === 'number' && typeof input.selectionEnd === 'number';
    const start = hasSelection ? input.selectionStart : value.length;
    const end = hasSelection ? input.selectionEnd : value.length;
    const before = value.slice(0, start);
    const after = value.slice(end);
    const needsSpace = before.length > 0 && !/\s$/.test(before);
    const tailSpace = after.length > 0 && !/^\s/.test(after) ? ' ' : '';
    const insertion = `${needsSpace ? ' ' : ''}${url}${tailSpace}`;
    input.value = before + insertion + after;
    const caret = (before + insertion).length;
    try {
      if (typeof input.setSelectionRange === 'function') input.setSelectionRange(caret, caret);
    } catch { /* 忽略 */ }
    input.dispatchEvent(new Event('input', { bubbles: true }));
    if (typeof input.focus === 'function') input.focus();
  }

  // ---------- 回复候选 ----------

  function hideChips() {
    if (!refs || !refs.chips) return;
    refs.chips.hidden = true;
    refs.chips.textContent = '';
  }

  function showChips(items) {
    if (!refs || !refs.chips) return;
    const box = refs.chips;
    box.textContent = '';
    for (const item of items) {
      const chip = el('button', { class: 'chip', type: 'button', text: item, title: '点击填入输入框' });
      chip.addEventListener('click', () => {
        fillInput(item);
        hideChips();
      });
      box.append(chip);
    }
    const close = el('button', { class: 'chips-close', type: 'button', text: '×', title: '关闭' });
    close.addEventListener('click', hideChips);
    box.append(close);
    box.hidden = false;
  }

  function fillInput(text) {
    const input = document.querySelector('textarea#messageInput.composer__input');
    if (!input) {
      hudToast('找不到输入框');
      return;
    }
    input.value = text;
    try {
      if (typeof input.setSelectionRange === 'function') input.setSelectionRange(text.length, text.length);
    } catch { /* 忽略 */ }
    input.dispatchEvent(new Event('input', { bubbles: true }));
    if (typeof input.focus === 'function') input.focus();
    hudToast('已填入候选，按 Enter 翻译发送');
  }

  async function requestSuggestions() {
    if (state.suggestBusy) return;
    let text = '';
    try {
      const nodes = document.querySelectorAll('#messages .msg.msg--them');
      const last = nodes && nodes.length ? nodes[nodes.length - 1] : null;
      if (last) text = ownText(last);
    } catch {
      text = '';
    }
    if (!text) {
      hudToast('没有可回复的对方消息');
      return;
    }
    state.suggestBusy = true;
    if (refs && refs.suggestBtn) refs.suggestBtn.disabled = true;
    hideChips();
    hudToast('正在生成回复候选…');
    try {
      const reply = await chrome.runtime.sendMessage({ type: 'suggest', text });
      if (!reply || !reply.ok) throw new Error((reply && reply.error) || '后台未响应');
      const items = Array.isArray(reply.items) ? reply.items.filter(x => typeof x === 'string' && x.trim()) : [];
      if (!items.length) throw new Error('没有候选');
      showChips(items.slice(0, 3));
    } catch (error) {
      hudToast(`候选生成失败：${error && error.message ? error.message : error}`);
    } finally {
      state.suggestBusy = false;
      if (refs && refs.suggestBtn) refs.suggestBtn.disabled = false;
    }
  }

  // ---------- 启动 / 清理 ----------

  function bootUI() {
    if (booted || !document.body) return;
    booted = true;
    buildUI();
    renderHud();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', bootUI, { once: true });
  } else {
    bootUI();
  }

  tickTimer = setInterval(tick, 1000);

  function cleanup() {
    if (tickTimer) clearInterval(tickTimer);
    tickTimer = null;
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = null;
    if (host) host.remove();
    host = null;
    shadow = null;
    refs = null;
  }

  window.addEventListener('pagehide', cleanup, { once: true });
  window.addEventListener('unload', cleanup, { once: true });
})();
