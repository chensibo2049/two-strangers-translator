'use strict';

// 显式运行才会请求本机。通过扩展消息入口验证默认配置和真实响应解析。
const assert = require('node:assert/strict');
let handler;
global.chrome = {
  storage: { local: { get: async defaults => ({ ...defaults, engine: 'llm' }) } },
  runtime: { onMessage: { addListener: fn => { handler = fn; } } }
};
require('../background.js');

async function check(message, expected, lang) {
  const start = performance.now();
  const reply = await new Promise(resolve => handler(message, {}, resolve));
  console.log(message.type, Math.round(performance.now() - start), 'ms', reply);
  assert.equal(reply.ok, true, reply.error);
  assert.match(reply.text, expected);
  if (lang) assert.equal(reply.lang, lang);
}

(async () => {
  const checks = await Promise.allSettled([
    check({ type: 'incoming', text: 'Hello, how are you today?' }, /[一-鿿]/, 'en'),
    check({ type: 'outgoing', text: '你好，今天过得怎么样？', to: 'en' }, /[a-z]/i)
  ]);
  for (const result of checks) {
    if (result.status === 'rejected') {
      console.error(result.reason);
      process.exitCode = 1;
    }
  }
})();
