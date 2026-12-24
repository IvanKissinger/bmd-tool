// 资产「用作参考图」+ 参考图编辑真实生效的回归测试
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
const flush = async () => { for (let i = 0; i < 8; i++) await tick(); };

(async () => {
  const dom = new JSDOM(html, { url: 'http://localhost/', runScripts: 'outside-only' });
  const w = dom.window, d = w.document;
  w.confirm = () => true; w.alert = () => {};
  if (w.URL && !w.URL.createObjectURL) w.URL.createObjectURL = () => 'blob:mock';
  if (w.URL && !w.URL.revokeObjectURL) w.URL.revokeObjectURL = () => {};
  let captured = null;
  w.fetch = async (url, opts) => {
    if (typeof url === 'string' && url.startsWith('data:')) return { ok: true, blob: async () => new w.Blob(['x'], { type: 'image/png' }) };
    captured = { url, opts };
    return { ok: true, status: 200, headers: { get: () => 'application/json' }, json: async () => ({ data: [{ b64_json: 'QUJD' }] }) };
  };
  [...d.querySelectorAll('script')].forEach(s => { try { w.eval(s.textContent); } catch (e) {} });

  console.log('== 复现：清空编辑指令时不应发出空请求 ==');
  d.getElementById('key').value = 'sk-test123';
  w.addAsset('data:image/png;base64,AAA', 'png');
  await w.reuseAsset(w.assets[0].id);
  await flush();
  ok(w.wbMode === 'edit', '复用资产后进入参考图编辑模式');
  ok(w.imgFiles.length === 1, '资产被加入参考图列表');
  // 清空编辑指令
  d.getElementById('img-prompt').value = '';
  captured = null;
  await w.genImage();
  await flush();
  ok(captured === null, '编辑指令为空时不发请求（之前会发空 prompt 导致参考图「没效果」）');
  ok((d.getElementById('img-out').textContent || '').includes('编辑指令'), '给出填写编辑指令的提示');

  console.log('== 填了编辑指令后请求必须带参考图 ==');
  d.getElementById('img-prompt').value = '把背景换成海边';
  await w.genImage();
  await flush();
  ok(captured && captured.url === 'https://ai-platform.xwfintech.com/v1/images/edits', '走参考图编辑接口 images/edits');
  const fields = {};
  for (const [k, v] of captured.opts.body.entries()) fields[k] = typeof v === 'string' ? v : '<file ' + v.size + '>';
  ok(fields.prompt === '把背景换成海边', '请求带上了编辑指令');
  ok(fields.image && fields.image.startsWith('<file'), '请求带上了参考图文件');
  ok(fields.model === 'gpt-image-2' && fields.response_format === 'b64_json', '模型与返回格式正确');

  console.log('== 参考图关联性默认高 ==');
  ok(d.getElementById('img-fidelity').value === 'high', '默认值为 high（忠实参考图）');
  ok(fields.input_fidelity === 'high', '请求里 input_fidelity=high');

  console.log('== 文生图空提示词同样拦截 ==');
  w.setWbMode('gen');
  d.getElementById('img-prompt').value = '   ';
  captured = null;
  await w.genImage();
  await flush();
  ok(captured === null, '空提示词不发请求');

  console.log(`\n结果: ${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
})();
