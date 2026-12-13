// Ctrl+V 粘贴图片作为参考图 的 DOM 测试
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

function pasteEvent(w, files) {
  const items = files.map(f => ({ kind: 'file', type: f.type, getAsFile: () => f }));
  const data = { items, files, types: ['Files'] };
  const ev = new w.Event('paste', { bubbles: true, cancelable: true });
  Object.defineProperty(ev, 'clipboardData', { value: data });
  return ev;
}
function mkFile(w, name, type) {
  return new w.File(['x'], name, { type: type || 'image/png' });
}

console.log('== 粘贴入口存在 ==');
const dom = makeDom();
const w = dom.window, d = w.document;
ok(typeof w.handlePaste === 'function', '存在 handlePaste 处理函数');

console.log('== 粘贴图片加入参考图 ==');
d.dispatchEvent(pasteEvent(w, [mkFile(w, 'pasted.png')]));
ok(w.imgFiles.length === 1, '粘贴 1 张图片后参考图数为 1');
ok(w.imgFiles[0].name === 'pasted.png', '加入的是粘贴的图片');
ok((d.getElementById('img-count').textContent || '').includes('1/10'), '预览计数同步更新');
ok((d.getElementById('img-mode-tag').textContent || '').includes('参考图编辑'), '模式切换为参考图编辑');

console.log('== 多张与过滤 ==');
d.dispatchEvent(pasteEvent(w, [mkFile(w, 'a.png'), mkFile(w, 'b.jpg', 'image/jpeg'), mkFile(w, 'note.txt', 'text/plain')]));
ok(w.imgFiles.length === 3, '粘贴多张图片加入（非图片被忽略）');
ok(!w.imgFiles.some(f => f.name === 'note.txt'), '文本类型未被加入');

console.log('== 上限 10 张 ==');
for (let i = 0; i < 15; i++) d.dispatchEvent(pasteEvent(w, [mkFile(w, 'x' + i + '.png')]));
ok(w.imgFiles.length === 10, '参考图最多保留 10 张');

console.log('== 去重 ==');
const dom2 = makeDom();
const w2 = dom2.window, d2 = w2.document;
const f = mkFile(w2, 'dup.png');
d2.dispatchEvent(pasteEvent(w2, [f]));
d2.dispatchEvent(pasteEvent(w2, [mkFile(w2, 'dup.png')])); // 同名同大小同时间
ok(w2.imgFiles.length === 1, '未满上限时同名同大小的文件不重复添加');

console.log('== 提示文案 ==');
ok((d.getElementById('img-file').parentElement.textContent || '').includes('Ctrl+V') ||
   [...d.querySelectorAll('*')].some(el => (el.textContent || '').includes('粘贴')),
   '页面有粘贴提示文案');

console.log(`\n结果: ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
