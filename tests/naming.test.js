// 生成图片规则命名 + 下载前改名 的 DOM 测试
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

const dom = makeDom();
const w = dom.window, d = w.document;

console.log('== 命名控件存在 ==');
ok(!!d.getElementById('name-prefix'), '存在前缀输入框');
ok(!!d.getElementById('name-start'), '存在起始序号输入框');
ok(typeof w.applyNames === 'function', '存在 applyNames 函数');

console.log('== 批量顺序命名 A1/A2/A3 ==');
d.getElementById('name-prefix').value = 'A';
d.getElementById('name-start').value = '1';
w.renderImgs('img-out', ['data:image/png;base64,AAA', 'data:image/png;base64,BBB', 'data:image/png;base64,CCC'], 'test', 'png');
const links = [...d.querySelectorAll('#img-out a.dl[download]')];
const names = links.map(a => a.getAttribute('download'));
ok(names.includes('A1.png') && names.includes('A2.png') && names.includes('A3.png'),
   '三张图自动命名为 A1.png/A2.png/A3.png，实际=' + JSON.stringify(names));

console.log('== 起始序号可配置 ==');
d.getElementById('name-start').value = '5';
w.applyNames();
const names2 = [...d.querySelectorAll('#img-out a.dl[download]')].map(a => a.getAttribute('download'));
ok(names2.includes('A5.png') && names2.includes('A6.png') && names2.includes('A7.png'),
   '起始序号 5 时命名为 A5/A6/A7，实际=' + JSON.stringify(names2));

console.log('== 下载前单独改名 ==');
const input0 = d.getElementById('fname-0');
ok(!!input0, '每张图有可编辑的文件名输入框');
input0.value = 'banner-final.png';
w.updName(0); // jsdom 不编译内联 oninput，直接调用等价处理函数
ok(d.querySelector('#img-out a.dl[data-idx="0"]').getAttribute('download') === 'banner-final.png',
   '修改输入框后下载文件名同步更新');

console.log('== 存入资产保留文件名 ==');
const before = w.assets.length;
w.addAsset('data:image/png;base64,NEWIMG', 'png', 'A5.png');
ok(w.assets.length === before + 1, '可存入资产');
ok(w.assets[0].name === 'A5.png', '资产记录了文件名，实际=' + w.assets[0].name);

console.log('== 全屏预览下载用对应文件名 ==');
w.openLightbox(['data:image/png;base64,BBB'], 0, 'png');
ok((d.getElementById('lb-download').getAttribute('download') || '').endsWith('.png'),
   '全屏下载文件名带扩展名');

console.log(`\n结果: ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
