'use strict';

const defaults = {
  outLock: '',
  incoming: true,
  outgoing: true,
  hud: true,
  humanTyping: false,
  linkFix: true
};
const outLockLanguages = new Set(['', 'en', 'ja', 'ko', 'zh', 'es', 'fr', 'de', 'ru', 'ar', 'th', 'vi', 'id', 'pt', 'it', 'tr', 'hi']);
const cache = new Map();
const pending = new Map();

function backend(settings = {}) {
  const outLock = settings.outLock === undefined ? defaults.outLock : settings.outLock;
  if (!outLockLanguages.has(outLock)) throw new Error('请选择有效的发送语言');
  return { outLock };
}

function parseGoogle(data, to) {
  if (!Array.isArray(data) || !Array.isArray(data[0])) throw new Error('响应格式异常');
  const text = data[0].map(segment => {
    if (!Array.isArray(segment) || typeof segment[0] !== 'string') throw new Error('分段格式异常');
    return segment[0];
  }).join('');
  if (!text.trim() || (to && text.length > 1000)) throw new Error('译文为空或过长');
  if (to) return { text };
  const lang = typeof data[2] === 'string' ? data[2].trim().split('-')[0].toLowerCase() : '';
  return { lang, text };
}

async function translateGoogle(text, to) {
  const url = new URL('https://translate.googleapis.com/translate_a/single');
  for (const [key, value] of Object.entries({ client: 'gtx', sl: 'auto', tl: to || 'zh-CN', dt: 't', q: text })) {
    url.searchParams.set(key, value);
  }
  const response = await fetch(url.href, {
    method: 'GET', credentials: 'omit', redirect: 'error', cache: 'no-store',
    signal: AbortSignal.timeout(6000)
  });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  let data;
  try {
    data = await response.json();
  } catch {
    throw new Error('响应不是有效 JSON');
  }
  return parseGoogle(data, to);
}

async function translate(text, to) {
  try {
    return await translateGoogle(text, to);
  } catch (error) {
    const detail = error?.name === 'TimeoutError' ? '请求超时' : (error?.message || String(error));
    throw new Error(`谷歌翻译失败：${detail}`);
  }
}

const MAX_IMAGE_BYTES = 8 * 1024 * 1024;
const IMAGE_HOST = 'https://pomf.lain.la/upload.php';

function base64Bytes(data) {
  if (typeof data !== 'string' || !data.trim()) throw new Error('缺少图片数据');
  const clean = data.replace(/^data:[^;]+;base64,/, '').replace(/\s+/g, '');
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(clean)) throw new Error('图片数据格式不对');
  const bin = atob(clean);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i += 1) bytes[i] = bin.charCodeAt(i);
  return bytes;
}

async function uploadImage(message) {
  const mime = typeof message.mime === 'string' ? message.mime : '';
  if (!mime.startsWith('image/')) throw new Error('只能上传图片');
  const bytes = base64Bytes(message.data);
  if (!bytes.length) throw new Error('图片为空');
  if (bytes.length > MAX_IMAGE_BYTES) throw new Error('图片超过 8MB 限制');
  const name = typeof message.name === 'string' && message.name ? message.name : 'image.png';
  const form = new FormData();
  form.append('files[]', new Blob([bytes], { type: mime }), name);
  let response;
  try {
    response = await fetch(IMAGE_HOST, { method: 'POST', body: form, credentials: 'omit', signal: AbortSignal.timeout(60000) });
  } catch (error) {
    throw new Error(error.name === 'TimeoutError' ? '图床上传超时' : '连不上图床');
  }
  if (!response.ok) throw new Error(`图床返回 HTTP ${response.status}`);
  const data = await response.json().catch(() => null);
  const url = data && data.success && Array.isArray(data.files) && data.files[0] && data.files[0].url;
  if (typeof url !== 'string' || !/^https:\/\//.test(url)) throw new Error('图床没有返回链接');
  return { url };
}

async function handle(message) {
  if (message.type === 'settings') return chrome.storage.local.get(defaults);
  if (message.type === 'save') {
    const settings = backend(message.settings);
    await chrome.storage.local.set(settings);
    return settings;
  }
  if (message.type === 'test') {
    backend(message.settings);
    return translate('Hello, how are you today?', '');
  }
  if (message.type === 'uploadImage') return uploadImage(message);
  const { type, text } = message;
  if (!['incoming', 'outgoing'].includes(type) || typeof text !== 'string' || !text.trim() || text.length > 1000) {
    throw new Error('无效的翻译请求');
  }
  const to = type === 'outgoing' ? message.to : '';
  if (type === 'outgoing' && (typeof to !== 'string' || !/^[a-z]{2,3}$/.test(to))) throw new Error('目标语言无效');
  backend(await chrome.storage.local.get(defaults));
  const key = JSON.stringify([to, text]);
  if (cache.has(key)) return cache.get(key);
  if (pending.has(key)) return pending.get(key);

  // 同一段文字可能在首次扫描和 DOM 重建时同时出现。失败不缓存。
  const job = translate(text, to).then(result => {
    if (cache.size >= 300) cache.delete(cache.keys().next().value);
    cache.set(key, result);
    return result;
  }).finally(() => pending.delete(key));
  pending.set(key, job);
  return job;
}

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  handle(message).then(
    result => sendResponse({ ok: true, ...result }),
    error => sendResponse({ ok: false, error: error.message })
  );
  return true;
});
