// MAIN world：在站点脚本之前包装 window.WebSocket，把 WS 帧通过 window.postMessage 交给 isolated world 的 hud.js。
// 只读旁听，不改站点收发内容。所有 postMessage 第二个参数用 '*'。
(function () {
  'use strict';

  const Native = window.WebSocket;
  if (!Native || Native.__tsx) return;

  const backlog = [];
  let hudReady = false;

  function post(message) {
    try {
      window.postMessage(message, '*');
    } catch {
      // 忽略
    }
  }

  function emit(message) {
    if (hudReady) post(message);
    else {
      backlog.push(message);
      if (backlog.length > 500) backlog.shift();
    }
  }

  // 与 hud.js 握手：hud 就绪后重放建连早期缓存的帧，避免 document_start 竞态丢帧。
  window.addEventListener('message', (event) => {
    if (event.source !== window) return;
    const data = event.data;
    if (!data || data.__tsx !== 'hud-ready') return;
    if (hudReady) return;
    hudReady = true;
    for (const message of backlog.splice(0)) post(message);
  });

  class TSXWebSocket extends Native {
    constructor(url, protocols) {
      if (protocols === undefined) super(url); else super(url, protocols);
      emit({ __tsx: 'ws', kind: 'open', url: String(url) });
      this.addEventListener('message', (e) => {
        emit({ __tsx: 'ws', kind: 'in', data: typeof e.data === 'string' ? e.data : '[binary]' });
      });
      const origSend = this.send.bind(this);
      this.send = (d) => {
        emit({ __tsx: 'ws', kind: 'out', data: typeof d === 'string' ? d : String(d) });
        return origSend(d);
      };
      this.addEventListener('close', (e) => {
        emit({ __tsx: 'ws', kind: 'close', code: e.code, reason: e.reason });
      });
    }
  }

  try {
    TSXWebSocket.__tsx = true;
    Native.__tsx = true;
  } catch {
    // 冻结对象时忽略标记；window.WebSocket 已被替换仍可工作一次
  }
  window.WebSocket = TSXWebSocket;
  post({ __tsx: 'hook-ready' });
})();
