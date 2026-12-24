// 图像工作台（文生图 / 参考图编辑 双模式 + 结果送去编辑）DOM 测试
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
const tick2 = async () => { for (let i = 0; i < 6; i++) await tick(); };

function makeDom() {
  const dom = new JSDOM(html, { url: 'http://localhost/', runScripts: 'outside-only' });
  const w = dom.window;
  w.fetch = () => Promise.reject(new Error('no network'));
  w.confirm = () => true; w.alert = () => {};
  if (w.URL && !w.URL.createObjectURL) w.URL.createObjectURL = () => 'blob:mock';
  if (w.URL && !w.URL.revokeObjectURL) w.URL.revokeObjectURL = () => {};
  [...w.document.querySelectorAll('script')].forEach(s => { try { w.eval(s.textContent); } catch (e) { console.log('script err:', e.message); } });
  return dom;
}

(async () => {
  const dom = makeDom();
  const w = dom.window, d = w.document;

  console.log('== 工作台结构 ==');
  ok(!!d.getElementById('wb'), '存在图像工作台容器');
  ok(!!d.getElementById('wb-step-gen') && !!d.getElementById('wb-step-edit'), '存在文生图 / 参考图编辑两个步骤');
  ok(!!d.getElementById('wb-ref'), '存在参考图区（仅编辑模式显示）');

  console.log('== 默认：文生图模式 ==');
  ok(typeof w.setWbMode === 'function', '存在 setWbMode 函数');
  ok((d.getElementById('img-mode-tag').textContent || '').includes('文生图'), '默认标签为文生图');
  ok(d.getElementById('wb-ref').style.display === 'none', '文生图模式下参考图区隐藏');
  ok((d.getElementById('wb-prompt-label').textContent || '') === '提示词', '提示词标签为「提示词」');

  console.log('== 切换到参考图编辑 ==');
  w.setWbMode('edit');
  ok((d.getElementById('img-mode-tag').textContent || '').includes('参考图编辑'), '标签切为参考图编辑');
  ok(d.getElementById('wb-ref').style.display !== 'none', '编辑模式下参考图区显示');
  ok((d.getElementById('wb-prompt-label').textContent || '').includes('编辑指令'), '提示词标签切为「编辑指令」');
  ok(d.getElementById('wb-step-edit').classList.contains('active'), '编辑步骤高亮');

  console.log('== 编辑模式无参考图：不请求、给出提示 ==');
  let fetchCalls = 0;
  w.fetch = () => { fetchCalls++; return Promise.reject(new Error('no network')); };
  await w.genImage();
  await tick2();
  ok(fetchCalls === 0, '没有参考图时不发请求');
  ok((d.getElementById('img-out').textContent || '').includes('参考图'), '给出「请先添加参考图」提示');

  console.log('== 文生图结果带「继续编辑」入口 ==');
  w.setWbMode('gen');
  w.renderImgs('img-out', ['data:image/png;base64,AAA', 'data:image/png;base64,BBB'], 'test', 'png');
  ok(d.getElementById('img-out').innerHTML.includes('sendToEdit'), '生成结果带「继续编辑」操作');

  console.log('== 继续编辑：把成品送入参考图编辑 ==');
  w.fetch = async (url) => {
    if (typeof url === 'string' && url.startsWith('data:')) {
      return { ok: true, blob: async () => new w.Blob(['pngbytes'], { type: 'image/png' }) };
    }
    return { ok: false, status: 500, json: async () => ({}), headers: { get: () => '' } };
  };
  if (typeof w.sendToEdit === 'function') {
    await w.sendToEdit(0);
    await tick2();
    ok(w.imgFiles.length === 1, '成品被加入参考图列表');
    ok(w.wbMode === 'edit' || d.getElementById('wb-step-edit').classList.contains('active'), '自动切到参考图编辑模式');
    ok((d.getElementById('img-mode-tag').textContent || '').includes('参考图编辑'), '标签同步为参考图编辑');
    ok(d.querySelectorAll('#paste-preview .pz-thumb').length === 1, '参考图区显示 1 张预览');
  } else ok(false, '存在 sendToEdit 函数');

  console.log('== 两个模式的提示词互不覆盖 ==');
  w.setWbMode('gen');
  d.getElementById('img-prompt').value = '文生图提示词甲';
  w.setWbMode('edit');
  d.getElementById('img-prompt').value = '编辑指令乙';
  w.setWbMode('gen');
  ok(d.getElementById('img-prompt').value === '文生图提示词甲', '切回文生图保留原提示词');
  w.setWbMode('edit');
  ok(d.getElementById('img-prompt').value === '编辑指令乙', '切回编辑保留编辑指令');

  console.log(`\n结果: ${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
})();
