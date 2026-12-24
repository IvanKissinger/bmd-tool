// 浏览器直连模式 DOM 测试
const fs = require('fs');
const path = require('path');
const { JSDOM } = require('jsdom');

const html = fs.readFileSync(path.join(__dirname, '..', 'web.html'), 'utf-8');
let passed = 0, failed = 0;
function ok(cond, name) {
  if (cond) { passed++; console.log('  PASS', name); }
  else { failed++; console.log('  FAIL', name); }
}
const tick = () => new Promise(r => setTimeout(r, 0));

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

  console.log('== 直连开关 ==');
  ok(!!d.getElementById('direct-mode'), '存在「浏览器直连」开关');
  ok(typeof w.onDirectToggle === 'function', '存在 onDirectToggle 函数');
  ok(w.directMode === false, '默认是服务器代理模式');

  d.getElementById('direct-mode').checked = true;
  w.onDirectToggle();
  ok(w.directMode === true, '勾选后进入直连模式');
  ok(w.localStorage.getItem('xwf_direct') === '1', '直连选择已持久化');

  console.log('== 直连请求走平台域名并带 Bearer ==');
  let seen = null;
  w.fetch = async (url, opts) => {
    seen = { url, opts };
    return { ok: true, status: 200, headers: { get: () => 'application/json' }, json: async () => ({ data: [{ b64_json: 'QUJD' }] }) };
  };
  d.getElementById('key').value = 'sk-direct123';
  const form = new w.FormData();
  form.append('prompt', '一只猫');
  form.append('size', '1024x1024');
  form.append('n', '1');
  const j = await w.callDirect('/xwf/image/generate', form, false, 5000);
  ok(seen && seen.url === 'https://ai-platform.xwfintech.com/v1/images/generations', '直连请求发往平台 generations 接口，实际=' + (seen && seen.url));
  ok(seen.opts.headers.Authorization === 'Bearer sk-direct123', '请求头带正确的 Bearer 密钥');
  const sent = JSON.parse(seen.opts.body);
  ok(sent.response_format === 'b64_json', '显式要求 b64_json');
  ok(j.images[0].startsWith('data:image/png;base64,') && j.count === 1, '返回解析为 data URI');

  console.log('== 直连 TTS ==');
  w.fetch = async (url) => { seen = { url }; return { ok: true, status: 200, blob: async () => new w.Blob(['wav']) }; };
  const tf = new w.FormData(); tf.append('input', '你好'); tf.append('model', 'IndexTTS-1.5');
  await w.callDirect('/xwf/audio/tts', tf, true, 5000);
  ok(seen.url === 'https://ai-platform.xwfintech.com/v1/audio/speech', '直连 TTS 发往平台 speech 接口');

  console.log('== 关闭直连回到代理模式 ==');
  d.getElementById('direct-mode').checked = false;
  w.onDirectToggle();
  ok(w.directMode === false, '取消勾选后回到代理模式');

  console.log(`\n结果: ${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
})();
