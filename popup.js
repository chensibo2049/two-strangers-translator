'use strict';

const form = document.querySelector('#options');
const fields = form.querySelector('fieldset');
const statusLine = document.querySelector('#status');
const testButton = document.querySelector('#test');
const switches = form.querySelectorAll('[role=switch]');
const engine = document.querySelector('#engine');
const outLock = document.querySelector('#outLock');
const baseUrl = document.querySelector('#baseUrl');
const model = document.querySelector('#model');
let storedOutLock = '';

function report(text, error = false) {
  statusLine.textContent = text;
  statusLine.classList.toggle('error', error);
}

async function send(type) {
  const settings = { engine: engine.value, baseUrl: baseUrl.value, model: model.value, outLock: outLock.value };
  const reply = await chrome.runtime.sendMessage({ type, settings });
  if (!reply?.ok) throw new Error(reply?.error || '后台未响应');
  return reply;
}

function fill(settings) {
  engine.value = settings.engine;
  baseUrl.value = settings.baseUrl;
  model.value = settings.model;
  outLock.value = settings.outLock ?? '';
  storedOutLock = outLock.value;
}

send('settings').then(settings => {
  fill(settings);
  for (const toggle of switches) {
    toggle.checked = settings[toggle.id];
    toggle.addEventListener('change', async () => {
      try {
        await chrome.storage.local.set({ [toggle.id]: toggle.checked });
        report('翻译开关已更新');
      } catch {
        toggle.checked = !toggle.checked;
        report('开关保存失败，请重试', true);
      }
    });
  }
  outLock.addEventListener('change', async () => {
    const value = outLock.value;
    try {
      await chrome.storage.local.set({ outLock: value });
      storedOutLock = value;
      report(value ? '发送语言已更新' : '发送语言已切换为自动');
    } catch {
      outLock.value = storedOutLock;
      report('发送语言保存失败，请重试', true);
    }
  });
  fields.disabled = false;
}).catch(() => report('无法读取设置，请重新打开扩展', true));

form.addEventListener('submit', async event => {
  event.preventDefault();
  try {
    fill(await send('save'));
    report('已保存，后续翻译将使用新配置');
  } catch (error) {
    report(`保存失败 · ${error.message}`, true);
  }
});

testButton.addEventListener('click', async () => {
  if (!form.reportValidity()) return;
  testButton.disabled = true;
  const start = performance.now();
  const elapsed = () => `${((performance.now() - start) / 1000).toFixed(2)} 秒`;
  const selected = engine.value === 'google' ? '谷歌翻译' : '本机 magpie';
  report('正在翻译测试句…');
  try {
    const result = await send('test');
    const label = result.fallback ? '谷歌翻译失败，已用本机 magpie' : `${selected}连接成功`;
    report(`${label} · ${elapsed()} · ${result.text}`);
  } catch (error) {
    report(`测试失败 · ${elapsed()} · ${error.message}`, true);
  } finally {
    testButton.disabled = false;
  }
});

// ---------------------------------------------------------------- 出口切换（chrome.proxy）

const proxyStateEl = document.querySelector('#proxyState');
if (proxyStateEl) {
  const proxyListEl = document.querySelector('#proxyList');
  const pName = document.querySelector('#pName');
  const pType = document.querySelector('#pType');
  const pHost = document.querySelector('#pHost');
  const pPort = document.querySelector('#pPort');
  const pAdd = document.querySelector('#pAdd');
  const pDirect = document.querySelector('#pDirect');
  const pure = globalThis.TSXPure;

  let proxies = [];
  let activeProxyId = '';

  function proxyReport(text, error = false) {
    report(text, error);
  }

  async function refreshProxy() {
    const stored = await chrome.storage.local.get({ proxies: [], activeProxyId: '' });
    proxies = Array.isArray(stored.proxies) ? stored.proxies.filter(p => p && typeof p === 'object') : [];
    activeProxyId = typeof stored.activeProxyId === 'string' ? stored.activeProxyId : '';
    let settings = null;
    try { settings = await chrome.proxy.settings.get({}); } catch { settings = null; }
    proxyStateEl.textContent = pure ? pure.describeProxy(settings, proxies, activeProxyId) : '—';
    renderProxyList();
  }

  function renderProxyList() {
    proxyListEl.textContent = '';
    for (const p of proxies) {
      const row = document.createElement('div');
      row.className = 'row';
      row.style.cursor = 'default';
      row.style.gap = '6px';

      const label = document.createElement('span');
      label.style.cssText = 'font-weight:400;font-size:12px;overflow-wrap:anywhere;flex:1';
      label.textContent = `${p.name || '代理'} · ${p.type} ${p.host}:${p.port}`;

      const useBtn = document.createElement('button');
      useBtn.type = 'button';
      useBtn.style.cssText = 'flex:none;padding:4px 8px;font-size:12px';
      useBtn.textContent = activeProxyId === p.id ? '已用' : '使用';
      useBtn.addEventListener('click', () => {
        applyProxyById(p.id).catch(error => proxyReport(`应用失败 · ${error.message}`, true));
      });

      const delBtn = document.createElement('button');
      delBtn.type = 'button';
      delBtn.style.cssText = 'flex:none;padding:4px 8px;font-size:12px';
      delBtn.textContent = '删除';
      delBtn.addEventListener('click', () => {
        deleteProxy(p.id).catch(error => proxyReport(`删除失败 · ${error.message}`, true));
      });

      row.append(label, useBtn, delBtn);
      proxyListEl.append(row);
    }
  }

  async function applyProxyById(id) {
    const p = proxies.find(x => x.id === id);
    if (!p) throw new Error('找不到该代理');
    if (!pure) throw new Error('缺少 tsx-core.js');
    const pac = pure.buildPac(p.host, p.port, p.type);
    await chrome.proxy.settings.set({ value: { mode: 'pac_script', pacScript: { data: pac } }, scope: 'regular' });
    await chrome.storage.local.set({ activeProxyId: id });
    await refreshProxy();
    proxyReport(`已应用「${p.name || '代理'}」，刷新聊天页后生效`);
  }

  async function applyDirect() {
    await chrome.proxy.settings.clear({ scope: 'regular' });
    await chrome.storage.local.set({ activeProxyId: '' });
    await refreshProxy();
    proxyReport('已恢复直连，刷新聊天页后生效');
  }

  async function deleteProxy(id) {
    proxies = proxies.filter(x => x.id !== id);
    await chrome.storage.local.set({ proxies });
    if (activeProxyId === id) {
      await applyDirect();
      return;
    }
    await refreshProxy();
    proxyReport('已删除代理');
  }

  pAdd.addEventListener('click', async () => {
    try {
      if (!pure) throw new Error('缺少 tsx-core.js');
      const host = pHost.value.trim();
      const port = Number(pPort.value);
      const type = pType.value;
      pure.buildPac(host, port, type);
      const name = pName.value.trim() || `${host}:${port}`;
      const id = typeof crypto !== 'undefined' && crypto.randomUUID ? crypto.randomUUID() : String(Date.now());
      proxies.push({ id, name, type, host, port });
      await chrome.storage.local.set({ proxies });
      pName.value = '';
      pHost.value = '';
      pPort.value = '';
      await applyProxyById(id);
    } catch (error) {
      proxyReport(`添加失败 · ${error.message}`, true);
    }
  });

  pDirect.addEventListener('click', () => {
    applyDirect().catch(error => proxyReport(`恢复直连失败 · ${error.message}`, true));
  });

  refreshProxy().catch(() => proxyReport('读取出口状态失败', true));
}
