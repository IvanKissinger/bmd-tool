// UI/UX 优化验证：依据 ui-ux-pro-max 技能的建议（语义 token、焦点可见、reduced-motion、无 emoji 图标）
const fs = require('fs');
const path = require('path');
const html = fs.readFileSync(path.join(__dirname, '..', 'web.html'), 'utf-8');
let passed = 0, failed = 0;
function ok(cond, name) {
  if (cond) { passed++; console.log('  PASS', name); }
  else { failed++; console.log('  FAIL', name); }
}

console.log('== 语义 token 体系 ==');
['--bg','--card','--primary','--text','--muted','--border','--ok','--warn','--err','--sp-1','--radius','--shadow','--ring']
  .forEach(v => ok(html.includes(v + ':'), '定义 token ' + v));

console.log('== 键盘焦点可见 ==');
ok(/:focus-visible/.test(html), '存在 :focus-visible 规则');
ok(/--ring/.test(html) && /focus-visible[\s\S]{0,200}--ring/.test(html), '焦点使用可见焦点环');

console.log('== 减少动效偏好 ==');
ok(/@media \(prefers-reduced-motion: reduce\)/.test(html), '尊重 prefers-reduced-motion');

console.log('== 无 emoji 当图标 ==');
ok(!html.includes('ℹ️') && !html.includes('⚠️'), 'banner 与提示未使用 emoji 图标');
ok(/<svg[^>]*viewBox/.test(html), '使用内联 SVG 图标');

console.log('== 可读性与语义 ==');
ok(/line-height:1\.(55|6)/.test(html), '正文行高在 1.5–1.75 区间');
ok(/word-break:break-word/.test(html), '结果区长文本安全换行');
ok(/font-variant-numeric:tabular-nums/.test(html), '数字用等宽（tabular-nums）防布局跳动');

console.log('== 排版 token 与响应式 ==');
['--fs-xs','--fs-sm','--fs-base','--fs-md','--fs-lg','--fs-xl','--fs-2xl'].forEach(v =>
  ok(html.includes(v + ':'), '字号阶梯 ' + v));
ok(/@media \(max-width:640px\)/.test(html), '存在移动端断点');
ok(/max-width:640px[\s\S]{0,200}font-size:var\(--fs-md\)/.test(html), '移动端正文放大到 16px');

console.log('== 动效 token 与规则 ==');
['--dur-fast','--dur-base','--dur-slow','--ease-out','--ease-in','--z-modal'].forEach(v =>
  ok(html.includes(v + ':'), '动效/层级 token ' + v));
ok(/@keyframes riseIn/.test(html), '卡片/网格入场动画存在');
ok(/@keyframes lbIn/.test(html), '全屏层 scale 入场动画存在');
ok(/animation-delay:40ms/.test(html) && /animation-delay:80ms/.test(html), '列表错开入场（stagger）');
ok(/:active[^}]*scale\(\.96\)/.test(html), '按压缩放反馈（scale-feedback）');
ok(/transform:translateY\(10px\)/.test(html) && /transform:scale\(\.94\)/.test(html), '动画仅用 transform（性能）');

console.log(`\n结果: ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
