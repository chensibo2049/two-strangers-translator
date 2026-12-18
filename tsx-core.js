// TwoStrangers 外设 0.2.0 纯函数核心：不依赖 DOM / chrome，可在 Node 中直接单测。
(function (root) {
  'use strict';

  const FLAG_A = 0x1F1E6;

  // ISO 两位国家代码 → 国旗 emoji（regional indicator symbols）；非法输入返回空串。
  function countryToFlag(code) {
    if (typeof code !== 'string') return '';
    const cc = code.trim().toUpperCase();
    if (!/^[A-Z]{2}$/.test(cc)) return '';
    return String.fromCodePoint(FLAG_A + cc.charCodeAt(0) - 65, FLAG_A + cc.charCodeAt(1) - 65);
  }

  // data-peer 形如 "s:🇸🇦:沙烏地阿拉伯" → {flag, name}
  function parsePeer(raw) {
    if (typeof raw !== 'string') return null;
    const s = raw.trim();
    if (!s) return null;
    const parts = s.split(':');
    if (parts.length >= 3) {
      const flag = parts[1].trim();
      const name = parts.slice(2).join(':').trim();
      if (name) return { flag, name };
    }
    if (parts.length === 2) {
      const a = parts[0].trim();
      const b = parts[1].trim();
      if (!b) return null;
      if (/^[\u{1F1E6}-\u{1F1FF}]{2}$/u.test(a)) return { flag: a, name: b };
      return { flag: '', name: b };
    }
    return null;
  }

  // ticket 形如 "<unix秒>.<id>.<sig>"，返回第一段的 unix 秒；无法解析返回 null。
  function parseTicketExpiry(ticket) {
    if (typeof ticket !== 'string') return null;
    const first = ticket.trim().split('.')[0];
    if (!/^\d+$/.test(first)) return null;
    const n = Number(first);
    return Number.isSafeInteger(n) && n > 0 ? n : null;
  }

  // 剩余时间格式：3h48m / 12m34s / 45s / 已过期。expirySec 为 unix 秒。
  function formatCountdown(expirySec, nowMs = Date.now()) {
    if (typeof expirySec !== 'number' || !Number.isFinite(expirySec)) return '—';
    const remaining = expirySec * 1000 - nowMs;
    if (remaining <= 0) return '已过期';
    const total = Math.floor(remaining / 1000);
    const h = Math.floor(total / 3600);
    const m = Math.floor((total % 3600) / 60);
    const s = total % 60;
    const p2 = n => String(n).padStart(2, '0');
    if (h > 0) return `${h}h${p2(m)}m`;
    if (m > 0) return `${m}m${p2(s)}s`;
    return `${s}s`;
  }

  // 解析 WS 文本帧：返回 { parsed, type, fields }。
  // hello → helloFeatures / protoVersion；country → myCountry={code,name}；
  // matched → matched=整帧；online → onlineCount；msg → msg（仅标记，用于计数）。
  function extractFrame(raw) {
    let frame;
    try {
      frame = JSON.parse(raw);
    } catch {
      return { parsed: false, type: '', fields: {} };
    }
    if (!frame || typeof frame !== 'object' || Array.isArray(frame)) {
      return { parsed: false, type: '', fields: {} };
    }
    const type = typeof frame.t === 'string' ? frame.t : '';
    const fields = {};
    if (type === 'hello') {
      fields.helloFeatures = frame.features ?? frame.f ?? frame.caps ?? null;
      fields.protoVersion = frame.v ?? frame.proto ?? frame.version ?? null;
    } else if (type === 'country') {
      const code = String(frame.code ?? frame.c ?? frame.cc ?? frame.country ?? '').trim().toUpperCase();
      const name = String(frame.name ?? frame.n ?? frame.label ?? '').trim();
      fields.myCountry = (code || name) ? { code, name } : null;
    } else if (type === 'matched') {
      fields.matched = frame;
    } else if (type === 'online') {
      const n = Number(frame.n ?? frame.count ?? frame.online ?? frame.onlineCount ?? 0);
      fields.onlineCount = Number.isFinite(n) ? n : 0;
    } else if (type === 'msg') {
      const text = typeof frame.text === 'string' ? frame.text
        : typeof frame.m === 'string' ? frame.m
          : typeof frame.body === 'string' ? frame.body : '';
      fields.msg = { text };
    }
    return { parsed: true, type, fields };
  }

  // 从 matched 帧尽力提取对方 {flag, name}（字段名未知时容错）。
  function peerFromMatched(matched) {
    if (!matched || typeof matched !== 'object') return null;
    const cand = matched.peer ?? matched.opponent ?? matched.partner ?? matched.country ?? null;
    if (!cand) return null;
    if (typeof cand === 'string') {
      const parsed = parsePeer(cand);
      if (parsed) return parsed;
      const flag = countryToFlag(cand);
      if (flag) return { flag, name: String(matched.countryName ?? matched.country_name ?? cand) };
      return { flag: '', name: cand.trim() || cand };
    }
    if (typeof cand === 'object') {
      const code = cand.code ?? cand.cc ?? cand.countryCode ?? cand.country_code ?? '';
      const flag = cand.flag || countryToFlag(code) || '';
      const name = cand.name ?? cand.countryName ?? cand.country_name ?? cand.country ?? '';
      if (flag || name) return { flag: String(flag), name: String(name) };
    }
    return null;
  }

  // 生成 PAC：只让 twostrangers.social 走代理，其余直连。http/https → PROXY，socks5 → SOCKS5。
  function buildPac(host, port, type) {
    const h = String(host ?? '').trim();
    const p = Number(port);
    const t = String(type ?? '').trim().toLowerCase();
    if (!/^[A-Za-z0-9.\-:\[\]]+$/.test(h)) throw new Error('代理主机格式无效');
    if (!Number.isInteger(p) || p < 1 || p > 65535) throw new Error('代理端口无效');
    if (!['http', 'https', 'socks5'].includes(t)) throw new Error('代理类型无效');
    const directive = t === 'socks5' ? 'SOCKS5' : 'PROXY';
    return [
      'function FindProxyForURL(url, host) {',
      `  if (dnsDomainIs(host, 'twostrangers.social')) return '${directive} ${h}:${p}';`,
      "  return 'DIRECT';",
      '}'
    ].join('\n');
  }

  // 根据 chrome.proxy.settings.get 的返回值判断当前出口名称。
  function describeProxy(settings, proxies, activeProxyId) {
    const value = settings && settings.value ? settings.value : settings;
    const mode = value && value.mode;
    if (mode !== 'pac_script') return '直连';
    const data = (value.pacScript && value.pacScript.data) || '';
    const list = Array.isArray(proxies) ? proxies : [];
    for (const p of list) {
      try {
        if (buildPac(p.host, p.port, p.type) === data) return p.name || '代理';
      } catch {
        // 忽略非法条目
      }
    }
    const active = list.find(p => p.id === activeProxyId);
    return active ? (active.name || '代理') : '自定义 PAC';
  }

  // 导出聊天记录结构（不含 DOM 读取）。
  function buildExportDocument(options = {}) {
    const { url = '', myCountry = null, peer = null, room = '', messages = [], now = new Date() } = options;
    const date = new Date(now);
    return {
      exportedAt: date.toISOString(),
      url,
      myCountry: myCountry || null,
      peer: peer || null,
      room: room || '',
      messages: Array.isArray(messages) ? messages : []
    };
  }

  // 导出文件名：twostrangers-chat-YYYYMMDD-HHmmss.json（本地时间）。
  function exportFilename(now = new Date()) {
    const d = new Date(now);
    const p = n => String(n).padStart(2, '0');
    return `twostrangers-chat-${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}.json`;
  }

  // TwoStrangers 的 contact-filter（shared/contact-filter.js）会硬拦链接：
  // scheme://、www.、裸域名（HARD_TLDS）、带路径的域名都算。
  // 改写成 filter 的 normalize 认不出来、但人还能看懂的写法：
  //   https://example.com/a?x=1 → https: //example 。 com/a?x=1
  //   example.com                → example 。 com
  // 手法：:// → ': //'（断掉 scheme 正则）；域名里的 . → ' 。 '（全角句号两边带空格，
  // 不会被 IDEOGRAPHIC_STOP 归一化回 '.'，也不会被当成点）。路径/查询串原样保留。
  function fixLinks(text) {
    if (typeof text !== 'string' || !text) return text;
    const URL_RE = /(?:[a-z][a-z0-9+.-]*:\/\/[^\s]+)|(?:www\.[^\s]+)|(?:(?:[a-z0-9-]+\.)+[a-z]{2,}(?::\d+)?(?:\/[^\s]*)?)/gi;
    return text.replace(URL_RE, (match) => {
      const out = match.replace(/^([a-z][a-z0-9+.-]*):\/\//i, '$1: //');
      const mm = out.match(/^([a-z][a-z0-9+.-]*: \/\/)?(.*)$/i);
      const scheme = (mm && mm[1]) || '';
      const rest = (mm && mm[2]) || '';
      const cut = rest.search(/[\/?#]/);
      const host = cut >= 0 ? rest.slice(0, cut) : rest;
      const tail = cut >= 0 ? rest.slice(cut) : '';
      if (!host.includes('.')) return out;
      return scheme + host.replace(/\./g, ' 。 ') + tail;
    });
  }

  root.TSXPure = Object.freeze({
    countryToFlag,
    parsePeer,
    parseTicketExpiry,
    formatCountdown,
    extractFrame,
    peerFromMatched,
    buildPac,
    describeProxy,
    buildExportDocument,
    exportFilename,
    fixLinks
  });
})(typeof globalThis !== 'undefined' ? globalThis : this);
