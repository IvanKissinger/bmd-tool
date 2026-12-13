// 页面内粘贴区（虚线框 + 预览）DOM 测试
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
const mkFile = (w, name) => new w.File(['x'], name, { type: 'image/png' });

const dom = makeDom();
const w = dom.window, d = w.document;

console.log('== 粘贴区结构 ==');
ok(!!d.getElementById('paste-zone'), '存在粘贴区虚线框');
ok(!!d.getElementById('paste-preview'), '存在粘贴区预览容器');
const zoneText = d.getElementById('paste-zone') ? d.getElementById('paste-zone').textContent : '';
ok(zoneText.includes('Ctrl+V') || zoneText.includes('粘贴'), '粘贴区有 Ctrl+V 提示文案');

console.log('== 点击粘贴区可选文件 ==');
const zone = d.getElementById('paste-zone');
ok((zone.getAttribute('onclick') || '').includes('img-file') || (zone.getAttribute('onclick') || '').includes('pick'),
   '点击粘贴区触发文件选择');

console.log('== 粘贴后框内预览 + 加入参考图 ==');
d.dispatchEvent(pasteEvent(w, [mkFile(w, 'paste1.png')]));
ok(w.imgFiles.length === 1, '粘贴图片加入参考图（原功能保留）');
const pv = d.getElementById('paste-preview');
ok(pv.children.length >= 1, '粘贴区框内显示预览缩略图');
ok((pv.textContent || '').includes('已粘贴') || pv.querySelector('img'), '预览展示已粘贴图片');

console.log('== 二次粘贴追加预览 ==');
d.dispatchEvent(pasteEvent(w, [mkFile(w, 'paste2.png')]));
ok(w.imgFiles.length === 2, '再次粘贴追加到参考图');
ok(d.getElementById('paste-preview').querySelectorAll('.pz-thumb').length === 2, '预览区累积显示 2 张粘贴图');

console.log('== 移除预览同步 ==');
w.removeImg(0);
ok(w.imgFiles.length === 1, '移除一张后参考图减少');
ok(d.getElementById('paste-preview').querySelectorAll('.pz-thumb').length === 1, '移除后框内预览同步减少');

console.log(`\n结果: ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
