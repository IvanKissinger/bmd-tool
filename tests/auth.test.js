// 访问口令（页面内并排填写，不再整页登录墙）DOM 测试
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
const tick2 = async () => { for (let i = 0; i < 8; i++) await tick(); };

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
  // 模拟一个设了口令、且本机尚未登录的服务端
  const dom = makeDom();
  const w = dom.window, d = w.document;
  let authed = false;
  const calls = [];
  w.fetch = async (url, opts) => {
    calls.push({ url, opts });
    if (url === '/xwf/config') {
      return { ok: true, status: 200, json: async () => ({ access_protected: true, authed }) };
    }
    if (url === '/xwf/login') {
      const pw = String((opts && opts.body && opts.body.get) ? opts.body.get('password') : '');
      if (pw === 'good-pw') { authed = true; return { ok: true, status: 200, json: async () => ({ ok: true }) }; }
      return { ok: false, status: 401, json: async () => ({ error: '访问口令不正确，请核对后重试。' }) };
    }
    if (url === '/xwf/logout') { authed = false; return { ok: true, status: 200, json: async () => ({ ok: true }) }; }
    if (String(url).includes('/models')) return { ok: true, status: 200, headers: { get: () => 'application/json' } };
    if (String(url).includes('/images/generations')) {
      return { ok: true, status: 200, headers: { get: () => 'application/json' }, json: async () => ({ data: [{ b64_json: 'QUJD' }] }) };
    }
    return { ok: true, status: 200, headers: { get: () => 'application/json' }, json: async () => ({}) };
  };
  await w.loadAuthStatus();
  await tick2();

  console.log('== 口令栏必须真的可见（防止被 CSS display:none 压住） ==');
  ok(!/#pw-field\s*\{[^}]*display\s*:\s*none/.test(html), 'CSS 里没有会覆盖内联样式的 #pw-field{display:none} 规则');
  ok(d.getElementById('pw-field').style.display === 'block', '显示时内联样式明确为 block');

  console.log('== 口令与密钥并排，不再整页登录墙 ==');
  ok(!!d.querySelector('.cfg #key'), 'API 密钥输入框在连接配置内');
  ok(!!d.querySelector('.cfg #pw-field #pw'), '访问口令输入框也在连接配置内');
  ok(d.getElementById('pw-field').style.display !== 'none', '设了口令时口令栏显示');
  ok((d.getElementById('auth-status').textContent || '').includes('未通过'), '状态提示为「未通过」');
  ok(/访问口令/.test(d.getElementById('pw-field').textContent || ''), '口令栏标签写明「访问口令」');

  console.log('== 没填口令就点生成：拦住、不请求平台 ==');
  d.getElementById('key').value = 'sk-abc';
  d.getElementById('img-prompt').value = '一只猫';
  d.getElementById('pw').value = '';
  calls.length = 0;
  await w.genImage();
  await tick2();
  ok(!calls.some(c => String(c.url).includes('ai-platform')), '未填写口令时不发平台请求');
  ok((d.getElementById('img-out').textContent || '').includes('口令'), '给出访问口令提示');

  console.log('== 错口令：提示不正确，不进入 ==');
  d.getElementById('pw').value = 'bad-pw';
  await w.unlock();
  await tick2();
  ok((d.getElementById('auth-status').textContent || '').includes('口令不正确'), '错口令给出提示');
  ok(w.authState && w.authState.authed === false, '未通过状态');

  console.log('== 正确口令：通过后记住，生成照常直连平台 ==');
  d.getElementById('pw').value = 'good-pw';
  const okUnlock = await w.unlock();
  await tick2();
  ok(okUnlock === true && w.authState.authed === true, '正确口令通过校验');
  ok((d.getElementById('auth-status').textContent || '').includes('已通过'), '状态显示已通过');
  ok(d.getElementById('pw').value === '', '通过后清空口令输入框（不留在页面里）');
  calls.length = 0;
  await w.genImage();
  await tick2();
  ok(calls.some(c => String(c.url) === 'https://ai-platform.xwfintech.com/v1/images/generations'), '通过后生成仍由浏览器直连平台');
  ok(!calls.some(c => String(c.url).startsWith('/xwf/image')), '生成不经过后端代理');

  console.log('== 退出登录：回到未通过状态 ==');
  await w.lockOut();
  await tick2();
  ok(w.authState.authed === false, '退出后 authed=false');
  ok((d.getElementById('auth-status').textContent || '').includes('未通过'), '状态回到未通过');
  ok(calls.some(c => c.url === '/xwf/logout'), '调用过 /xwf/logout');

  console.log('== 无口令（本地预览/服务端未设口令）：不显示口令栏，页面照常 ==');
  const dom2 = makeDom();
  const w2 = dom2.window, d2 = w2.document;
  w2.fetch = async (url) => {
    if (url === '/xwf/config') return { ok: true, status: 200, json: async () => ({ access_protected: false, authed: true }) };
    return { ok: true, status: 200, headers: { get: () => 'application/json' }, json: async () => ({}) };
  };
  await w2.loadAuthStatus();
  await tick2();
  ok(d2.getElementById('pw-field').style.display === 'none', '无口令时隐藏口令输入框');
  ok(d2.getElementById('auth-status').style.display === 'none', '无口令时不显示口令状态');
  ok((await w2.ensureAuthed()) === true, '无口令时直接放行');

  console.log('== 连接测试：口令未通过时不请求平台 ==');
  const dom3 = makeDom();
  const w3 = dom3.window, d3 = w3.document;
  const calls3 = [];
  w3.fetch = async (url) => {
    calls3.push(url);
    if (url === '/xwf/config') return { ok: true, status: 200, json: async () => ({ access_protected: true, authed: false }) };
    if (url === '/xwf/login') return { ok: false, status: 401, json: async () => ({ error: '访问口令不正确，请核对后重试。' }) };
    return { ok: true, status: 200 };
  };
  await w3.loadAuthStatus();
  await tick2();
  d3.getElementById('key').value = 'sk-abc';
  d3.getElementById('pw').value = 'wrong';
  calls3.length = 0;
  await w3.testConn();
  await tick2();
  ok(!calls3.some(u => String(u).includes('ai-platform')), '口令未通过时不请求公司平台');
  ok((d3.getElementById('cfg-status').textContent || '').includes('口令'), '连接状态提示先去填口令');

  console.log(`\n结果: ${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
})();
