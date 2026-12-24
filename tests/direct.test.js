// 始终直连模式 DOM 测试：页面不再有开关，所有请求默认直连公司平台
const fs = require('fs');
const path = require('path');
const { JSDOM } = require('jsdom');

const html = fs.readFileSync(path.join(__dirname, '..', 'web.html'), 'utf-8');
let passed = 0, failed = 0;
function ok(cond, name) {
  if (cond) { passed++; console.log('  PASS', name); }
  else { failed++; console.log('  FAIL', name); }
}

function makeDom() {
  const dom = new JSDOM(html, { url: 'http://localhost/', runScripts: 'outside-only' });
  const w = dom.window;
  w.fetch = () => Promise.reject(new Error('no network'));
  w.confirm = () => true; w.alert = () => {};
  if (w.URL && !w.URL.createObjectURL) w.URL.createObjectURL = () => 'blob:mock';
  if (w.URL && !w.URL.revokeObjectURL) w.URL.revokeObjectURL = () => {};
  [...w.document.querySelectorAll('script')].forEach(s => { try { w.eval(s.textContent); } catch (e) {} });
  return dom;
}

(async () => {
  const dom = makeDom();
  const w = dom.window, d = w.document;

  console.log('== 不再有直连开关；口令输入框在连接配置内与密钥并排 ==');
  ok(!d.getElementById('direct-mode'), '已移除「浏览器直连」复选框');
  ok(!!d.getElementById('pw') && d.getElementById('pw-field').parentElement.classList.contains('cfg'), '访问口令输入框在连接配置卡片内');
  ok(d.getElementById('pw-field').nextElementSibling.classList.contains('cfg-acts'), '口令与 API 密钥并排（同一行）');
  ok(typeof w.onDirectToggle === 'undefined', '已移除 onDirectToggle');
  ok(typeof w.directMode === 'undefined', '已移除 directMode 状态');

  console.log('== 统一请求默认直连平台 ==');
  let seen = null;
  w.fetch = async (url, opts) => {
    seen = { url, opts };
    return { ok: true, status: 200, headers: { get: () => 'application/json' }, json: async () => ({ data: [{ b64_json: 'QUJD' }] }) };
  };
  d.getElementById('key').value = 'sk-direct123';
  const form = new w.FormData();
  form.append('prompt', '一只猫'); form.append('size', '1024x1024'); form.append('n', '1');
  const j = await w.call('/xwf/image/generate', form, false, 5000);
  ok(seen && seen.url === 'https://ai-platform.xwfintech.com/v1/images/generations', '统一 call() 直连平台 generations，实际=' + (seen && seen.url));
  ok(seen.opts.headers.Authorization === 'Bearer sk-direct123', '请求头带 Bearer 密钥');
  ok(JSON.parse(seen.opts.body).response_format === 'b64_json', '显式要求 b64_json');
  ok(j.images[0].startsWith('data:image/png;base64,') && j.count === 1, '返回解析为 data URI');

  console.log('== 直连 TTS / ASR ==');
  w.fetch = async (url) => { seen = { url }; return { ok: true, status: 200, blob: async () => new w.Blob(['wav']) }; };
  const tf = new w.FormData(); tf.append('input', '你好'); tf.append('model', 'IndexTTS-1.5');
  await w.call('/xwf/audio/tts', tf, true, 5000);
  ok(seen.url === 'https://ai-platform.xwfintech.com/v1/audio/speech', '直连 TTS 发往平台 speech');

  w.fetch = async (url) => { seen = { url }; return { ok: true, status: 200, headers: { get: () => 'application/json' }, json: async () => ({ text: 'ok' }) }; };
  const af = new w.FormData(); af.append('file', new w.File(['x'], 'a.wav', { type: 'audio/wav' })); af.append('model', 'credit-asr');
  await w.call('/xwf/audio/transcribe', af, false, 5000);
  ok(seen.url === 'https://ai-platform.xwfintech.com/v1/audio/transcriptions', '直连 ASR 发往平台 transcriptions');

  console.log('== 连接测试直连平台 ==');
  let tested = null;
  w.fetch = async (url, opts) => { tested = { url, opts }; return { ok: true, status: 200 }; };
  await w.testConn();
  ok(tested && tested.url === 'https://ai-platform.xwfintech.com/v1/models', '连接测试请求平台 /models');
  ok((d.getElementById('cfg-status').textContent || '').includes('已连接'), '连接测试显示已连接');

  console.log(`\n结果: ${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
})();
