// 生成图片点击全屏预览的 DOM 测试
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
  // 屏蔽 fetch（测试不请求真实网络），只执行页面脚本
  w.fetch = () => Promise.reject(new Error('no network in test'));
  const scripts = [...dom.window.document.querySelectorAll('script')];
  scripts.forEach(s => { try { w.eval(s.textContent); } catch (e) {} });
  return dom;
}

console.log('== 全屏预览功能 ==');
const dom = makeDom();
const w = dom.window;
const d = w.document;

// 1. 页面上应存在全屏预览容器
ok(!!d.getElementById('lightbox'), '存在 lightbox 容器');

// 2. 渲染两张图后应可点击放大
if (typeof w.renderImgs === 'function') {
  w.renderImgs('img-out', ['data:image/png;base64,AAA', 'data:image/png;base64,BBB'], 'test', 'png');
  const imgs = d.querySelectorAll('#img-out img.result');
  ok(imgs.length === 2, '渲染出 2 张图片');
  ok(imgs[0].getAttribute('onclick') && imgs[0].getAttribute('onclick').includes('openLightbox'),
     '图片带 openLightbox 点击处理');

  // 3. 点击第一张 → 全屏层打开且显示对应图片
  if (typeof w.openLightbox === 'function') {
    w.openLightbox(['data:image/png;base64,AAA', 'data:image/png;base64,BBB'], 0);
    const lb = d.getElementById('lightbox');
    ok(lb.classList.contains('show') || lb.style.display !== 'none', '点击后全屏层可见');
    const lbImg = d.getElementById('lightbox-img');
    ok(!!lbImg && lbImg.src.includes('AAA'), '全屏层显示第 1 张图');

    // 4. 切换到下一张
    if (typeof w.lbNext === 'function') {
      w.lbNext();
      ok(lbImg.src.includes('BBB'), '可切换到第 2 张图');
    } else ok(false, '存在 lbNext 切换函数');

    // 5. 关闭
    if (typeof w.closeLightbox === 'function') {
      w.closeLightbox();
      ok(!lb.classList.contains('show') && lb.style.display === 'none', '关闭后全屏层隐藏');
    } else ok(false, '存在 closeLightbox 关闭函数');
  } else ok(false, '存在 openLightbox 函数');
} else ok(false, '存在 renderImgs 函数');

// 6. 键盘交互：Esc 关闭、方向键切换
console.log('== 键盘与边界交互 ==');
w.openLightbox(['data:image/png;base64,AAA', 'data:image/png;base64,BBB'], 0);
d.dispatchEvent(new w.KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
ok(d.getElementById('lightbox-img').src.includes('BBB'), '右方向键切到下一张');
d.dispatchEvent(new w.KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true }));
ok(d.getElementById('lightbox-img').src.includes('AAA'), '左方向键切到上一张');
d.dispatchEvent(new w.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
ok(!d.getElementById('lightbox').classList.contains('show'), 'Esc 关闭全屏');

// 7. 单图时隐藏导航按钮
w.openLightbox(['data:image/png;base64,AAA'], 0);
ok(d.getElementById('lb-next').style.display === 'none', '单图时隐藏切换按钮');
w.closeLightbox();

// 8. 点击遮罩空白处关闭
w.openLightbox(['data:image/png;base64,AAA', 'data:image/png;base64,BBB'], 0);
const lb = d.getElementById('lightbox');
ok((lb.getAttribute('onclick') || '').includes('closeLightbox'), '遮罩带关闭点击处理');
// jsdom 不编译内联 onclick，这里显式执行其表达式来模拟点击遮罩
const handler = w.eval('(function(event){' + lb.getAttribute('onclick') + '})');
handler.call(lb, { target: lb });
ok(!lb.classList.contains('show'), '点击遮罩空白处关闭');

console.log(`\n结果: ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
