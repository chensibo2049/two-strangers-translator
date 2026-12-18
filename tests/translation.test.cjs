'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const source = file => fs.readFileSync(require.resolve(`../${file}`), 'utf8');
const tick = () => new Promise(resolve => setImmediate(resolve));

function worker(respond, settings = {}) {
  let listener;
  const calls = [];
  const chrome = {
    runtime: { onMessage: { addListener: fn => { listener = fn; } } },
    storage: { local: {
      get: async defaults => ({ ...defaults, ...settings }),
      set: async values => Object.assign(settings, values)
    } }
  };
  async function fetch(url, options) {
    const body = options.body && JSON.parse(options.body);
    calls.push({ url, options, body });
    const content = await respond(body, calls.length);
    if (options.method === 'GET') {
      if (content?.status) return { ok: false, status: content.status };
      return { ok: true, json: async () => content };
    }
    return { ok: true, json: async () => ({ choices: [{ message: { content } }] }) };
  }
  vm.runInNewContext(source('background.js'), { chrome, fetch, URL, AbortSignal });
  function send(message) {
    return new Promise(resolve => listener(message, {}, reply => resolve({ ...reply })));
  }
  return { calls, send, settings };
}

const incoming = { type: 'incoming', text: 'hola' };
const outgoing = { type: 'outgoing', text: '你好', to: 'es' };
const spanish = '{"lang":"es","zh":"你好"}';

test('默认谷歌 GET 编码原文，多段译文按顺序拼接并归一化源语言', async () => {
  const { calls, send } = worker(() => [[['你好！\n', 'Halo!\n'], ['今天好吗？', 'Apa kabar?']], null, 'ID-id']);
  const text = 'Halo!\nApa kabar? & + # 你好';
  assert.equal((await send({ type: 'settings' })).engine, 'google');
  const result = await send({ ...incoming, text });
  assert.deepEqual(result, { ok: true, lang: 'id', text: '你好！\n今天好吗？' });
  assert.equal(calls.length, 1);
  const url = new URL(calls[0].url);
  assert.equal(calls[0].options.method, 'GET');
  assert.equal(url.origin + url.pathname, 'https://translate.googleapis.com/translate_a/single');
  assert.deepEqual(Object.fromEntries(url.searchParams), { client: 'gtx', sl: 'auto', tl: 'zh-CN', dt: 't', q: text });
  for (const [source, expected] of [['zh-CN', 'zh'], ['en-US', 'en'], ['id', 'id'], [null, '']]) {
    const w = worker(() => [[['你好']], null, source]);
    assert.equal((await w.send(incoming)).lang, expected);
  }
});

test('谷歌发消息使用目标语言，返回值不带源语言，切换引擎后缓存隔离', async () => {
  const { calls, send } = worker(body => body ? 'Buenas' : [[['Hola', '你好']], null, 'zh-CN']);
  assert.deepEqual(await send(outgoing), { ok: true, text: 'Hola' });
  assert.equal(new URL(calls[0].url).searchParams.get('tl'), 'es');
  await send(outgoing);
  const settings = await send({ type: 'settings' });
  await send({ type: 'save', settings: { ...settings, engine: 'llm' } });
  assert.deepEqual(await send(outgoing), { ok: true, text: 'Buenas' });
  assert.deepEqual(calls.map(call => call.options.method), ['GET', 'POST']);
});

test('谷歌网络、HTTP、异常结构和空结果均回退 magpie，合并并发请求', async () => {
  for (const data of [new Error('offline'), { status: 429 }, {}, [[], null, 'es'], [[['a'], [null]]]]) {
    const { calls, send } = worker(body => {
      if (body) return spanish;
      if (data instanceof Error) throw data;
      return data;
    });
    const [a, b] = await Promise.all([send(incoming), send(incoming)]);
    assert.deepEqual(a, { ok: true, lang: 'es', text: '你好', fallback: true });
    assert.deepEqual(a, b);
    assert.deepEqual(calls.map(call => call.options.method), ['GET', 'POST']);
    assert.equal(calls[1].body.messages.at(-1).content, incoming.text);
  }
});

test('发送时回退保留目标语言，两端失败后返回错误且能重试', async () => {
  const { calls, send } = worker((body, count) => {
    if (count <= 3) throw new Error('offline');
    return 'Hola';
  });
  const failed = await send(outgoing);
  assert.equal(failed.ok, false);
  assert.match(failed.error, /谷歌.*magpie/);
  assert.deepEqual(await send(outgoing), { ok: true, text: 'Hola', fallback: true });
  assert.equal(calls.length, 4);
  assert.match(calls[3].body.messages[0].content, /"es"/);
});

test('解析语言与简体中文，兼容代码块和纯文本回退', async () => {
  for (const [content, lang] of [[spanish, 'es'], ['```json\n{"lang":"ES","zh":"你好"}\n```', 'es'], [' 你好 ', ''], ['{"lang":"invalid","zh":"你好"}', '']]) {
    const { send } = worker(() => content, { engine: 'llm' });
    assert.deepEqual(await send(incoming), { ok: true, text: '你好', lang });
  }
});

test('并发和后续相同文本只请求一次，目标语言、模型和方向分开缓存', async () => {
  const { calls, send } = worker(() => spanish, { engine: 'llm' });
  await Promise.all([send(incoming), send(incoming)]);
  await send(incoming);
  assert.equal(calls.length, 1);
  const { url, options, body } = calls[0];
  assert.equal(url, 'http://127.0.0.1:3425/v1/chat/completions');
  assert.equal(options.method, 'POST');
  assert.deepEqual({ ...options.headers }, { 'Content-Type': 'application/json' });
  assert.equal(body.model, 'lk888/gem-3.8-flash');
  assert.equal(body.messages.at(-1).content, 'hola');
  await send({ ...outgoing, text: 'hola' });
  await send({ ...outgoing, text: 'hola', to: 'ja' });
  await send({ type: 'save', settings: { engine: 'llm', baseUrl: 'http://localhost:3425/v1/', model: 'other' } });
  await send(incoming);
  assert.equal(calls.length, 4);
  assert.equal(calls[3].body.model, 'other');
  assert.equal(calls[3].url, 'http://localhost:3425/v1/chat/completions');
});

test('接口异常、空译文均可重试，测试连接绕过缓存，拒绝不支持的配置', async () => {
  const { send, calls } = worker((body, count) => {
    if (count === 1) throw new Error('offline');
    return count === 2 ? '' : spanish;
  }, { engine: 'llm' });
  assert.equal((await send(incoming)).ok, false);
  assert.equal((await send(incoming)).ok, false);
  assert.equal((await send(incoming)).ok, true);
  const settings = await send({ type: 'settings' });
  for (const bad of [{ model: 'auto/test' }, { model: 'group/test' }, { baseUrl: 'https://example.org' }]) {
    assert.equal((await send({ type: 'test', settings: { ...settings, ...bad } })).ok, false);
  }
  await send({ type: 'test', settings });
  await send({ type: 'test', settings });
  assert.equal(calls.length, 5);
});

test('发送语言默认自动，校验并保存全部锁定语言，拒绝非法值', async () => {
  const { send, calls } = worker(() => [[['好']], null, 'zh-CN']);
  assert.equal((await send({ type: 'settings' })).outLock, '');
  const settings = await send({ type: 'settings' });
  const codes = ['', 'en', 'ja', 'ko', 'zh', 'es', 'fr', 'de', 'ru', 'ar', 'th', 'vi', 'id', 'pt', 'it', 'tr', 'hi'];
  for (const outLock of codes) {
    const saved = await send({ type: 'save', settings: { ...settings, outLock } });
    assert.equal(saved.ok, true);
    assert.equal(saved.outLock, outLock);
    assert.equal((await send({ type: 'settings' })).outLock, outLock);
  }
  for (const outLock of ['auto', 'EN', 'zh-CN', 'zh ', 'xx', null]) {
    const failed = await send({ type: 'save', settings: { ...settings, outLock } });
    assert.equal(failed.ok, false);
    assert.match(failed.error, /发送语言/);
    assert.equal((await send({ type: 'test', settings: { ...settings, outLock } })).ok, false);
  }
  assert.equal((await send({ type: 'settings' })).outLock, 'hi');
  assert.equal(calls.length, 0);
});

test('弹窗发送语言下拉包含指定的 17 个选项', () => {
  const html = source('popup.html');
  const select = html.match(/<select id="outLock">([\s\S]*?)<\/select>/);
  assert.ok(select);
  const options = [...select[1].matchAll(/<option value="([^"]*)">([^<]*)<\/option>/g)]
    .map(([, value, label]) => [value, label]);
  assert.deepEqual(options, [
    ['', '自动（跟对方）'],
    ['en', 'English(en)'],
    ['ja', '日本語(ja)'],
    ['ko', '한국어(ko)'],
    ['zh', '简体中文(zh)'],
    ['es', 'Español(es)'],
    ['fr', 'Français(fr)'],
    ['de', 'Deutsch(de)'],
    ['ru', 'Русский(ru)'],
    ['ar', 'العربية(ar)'],
    ['th', 'ไทย(th)'],
    ['vi', 'Tiếng Việt(vi)'],
    ['id', 'Bahasa Indonesia(id)'],
    ['pt', 'Português(pt)'],
    ['it', 'Italiano(it)'],
    ['tr', 'Türkçe(tr)'],
    ['hi', 'हिन्दी(hi)']
  ]);
});

test('弹窗读取默认值、即时切换、测试未保存的配置并显示译文与耗时', async () => {
  const { send, calls } = worker(() => spanish);
  const fields = { disabled: true };
  const status = { classList: { toggle() {} } };
  const control = id => ({ id, addEventListener(event, fn) { this[event] = fn; } });
  const toggle = control('incoming');
  const form = Object.assign(control('options'), {
    querySelector: () => fields, querySelectorAll: () => [toggle], reportValidity: () => true
  });
  const elements = { '#options': form, '#test': control('test'), '#status': status, '#engine': {}, '#baseUrl': {}, '#model': {}, '#outLock': control('outLock') };
  let saved;
  const chrome = { runtime: { sendMessage: send }, storage: { local: { set: async data => { saved = data; } } } };
  vm.runInNewContext(source('popup.js'), { chrome, performance, document: { querySelector: s => elements[s] } });
  await tick();
  assert.equal(fields.disabled, false);
  assert.equal(toggle.checked, true);
  toggle.checked = false;
  await toggle.change();
  assert.equal(saved.incoming, false);
  assert.equal(elements['#engine'].value, 'google');
  await elements['#test'].click();
  assert.match(status.textContent, /谷歌翻译失败.*magpie.*你好/);
  elements['#engine'].value = 'llm';
  elements['#model'].value = 'new-model';
  await elements['#test'].click();
  assert.match(status.textContent, /连接成功.*秒.*你好/);
  assert.equal(calls.at(-1).body.model, 'new-model');
  assert.equal((await send({ type: 'settings' })).model, 'lk888/gem-3.8-flash');
  assert.equal((await send({ type: 'settings' })).engine, 'google');
  await form.submit({ preventDefault() {} });
  assert.equal((await send({ type: 'settings' })).model, 'new-model');
  assert.equal((await send({ type: 'settings' })).engine, 'llm');
});

// 只模拟聊天 v96 在 content.js 中用到的 DOM 和 Chrome 事件，完全离线。
function bubble(innerText, kind = 'them') {
  return {
    innerText, dataset: {}, line: null,
    matches: selector => selector.split(', ').includes(`.msg--${kind}`),
    querySelector(selector) { return selector.includes('.tsx-tr') ? this.line : null; },
    append(line) { this.line = line; line.remove = () => { this.line = null; }; }
  };
}

async function chat(nodes = [], stored = {}) {
  const calls = [], sent = [], notices = [], observers = new Map();
  const handlers = {};
  let onSettings, container, fine = true;
  const input = {
    value: '', isConnected: true, events: [],
    matches: selector => selector === 'textarea#messageInput.composer__input',
    dispatchEvent(event) { this.events.push([event.type, event.bubbles]); }
  };
  const form = {
    isConnected: true,
    querySelector: selector => selector === 'textarea#messageInput.composer__input' ? input : null,
    requestSubmit() { submit(); }
  };
  input.form = form;
  function dispatch(type, props) {
    const event = { type, ...props, blocked: false, stopped: false,
      preventDefault() { this.blocked = true; }, stopImmediatePropagation() { this.stopped = true; } };
    const task = handlers[type]?.(event);
    assert.equal(event.stopped, event.blocked);
    return { blocked: event.blocked, task };
  }
  function submit(target = form) {
    const { blocked, task } = dispatch('submit', { target });
    if (!blocked && target === form) sent.push(input.value);
    return task;
  }
  function keydown({ finePointer = true, ...keys } = {}) {
    fine = finePointer;
    return dispatch('keydown', { target: input, key: 'Enter', keyCode: 13, ...keys });
  }
  const window = { matchMedia(query) {
    assert.equal(query, '(hover: hover) and (pointer: fine)');
    return { matches: fine };
  } };
  const document = {
    querySelector: selector => selector === '#messages.messages' ? container : null,
    addEventListener(type, handler, capture) {
      assert.equal(capture, true);
      handlers[type] = handler;
    },
    createElement: () => ({ dataset: {}, setAttribute() {}, remove() {} }),
    body: { append(node) { notices.push(node.textContent); } }
  };
  class MutationObserver {
    constructor(fn) { this.fn = fn; }
    observe(target) { observers.set(target, this.fn); }
    disconnect() {}
  }
  const chrome = {
    storage: { local: { get: async defaults => ({ ...defaults, ...stored }) }, onChanged: { addListener: fn => { onSettings = fn; } } },
    runtime: { sendMessage: message => new Promise(resolve => calls.push({ ...message, resolve })) }
  };
  function replace(items) {
    container = {
      nodeType: 1, closest: () => null,
      querySelectorAll: selector => items.filter(item => selector.includes('.msg.msg--them') &&
        (item.matches('.msg--them') || item.matches(selector))),
      contains: node => items.includes(node)
    };
    observers.get(document)();
  }
  const context = { document, window, chrome, MutationObserver, Event, setTimeout() {}, clearTimeout() {} };
  vm.runInNewContext(source('content.js'), context);
  replace(nodes);
  await tick();
  return { calls, sent, notices, input, submit, keydown, replace,
    scan: () => observers.get(container)([{ type: 'childList', target: container, addedNodes: [{ nodeType: 3 }], removedNodes: [] }]),
    toggle: (key, newValue) => onSettings({ [key]: { newValue } }, 'local') };
}

test('跳过中文、数字、表情、噪声和超长消息，识别混合文字、日语和韩语', async () => {
  const skip = ['', '  ', '今天好吗？😊 123', '42', '😂😂', 'k', 'OK', 'x'.repeat(1001)];
  const keep = ['hello', 'こんにちは世界', '안녕하세요', '中文 test', 'أهلاً', 'x'.repeat(1000)];
  const { calls } = await chat([...skip, ...keep].map(text => bubble(text)));
  assert.deepEqual(calls.map(call => call.text), keep);
});

test('保留原文、忽略相同译文、标记去重，支持开关及消息容器重建', async () => {
  const a = bubble('hola'), b = bubble('Hi there');
  const c = await chat([a, b, bubble('system', 'sys'), bubble('mine', 'me'), bubble('card', 'card')]);
  c.scan();
  assert.equal(c.calls.length, 2);
  c.calls[0].resolve({ ok: true, lang: 'es', text: '你好' });
  c.calls[1].resolve({ ok: true, lang: 'en', text: 'Hi  there' });
  await tick();
  assert.equal(a.innerText, 'hola');
  assert.equal(a.dataset.tsx, '1');
  assert.deepEqual([a.line.className, a.line.dataset.tsx, a.line.dir, a.line.textContent], ['tsx-tr', '1', 'auto', '你好']);
  assert.equal(b.line, null);
  c.toggle('incoming', false);
  assert.equal(a.line, null);
  c.toggle('incoming', true);
  assert.equal(a.line.textContent, '你好');
  c.replace([bubble('bonjour')]);
  assert.equal(c.calls.length, 3);
});

test('捕获主输入框的发送型 Enter，与按钮共用翻译和防重入逻辑', async () => {
  const c = await chat();
  c.input.value = '你好';
  const first = c.keydown();
  assert.equal(first.blocked, true, '站点 keydown 处理前必须同步阻止原文发送');
  assert.equal(c.keydown({ repeat: true }).blocked, true);
  await c.submit();
  assert.equal(c.calls.length, 1);
  assert.equal(c.calls[0].text, '你好');
  assert.deepEqual(c.sent, []);
  c.calls[0].resolve({ ok: true, text: 'Hello' });
  await first.task;
  assert.deepEqual(c.input.events, [['input', true]]);
  assert.deepEqual(c.sent, ['Hello']);
  assert.equal(c.keydown().blocked, false, '英文交给站点处理');

  c.input.value = '再见';
  for (const keys of [
    { key: 'a' }, { shiftKey: true }, { altKey: true }, { isComposing: true },
    { keyCode: 229 }, { finePointer: false }, { ctrlKey: true, shiftKey: true },
    { target: { ...c.input, matches: () => false } }
  ]) assert.equal(c.keydown(keys).blocked, false);
  c.toggle('outgoing', false);
  assert.equal(c.keydown().blocked, false);
  c.toggle('outgoing', true);
  assert.equal(c.calls.length, 1);
  for (const modifier of ['ctrlKey', 'metaKey']) {
    c.input.value = '再见';
    const result = c.keydown({ finePointer: false, [modifier]: true });
    assert.equal(result.blocked, true);
    c.calls.at(-1).resolve({ ok: true, text: 'Bye' });
    await result.task;
  }
  assert.deepEqual(c.sent, ['Hello', 'Bye', 'Bye']);
});

test('谷歌识别的三字母语言代码可用于回复，未知语言 und 回落英语', async () => {
  for (const [lang, to] of [['ceb', 'ceb'], ['und', 'en']]) {
    const c = await chat([bubble('Kumusta ka?')]);
    c.calls[0].resolve({ ok: true, lang, text: '你好吗？' });
    await tick();
    c.input.value = '很好';
    const task = c.submit();
    assert.equal(c.calls[1].to, to);
    const w = worker(() => [[['Good']], null, 'zh-CN']);
    const reply = await w.send(c.calls[1]);
    assert.equal(new URL(w.calls[0].url).searchParams.get('tl'), to);
    c.calls[1].resolve(reply);
    await task;
    assert.deepEqual(c.sent, ['Good']);
  }
});

test('按页面顺序选择最近语言，防重复提交，含汉字的译文也只发一次', async () => {
  const c = await chat([bubble('hola'), bubble('こんにちは'), bubble('中文')]);
  c.calls[1].resolve({ ok: true, lang: 'ja', text: '你好' });
  c.calls[0].resolve({ ok: true, lang: 'es', text: '你好' });
  await tick();
  c.input.value = '明天见';
  const pending = c.submit();
  await c.submit();
  assert.equal(c.calls.length, 3);
  assert.equal(c.calls[2].to, 'ja');
  c.calls[2].resolve({ ok: true, text: 'また明日' });
  await pending;
  assert.deepEqual(c.sent, ['また明日']);
  assert.deepEqual(c.input.events, [['input', true]]);
});

test('仅拦截主输入框中文，未知或中文语言回落英语，失败放行原文', async () => {
  const c = await chat([bubble('hi 你好')]);
  c.calls[0].resolve({ ok: true, lang: 'zh', text: '你好' });
  await tick();
  c.input.value = 'hello';
  await c.submit();
  c.input.value = '你好';
  await c.submit({ querySelector: () => null });
  c.toggle('outgoing', false);
  await c.submit();
  assert.equal(c.calls.length, 1);
  c.toggle('outgoing', true);
  const pending = c.submit();
  assert.equal(c.calls[1].to, 'en');
  c.calls[1].resolve({ ok: false });
  await pending;
  assert.deepEqual(c.sent, ['hello', '你好', '你好']);
  assert.match(c.notices.at(-1), /失败/);
});

test('草稿修改或切换匹配后，旧请求不能发送消息', async () => {
  const nodes = [];
  const c = await chat(nodes);
  c.input.value = '原文';
  const first = c.submit();
  assert.equal(c.calls[0].to, 'en');
  c.input.value = '新草稿';
  c.calls[0].resolve({ ok: true, text: 'old' });
  await first;
  const second = c.submit();
  nodes.push(bubble('matched', 'match'));
  c.scan();
  c.calls[1].resolve({ ok: true, text: 'new' });
  await second;
  const third = c.submit();
  nodes[0].dataset.peer = 'new-peer';
  c.calls[2].resolve({ ok: true, text: 'new' });
  await third;
  assert.deepEqual(c.sent, []);
  assert.equal(c.input.value, '新草稿');
});

test('锁定发送语言后不跟随对方，切回自动恢复跟随', async () => {
  const c = await chat([bubble('hola')]);
  c.calls[0].resolve({ ok: true, lang: 'es', text: '你好' });
  await tick();
  c.input.value = '你好';
  let task = c.submit();
  assert.equal(c.calls[1].to, 'es');
  c.calls[1].resolve({ ok: true, text: 'Hola' });
  await task;
  assert.match(c.notices.at(-1), /已译为西班牙语/);

  c.toggle('outLock', 'en');
  c.input.value = '再见';
  task = c.submit();
  assert.equal(c.calls[2].to, 'en');
  c.calls[2].resolve({ ok: true, text: 'Bye' });
  await task;
  assert.match(c.notices.at(-1), /已译为英语/);

  c.toggle('outLock', '');
  c.input.value = '谢谢';
  task = c.submit();
  assert.equal(c.calls[3].to, 'es');
  c.calls[3].resolve({ ok: true, text: 'Gracias' });
  await task;
  assert.deepEqual(c.sent, ['Hola', 'Bye', 'Gracias']);
});

test('页面加载读取已保存的发送语言，清除该配置后恢复自动', async () => {
  const c = await chat([bubble('こんにちは')], { outLock: 'en' });
  c.calls[0].resolve({ ok: true, lang: 'ja', text: '你好' });
  await tick();
  c.input.value = '你好';
  let task = c.submit();
  assert.equal(c.calls[1].to, 'en');
  c.calls[1].resolve({ ok: true, text: 'Hello' });
  await task;
  assert.deepEqual(c.sent, ['Hello']);

  c.toggle('outLock', undefined);
  c.input.value = '谢谢';
  task = c.submit();
  assert.equal(c.calls[2].to, 'ja');
  c.calls[2].resolve({ ok: true, text: 'ありがとう' });
  await task;
  assert.deepEqual(c.sent, ['Hello', 'ありがとう']);
});

test('弹窗回显发送语言，切换即时保存，保存配置也携带 outLock', async () => {
  const w = worker(() => spanish);
  const { send } = w;
  let saved;
  const chrome = {
    runtime: { sendMessage: send },
    storage: { local: { set: async data => { saved = data; Object.assign(w.settings, data); } } }
  };
  function open() {
    const fields = { disabled: true };
    const status = { textContent: '', classList: { toggle() {} } };
    const control = id => ({ id, addEventListener(event, fn) { this[event] = fn; } });
    const toggle = control('incoming');
    const form = Object.assign(control('options'), {
      querySelector: () => fields, querySelectorAll: () => [toggle], reportValidity: () => true
    });
    const elements = { '#options': form, '#test': control('test'), '#status': status, '#engine': {}, '#baseUrl': {}, '#model': {}, '#outLock': control('outLock') };
    vm.runInNewContext(source('popup.js'), { chrome, performance, document: { querySelector: s => elements[s] } });
    return { elements, form, status, fields };
  }

  let popup = open();
  await tick();
  assert.equal(popup.fields.disabled, false);
  assert.equal(popup.elements['#outLock'].value, '');

  popup.elements['#outLock'].value = 'ja';
  await popup.elements['#outLock'].change();
  assert.equal(saved.outLock, 'ja');
  assert.equal((await send({ type: 'settings' })).outLock, 'ja');

  popup.elements['#engine'].value = 'llm';
  popup.elements['#model'].value = 'new-model';
  await popup.form.submit({ preventDefault() {} });
  assert.equal((await send({ type: 'settings' })).outLock, 'ja');
  assert.match(popup.status.textContent, /已保存/);

  popup = open();
  await tick();
  assert.equal(popup.elements['#outLock'].value, 'ja');

  popup.elements['#outLock'].value = '';
  await popup.elements['#outLock'].change();
  await popup.form.submit({ preventDefault() {} });
  assert.equal((await send({ type: 'settings' })).outLock, '');
});

test('翻译等待期间切换发送语言，旧请求不会发送，下一次使用新语言', async () => {
  const c = await chat();
  c.input.value = '原文';
  const first = c.submit();
  assert.equal(c.calls[0].to, 'en');
  c.toggle('outLock', 'ja');
  c.calls[0].resolve({ ok: true, text: 'old' });
  await first;
  assert.deepEqual(c.sent, []);
  assert.equal(c.input.value, '原文');
  assert.match(c.notices.at(-1), /设置.*变更/);

  const second = c.submit();
  assert.equal(c.calls[1].to, 'ja');
  c.calls[1].resolve({ ok: true, text: '新しい' });
  await second;
  assert.deepEqual(c.sent, ['新しい']);

  c.toggle('outLock', '');
  c.input.value = '谢谢';
  const third = c.submit();
  assert.equal(c.calls[2].to, 'en');
  c.calls[2].resolve({ ok: true, text: 'Thanks' });
  await third;
  assert.deepEqual(c.sent, ['新しい', 'Thanks']);
});
