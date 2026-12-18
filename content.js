(() => {
  'use strict';

  const containerSelector = '#messages.messages';
  const peerSelector = '.msg.msg--them';
  const inputSelector = 'textarea#messageInput.composer__input';
  const excluded = '.msg--me, .msg--sys, .msg--match, .msg--end, .msg--card';
  const boundary = '.msg--match, .msg--end';
  const translations = new WeakMap();
  const settings = { incoming: false, outgoing: false, outLock: '', humanTyping: false, linkFix: true };
  let container = null;
  let match = null;
  let peer = null;
  let busy = false;
  let resubmitting = null;
  let toastTimer;
  let notice;

  function hasChinese(text) {
    return /[一-鿿]/.test(text);
  }

  function shouldTranslate(text) {
    if (text.length > 1000 || /^ok$/i.test(text) || [...text].length < 2) return false;
    // 除去汉字后仍有字母，说明包含假名、韩文、拉丁字母或其他文字。
    return /\p{L}/u.test(text.replace(/\p{Script=Han}/gu, ''));
  }

  function targetLanguage(lang) {
    return /^[a-z]{2,3}$/.test(lang) && lang !== 'zh' && lang !== 'und' ? lang : 'en';
  }

  function toast(message) {
    clearTimeout(toastTimer);
    notice?.remove();
    notice = document.createElement('div');
    notice.className = 'tsx-toast';
    notice.setAttribute('role', 'status');
    notice.textContent = message;
    document.body.append(notice);
    toastTimer = setTimeout(() => notice.remove(), 2000);
  }

  async function request(message) {
    const reply = await chrome.runtime.sendMessage(message);
    if (!reply?.ok) throw new Error(reply?.error || '翻译服务未响应');
    return reply;
  }

  function showTranslation(node, record) {
    if (!settings.incoming || !record.text || !container?.contains(node) ||
        translations.get(node) !== record || node.querySelector('.tsx-tr')) return;
    if (record.text.replace(/\s/g, '') === record.source.replace(/\s/g, '')) return;
    const line = document.createElement('div');
    line.className = 'tsx-tr';
    line.dataset.tsx = '1';
    line.dir = 'auto';
    line.textContent = record.text;
    node.append(line);
  }

  function receive(node) {
    if (node.matches(excluded)) return null;
    if (node.dataset.tsx) return translations.get(node);
    node.querySelector(':scope > .tsx-tr[data-tsx]')?.remove();
    const source = node.innerText.trim();
    node.dataset.tsx = '1';
    if (!shouldTranslate(source)) return null;
    const record = { source, lang: '', text: '' };
    translations.set(node, record);
    request({ type: 'incoming', text: source }).then(reply => {
      record.lang = reply.lang;
      record.text = reply.text;
      showTranslation(node, record);
    }).catch(() => {
      // 下一次重新打开开关时可以重试，避免异常时每次 DOM 更新都请求。
      record.failed = true;
    });
    return record;
  }

  function scan() {
    peer = null;
    match = null;
    if (!container) return;
    for (const node of container.querySelectorAll(`${peerSelector}, ${boundary}`)) {
      if (node.matches(boundary)) {
        match = node;
        peer = null;
      } else if (settings.incoming) {
        // 以消息在页面中的顺序为准，较早的请求后返回也不会覆盖新语言。
        const record = receive(node);
        if (record) peer = record;
      }
    }
  }

  const messagesObserver = new MutationObserver(changes => {
    let changed = false;
    for (const change of changes) {
      const target = change.target.nodeType === 1 ? change.target : change.target.parentElement;
      if (target?.closest('.tsx-tr')) continue;
      if (change.type === 'childList' && [...change.addedNodes, ...change.removedNodes]
          .every(node => node.nodeType === 1 && node.matches('.tsx-tr'))) continue;
      // 站点可能先追加空气泡，再填充文本，或原地更新旧气泡。
      const node = target?.closest(peerSelector);
      if (node) {
        delete node.dataset.tsx;
        translations.delete(node);
      }
      changed = true;
    }
    if (changed) scan();
  });

  function findContainer() {
    const next = document.querySelector(containerSelector);
    if (next === container) return;
    messagesObserver.disconnect();
    container = next;
    if (container) messagesObserver.observe(container, { childList: true, subtree: true, characterData: true });
    scan();
  }

  function updateSettings(next) {
    const previous = settings.incoming;
    Object.assign(settings, next);
    if (!container || previous === settings.incoming) return;
    for (const node of container.querySelectorAll(peerSelector)) {
      const record = translations.get(node);
      if (!settings.incoming) node.querySelector(':scope > .tsx-tr[data-tsx]')?.remove();
      else if (record?.failed) delete node.dataset.tsx;
      else if (record) showTranslation(node, record);
    }
    scan();
  }

  // composer.js 的键盘发送直接调用 handleSubmit(null)，不会触发表单 submit。
  function enterSends(event) {
    return event.key === 'Enter' && !event.isComposing && event.keyCode !== 229 &&
      !event.shiftKey && !event.altKey && (event.ctrlKey || event.metaKey ||
        window.matchMedia('(hover: hover) and (pointer: fine)').matches);
  }

  function onKeydown(event) {
    const input = event.target;
    if (!input.matches?.(inputSelector) || !enterSends(event)) return;
    return translateAndSend(event, input);
  }

  function onSubmit(event) {
    const form = event.target;
    if (form === resubmitting) return;
    const input = form.querySelector?.(inputSelector);
    if (!input || input.form !== form) return;
    return translateAndSend(event, input);
  }

  function sleep(ms) {
    return new Promise(resolve => setTimeout(resolve, ms));
  }

  // 拟人打字：逐字写进输入框，每字 30–90ms，标点后多停 150–400ms。
  // 长文本按总时长约 3 秒摊薄，避免 1000 字要等一分钟。
  async function typeHumanly(input, text) {
    const chars = [...text];
    const budget = 3000;
    const base = Math.max(12, Math.min(70, budget / Math.max(1, chars.length)));
    let built = '';
    for (const ch of chars) {
      built += ch;
      input.value = built;
      input.dispatchEvent(new Event('input', { bubbles: true }));
      let delay = base * (0.6 + Math.random() * 0.7);
      if (/[，。！？、；：,.!?;:\n]/.test(ch)) delay += 150 + Math.random() * 250;
      await sleep(delay);
    }
    return built;
  }

  async function translateAndSend(event, input) {
    const form = input.form;
    const original = input.value;
    const zh = hasChinese(original);
    const pure = globalThis.TSXPure;
    const fixedOriginal = settings.linkFix && pure ? pure.fixLinks(original) : original;
    const doTranslate = settings.outgoing && zh;
    const linkOnly = !doTranslate && fixedOriginal !== original;
    if (!form || (!doTranslate && !linkOnly)) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    if (busy) return;

    busy = true;
    const chat = container;
    const startMatch = match;
    const startPeer = match?.dataset.peer;
    const startLock = settings.outLock;
    const to = settings.outLock || targetLanguage(peer?.lang);
    let text = original;
    let failed = false;
    let linkFixed = false;
    try {
      if (doTranslate) {
        try {
          const reply = await request({ type: 'outgoing', text: original, to });
          if (!reply.text || reply.text.length > 1000) throw new Error('译文长度异常');
          text = reply.text;
        } catch {
          failed = true;
        }
      }
      // 链接会被站点的 contact-filter 硬拦；把 URL 改写成能通过的形式再发。
      if (settings.linkFix && pure) {
        const fixedText = pure.fixLinks(text);
        if (fixedText !== text) {
          text = fixedText;
          linkFixed = true;
        }
      }
      // 等待期间切换会话、编辑草稿或更改设置时，旧请求不能改写或发送当前输入。
      if (!form.isConnected || !input.isConnected || input.form !== form || input.value !== original ||
          chat !== container || startMatch !== match || startPeer !== match?.dataset.peer ||
          startLock !== settings.outLock || (doTranslate && !settings.outgoing)) {
        toast('输入、设置或会话已变更，未自动发送');
        return;
      }
      if (text !== original) {
        if (settings.humanTyping) {
          await typeHumanly(input, text);
          if (!form.isConnected || !input.isConnected || input.value !== text || (doTranslate && !settings.outgoing)) {
            toast('输入或会话已变更，未自动发送');
            return;
          }
        } else {
          input.value = text;
          input.dispatchEvent(new Event('input', { bubbles: true }));
        }
      }
      resubmitting = form;
      form.requestSubmit();
      if (failed) toast('翻译失败，已提交中文原文');
      else if (zh && text !== original) {
        const name = new Intl.DisplayNames(['zh-CN'], { type: 'language' }).of(to);
        toast(linkFixed ? `已译为${name} · 链接已改写` : `已译为${name}`);
      } else if (linkFixed) toast('链接已改写后发送（防拦截）');
    } finally {
      resubmitting = null;
      busy = false;
    }
  }

  document.addEventListener('keydown', onKeydown, true);
  document.addEventListener('submit', onSubmit, true);
  new MutationObserver(findContainer).observe(document, { childList: true, subtree: true });
  findContainer();
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== 'local') return;
    const next = {};
    for (const key of ['incoming', 'outgoing', 'outLock', 'humanTyping', 'linkFix']) {
      if (changes[key]) {
        const fallback = key === 'outLock' ? '' : key !== 'humanTyping';
        next[key] = changes[key].newValue ?? fallback;
      }
    }
    updateSettings(next);
  });
  chrome.storage.local.get({ incoming: true, outgoing: true, outLock: '', humanTyping: false, linkFix: true }).then(updateSettings);
})();
