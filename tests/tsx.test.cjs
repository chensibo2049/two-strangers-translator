'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

require('../tsx-core.js');
const P = globalThis.TSXPure;
const root = path.join(__dirname, '..');
const read = name => fs.readFileSync(path.join(root, name), 'utf8');

test('国家代码转国旗 emoji', () => {
  assert.equal(P.countryToFlag('SA'), '🇸🇦');
  assert.equal(P.countryToFlag('cn'), '🇨🇳');
  assert.equal(P.countryToFlag('ID'), '🇮🇩');
  assert.equal(P.countryToFlag(''), '');
  assert.equal(P.countryToFlag('CHN'), '');
  assert.equal(P.countryToFlag(null), '');
});

test('data-peer 解析', () => {
  assert.deepEqual(P.parsePeer('s:🇸🇦:沙烏地阿拉伯'), { flag: '🇸🇦', name: '沙烏地阿拉伯' });
  assert.equal(P.parsePeer(''), null);
  assert.equal(P.parsePeer(null), null);
});

test('ticket 到期解析与倒计时格式', () => {
  assert.equal(P.parseTicketExpiry('1797592357.abc.def'), 1797592357);
  assert.equal(P.parseTicketExpiry('nope'), null);
  assert.equal(P.formatCountdown(1000, 0), '16m40s');
  assert.equal(P.formatCountdown(3600, 0), '1h00m');
  assert.equal(P.formatCountdown(1, 5000), '已过期');
  assert.equal(P.formatCountdown(NaN, 0), '—');
});

test('WS 帧提取 hello / country / matched / online', () => {
  const hello = P.extractFrame(JSON.stringify({ t: 'hello', v: 2, f: ['rooms', 'premium'] }));
  assert.equal(hello.type, 'hello');
  assert.deepEqual(hello.fields.helloFeatures, ['rooms', 'premium']);
  assert.equal(hello.fields.protoVersion, 2);

  const country = P.extractFrame(JSON.stringify({ t: 'country', code: 'CN', name: 'China' }));
  assert.deepEqual(country.fields.myCountry, { code: 'CN', name: 'China' });

  const matched = P.extractFrame(JSON.stringify({ t: 'matched', country: 'ID' }));
  assert.equal(matched.type, 'matched');
  assert.equal(matched.fields.matched.country, 'ID');

  const online = P.extractFrame(JSON.stringify({ t: 'online', n: 23237 }));
  assert.equal(online.fields.onlineCount, 23237);

  const bad = P.extractFrame('not json');
  assert.equal(bad.parsed, false);
  assert.equal(bad.type, '');
});

test('PAC 生成与当前出口描述', () => {
  const pac = P.buildPac('1.2.3.4', 8080, 'http');
  assert.match(pac, /FindProxyForURL/);
  assert.match(pac, /twostrangers\.social/);
  assert.match(pac, /PROXY 1\.2\.3\.4:8080/);
  assert.match(P.buildPac('127.0.0.1', 7892, 'socks5'), /SOCKS5 127\.0\.0\.1:7892/);
  assert.throws(() => P.buildPac('', 8080, 'http'));
  assert.throws(() => P.buildPac('1.2.3.4', 0, 'http'));
  assert.throws(() => P.buildPac('1.2.3.4', 8080, 'ftp'));

  const proxy = { id: 'a', name: '日本', type: 'http', host: '1.2.3.4', port: 8080 };
  const settings = { value: { mode: 'pac_script', pacScript: { data: pac } } };
  assert.equal(P.describeProxy(settings, [proxy], 'a'), '日本');
  assert.equal(P.describeProxy({ value: { mode: 'system' } }, [proxy], ''), '直连');
});

test('导出文档与文件名', () => {
  const now = new Date('2026-12-18T05:45:02.000Z');
  const doc = P.buildExportDocument({
    url: 'https://twostrangers.social/chat', myCountry: { code: 'CN', name: 'China' },
    peer: { flag: '🇸🇦', name: '沙烏地阿拉伯' }, room: 'glb',
    messages: [{ side: 'them', text: 'hi', translation: '嗨' }], now
  });
  assert.equal(doc.exportedAt, now.toISOString());
  assert.equal(doc.messages.length, 1);
  assert.equal(doc.peer.name, '沙烏地阿拉伯');
  assert.match(P.exportFilename(new Date(2026, 11, 18, 13, 45, 2)), /^twostrangers-chat-20261218-134502\.json$/);
});

test('manifest 0.2.0：proxy 权限、MAIN world、图床 host、HUD 脚本', () => {
  const manifest = JSON.parse(read('manifest.json'));
  assert.equal(manifest.version, '0.2.1');
  assert.ok(manifest.permissions.includes('proxy'));
  assert.ok(manifest.host_permissions.includes('https://pomf.lain.la/*'));
  const main = manifest.content_scripts.find(entry => entry.world === 'MAIN');
  assert.ok(main);
  assert.deepEqual(main.js, ['ws-hook.js']);
  const isolated = manifest.content_scripts.find(entry => entry.js.includes('hud.js'));
  assert.ok(isolated);
  assert.ok(isolated.js.includes('tsx-core.js'));
});

test('popup.html 含 HUD / 拟人打字开关与出口区', () => {
  const html = read('popup.html');
  for (const id of ['hud', 'humanTyping', 'proxyState', 'proxyList', 'pName', 'pType', 'pHost', 'pPort', 'pAdd', 'pDirect']) {
    assert.match(html, new RegExp(`id="${id}"`), id);
  }
  assert.match(html, /tsx-core\.js/);
});

// ---- background 新接口：最小 vm harness（只测 uploadImage / suggest） ----
const vm = require('node:vm');

function bgWorker(fetchImpl) {
  let listener;
  const chrome = {
    runtime: { onMessage: { addListener: fn => { listener = fn; } } },
    storage: { local: { get: async defaults => ({ ...defaults }), set: async () => {} } }
  };
  vm.runInNewContext(read('background.js'), {
    chrome, fetch: fetchImpl, URL, AbortSignal, FormData, Blob, atob, console
  });
  return message => new Promise(resolve => listener(message, {}, reply => resolve({ ...reply })));
}

test('background uploadImage：POST pomf 的 files[] 并返回直链', async () => {
  const seen = [];
  const send = bgWorker(async (url, options) => {
    seen.push({ url, method: options.method, body: options.body });
    return { ok: true, json: async () => ({ success: true, files: [{ url: 'https://pomf2.lain.la/f/abc.png' }] }) };
  });
  const reply = await send({ type: 'uploadImage', name: 'a.png', mime: 'image/png', data: Buffer.from('hi').toString('base64') });
  assert.equal(reply.ok, true);
  assert.equal(reply.url, 'https://pomf2.lain.la/f/abc.png');
  assert.equal(seen.length, 1);
  assert.equal(seen[0].url, 'https://pomf.lain.la/upload.php');
  assert.equal(seen[0].method, 'POST');
  assert.ok(seen[0].body instanceof FormData);

  const bad = await send({ type: 'uploadImage', name: 'a.txt', mime: 'text/plain', data: 'aGk=' });
  assert.equal(bad.ok, false);
  assert.match(bad.error, /图片/);

  const empty = await send({ type: 'uploadImage', name: 'a.png', mime: 'image/png', data: '' });
  assert.equal(empty.ok, false);
});

test('background suggest：解析模型候选，去掉编号与空行', async () => {
  const send = bgWorker(async (url, options) => {
    const body = JSON.parse(options.body);
    assert.match(body.messages[0].content, /3 条/);
    return { ok: true, json: async () => ({ choices: [{ message: { content: '1. 还好吧\n2. 你呢？\n- 今天在干嘛\n多余的第四条' } }] }) };
  });
  const reply = await send({ type: 'suggest', text: 'hey' });
  assert.equal(reply.ok, true);
  assert.deepEqual([...reply.items], ['还好吧', '你呢？', '今天在干嘛']);

  const none = await send({ type: 'suggest', text: '' });
  assert.equal(none.ok, false);
});

test('fixLinks：改写成站点 contact-filter 拦不住的写法（用原版 filter 验证）', async () => {
  const { findHard } = await import('./fixtures/contact-filter.mjs');
  const urls = [
    'https://example.com',
    'https://example.com/a?x=1#h',
    'www.example.com',
    'example.com',
    'http://sub.domain.co.uk/path',
    'https://example.com:8443/a'
  ];
  for (const u of urls) {
    assert.ok(findHard(u), `改前应被拦: ${u}`);
    const fixed = P.fixLinks(u);
    assert.notEqual(fixed, u);
    assert.equal(findHard(fixed), null, `改后应能过: ${fixed}`);
  }
  assert.equal(findHard(P.fixLinks('看这个 https://example.com 怎么样')), null);
  assert.equal(P.fixLinks('没有链接的普通消息'), '没有链接的普通消息');
  assert.equal(P.fixLinks(''), '');
});
