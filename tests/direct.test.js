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

  console.log('== 数量 n=4：平台忽略 n 只回 1 张时自动补跑 ==');
  {
    let ns = [];
    w.fetch = async (url, opts) => {
      if (String(url).includes('/images/generations')) {
        const body = JSON.parse(opts.body || '{}');
        ns.push(body.n);
        return { ok: true, status: 200, headers: { get: () => 'application/json' }, json: async () => ({ data: [{ b64_json: 'QUJD' }] }) };
      }
      return { ok: true, status: 200, headers: { get: () => 'application/json' }, json: async () => ({}) };
    };
    const f4 = new w.FormData();
    f4.append('prompt', '一只猫'); f4.append('size', '1024x1024'); f4.append('n', '4');
    const j4 = await w.call('/xwf/image/generate', f4, false, 5000);
    ok(ns[0] === 4 || ns[0] === '4', '首次请求带上 n=4，实际=' + ns[0]);
    ok(j4.images.length === 4 && j4.count === 4, '最终补齐 4 张（平台只回 1 张时自动补跑），实际=' + j4.images.length);
    ok(ns.length === 4, '共发 1 次批量 + 3 次补跑，实际次数=' + ns.length);
    ok(!j4.partial, '全部成功时不标 partial');
  }

  console.log('== 数量 n=4：平台原样返回 4 张时不重复请求 ==');
  {
    let calls = 0;
    w.fetch = async (url, opts) => {
      calls++;
      const want = JSON.parse(opts.body || '{}').n;
      const data = Array.from({ length: want > 1 ? want : 1 }, () => ({ b64_json: 'QUJD' }));
      return { ok: true, status: 200, headers: { get: () => 'application/json' }, json: async () => ({ data }) };
    };
    const f4 = new w.FormData();
    f4.append('prompt', '一只猫'); f4.append('size', '1024x1024'); f4.append('n', '4');
    const j4 = await w.call('/xwf/image/generate', f4, false, 5000);
    ok(j4.images.length === 4, '平台支持 n 时一次拿满 4 张');
    ok(calls === 1, '不额外补跑，实际请求次数=' + calls);
  }

  console.log('== 数量 n=4：一次批量失败时降级逐张重试 ==');
  {
    let calls = 0;
    w.fetch = async (url, opts) => {
      calls++;
      const want = JSON.parse(opts.body || '{}').n;
      if (want > 1) return { ok: false, status: 400, json: async () => ({ error: { message: 'n must be 1' } }) };
      return { ok: true, status: 200, headers: { get: () => 'application/json' }, json: async () => ({ data: [{ b64_json: 'QUJD' }] }) };
    };
    const f4 = new w.FormData();
    f4.append('prompt', '一只猫'); f4.append('size', '1024x1024'); f4.append('n', '4');
    const j4 = await w.call('/xwf/image/generate', f4, false, 5000);
    ok(j4.images.length === 4, '批量被拒后逐张仍拿到 4 张');
    ok(calls === 5, '1 次批量失败 + 4 次单张，实际=' + calls);
  }

  console.log('== 连接测试直连平台 ==');
  let tested = null;
  w.fetch = async (url, opts) => { tested = { url, opts }; return { ok: true, status: 200 }; };
  await w.testConn();
  ok(tested && tested.url === 'https://ai-platform.xwfintech.com/v1/models', '连接测试请求平台 /models');
  ok((d.getElementById('cfg-status').textContent || '').includes('已连接'), '连接测试显示已连接');

  console.log(`\n结果: ${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
})();
