'use strict';

// 仅在此测试中用 curl 代替 Chrome 的网络层。URL、参数和解析都由 background.js 处理。
const assert = require('node:assert/strict');
const { execFile } = require('node:child_process');
const run = require('node:util').promisify(execFile);
let handler;
global.chrome = {
  storage: { local: { get: async defaults => defaults } },
  runtime: { onMessage: { addListener: fn => { handler = fn; } } }
};
global.fetch = async (url, options) => {
  // 真实 Google 验收不能靠 magpie 回退通过。
  assert.equal(new URL(url).origin, 'https://translate.googleapis.com');
  assert.equal(options.method, 'GET');
  const { stdout } = await run('curl', [
    '-q', '--silent', '--show-error', '--fail', '--max-time', '15',
    '--proxy', 'http://127.0.0.1:7892', '--noproxy', '', url
  ]);
  const data = JSON.parse(stdout);
  console.log('Google', data[2], JSON.stringify(data[0]));
  return { ok: true, json: async () => data };
};
require('../background.js');

async function check(message, pattern, lang) {
  const start = performance.now();
  const reply = await new Promise(resolve => handler(message, {}, resolve));
  console.log(message.type, Math.round(performance.now() - start), 'ms', reply);
  assert.equal(reply.ok, true, reply.error);
  assert.ok(!reply.fallback);
  assert.match(reply.text, pattern);
  assert.equal(reply.lang, lang);
}

(async () => {
  await check({ type: 'incoming', text: 'Halo! Apa kabar hari ini?' }, /[一-鿿]/, 'id');
  await check({ type: 'outgoing', text: '你好，今天过得怎么样？', to: 'en' }, /[a-z]/i);
})().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
