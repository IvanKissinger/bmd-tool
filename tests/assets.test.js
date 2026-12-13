// 资产侧栏功能 DOM 测试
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
  w.fetch = () => Promise.reject(new Error('no network in test'));
  w.confirm = () => true;
  w.alert = () => {};
  if (w.URL && !w.URL.createObjectURL) w.URL.createObjectURL = () => 'blob:mock';
  if (w.URL && !w.URL.revokeObjectURL) w.URL.revokeObjectURL = () => {};
  const scripts = [...w.document.querySelectorAll('script')];
  scripts.forEach(s => { try { w.eval(s.textContent); } catch (e) { console.log('script err:', e.message); } });
  return dom;
}

(async () => {
  const dom = makeDom();
  const w = dom.window;
  const d = w.document;

  console.log('== 资产侧栏结构 ==');
  ok(!!d.getElementById('asset-sidebar'), '存在资产侧栏容器');
  ok(!!d.getElementById('asset-toggle'), '存在侧栏开关按钮');
  ok(!!d.getElementById('asset-list'), '存在资产列表容器');

  console.log('== 收藏与持久化 ==');
  ok(typeof w.addAsset === 'function', '存在 addAsset 函数');
  if (typeof w.addAsset === 'function') {
    w.addAsset('data:image/png;base64,AAA', 'png', '猫');
    w.addAsset('data:image/png;base64,BBB', 'png', '狗');
    ok(w.assets.length === 2, '两张图已收藏到资产数组');
    ok(!!w.localStorage.getItem('bmd_assets'), '资产已写入本地存储');
    ok(d.querySelectorAll('#asset-list .as-item').length === 2, '侧栏渲染出 2 个资产项');

    // 去重
    w.addAsset('data:image/png;base64,AAA', 'png');
    ok(w.assets.length === 2, '重复收藏同一张图不会重复添加');

    console.log('== 查看 / 删除 / 清空 ==');
    const id = w.assets[0].id; // 最新收藏（BBB）在最前
    if (typeof w.viewAsset === 'function') {
      w.viewAsset(id);
      ok(d.getElementById('lightbox').classList.contains('show'), '点击资产可打开全屏预览');
      ok((d.getElementById('lightbox-img').getAttribute('src')||'').includes('BBB'), '全屏显示对应资产图片');
      w.closeLightbox();
    } else ok(false, '存在 viewAsset 函数');

    if (typeof w.removeAsset === 'function') {
      w.removeAsset(id);
      ok(w.assets.length === 1, '可删除单个资产');
    } else ok(false, '存在 removeAsset 函数');

    if (typeof w.clearAssets === 'function') {
      w.clearAssets();
      ok(w.assets.length === 0, '可清空全部资产');
      ok(d.querySelectorAll('#asset-list .as-item').length === 0, '清空后侧栏无资产项');
    } else ok(false, '存在 clearAssets 函数');
  }

  console.log('== 生成结果区的收藏入口 ==');
  if (typeof w.renderImgs === 'function') {
    w.renderImgs('img-out', ['data:image/png;base64,CCC'], 'test', 'png');
    ok(d.getElementById('img-out').innerHTML.includes('addAsset'), '生成图片带「存入资产」按钮');
  } else ok(false, '存在 renderImgs 函数');

  console.log('== 复用为参考图 ==');
  if (typeof w.reuseAsset === 'function') {
    w.addAsset('data:image/png;base64,DDD', 'png');
    const id2 = w.assets[0].id;
    w.fetch = (url) => Promise.resolve({ blob: () => Promise.resolve(new w.Blob(['img'], { type: 'image/png' })) });
    await w.reuseAsset(id2);
    await tick(); await tick();
    ok((d.getElementById('img-count').textContent || '').includes('已选 1/10'), '复用资产后加入参考图列表');
  } else ok(false, '存在 reuseAsset 函数');

  console.log('== 存储配额兜底 ==');
  if (typeof w.addAsset === 'function') {
    const orig = w.localStorage.setItem.bind(w.localStorage);
    w.localStorage.setItem = () => { const e = new Error('quota'); e.name = 'QuotaExceededError'; throw e; };
    const before = w.assets.length;
    w.addAsset('data:image/png;base64,EEE', 'png');
    ok(w.assets.length === before + 1, '本地存储写满时内存资产仍可添加');
    w.localStorage.setItem = orig;
  }

  console.log(`\n结果: ${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
})();
