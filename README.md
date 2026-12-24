# BMD 小工具（网页版）

给品牌市场部同事共用的网页 AI 工具：文生图 / 参考图编辑 / 多图合成、语音转文字、语音合成。浏览器打开即用，直连公司平台 `ai-platform.xwfintech.com`，不经过第三方。

## 特性

- **密钥不落服务器**：每位同事在页面填自己的 `sk-` 密钥，仅随请求转发，服务器不存储。
- **访问口令网关**：部署时设置口令后，所有 API 需带正确口令，防止公网被外人白嫖额度。
- **图像**：文生图 / 1 张参考图编辑 / 多图合成；支持尺寸、质量、背景、输出格式、参考图关联性。
- **语音**：`credit-asr` 转写（支持热词）、`IndexTTS-1.5` 合成（可选音色）。
- **健壮性**：批量优先生成 + 失败逐个补跑 + 部分成功保留；上传大小限制；连接池上限；健康检查端点。
- **全屏预览**：生成的图片点击即可全屏查看，支持上一张/下一张切换、键盘方向键与 Esc、下载原图。
- **资产侧栏**：生成图片可一键「存入资产」，暂存在本机浏览器（最多 60 张，刷新后仍可用）；侧栏支持全屏查看、下载、删除、清空，以及复用为参考图继续编辑。
- **粘贴参考图**：参考图区有醒目的虚线粘贴框，点击可多选文件，或按 `Ctrl+V` 把截图/图片贴入；框内即时显示已粘贴图片的缩略图，可单独移除（自动过滤非图片、去重、上限 10 张）。
- **图像工作台**：把图像创作拆成「① 文生图 → ② 参考图编辑」两个模式。文生图结果下方有「继续编辑」，一键把成品送入参考图编辑继续加工（自动切到编辑模式并加入参考图），两个模式的提示词互不覆盖。
- **规则命名**：生成后按「前缀 + 起始序号」自动顺序命名（如 A1/A2/A3，扩展名跟随输出格式）；每张图下方有文件名输入框，下载前可单独改名，存入资产与全屏预览下载均沿用该文件名。

## 本地运行

```bash
python -m pip install -r requirements.txt
# 可选：设置访问口令
export BMD_ACCESS_PASSWORD=你的口令
uvicorn app:app --host 0.0.0.0 --port 10000
```

浏览器打开 `http://localhost:10000`。

## 部署

- **Render**：`render.yaml` 已配置免费套餐、Python 3.12、`healthCheckPath: /health`。在 Render 控制台填 `BMD_ACCESS_PASSWORD` 环境变量即可。
- **Docker**：`docker build -t bmd-tool . && docker run -p 10000:10000 -e BMD_ACCESS_PASSWORD=... bmd-tool`。镜像以非 root 用户运行，并带 `HEALTHCHECK`。

## 环境变量

| 变量 | 默认值 | 说明 |
| --- | --- | --- |
| `BMD_ACCESS_PASSWORD` | 空 | 访问口令；设置后所有 API 需带 `X-Access-Password` 头 |
| `PORT` | `10000` | 监听端口（Render 等平台自动注入） |
| `BMD_MAX_UPLOAD_MB` | `16` | 单个上传文件大小上限（MB），防止内存被占满 |
| `BMD_UPSTREAM` | `https://ai-platform.xwfintech.com/v1` | 上游平台地址，可覆盖以切换部署环境 |

> **WAF 说明**：Render 机房 IP 访问平台时会被腾讯云 WAF 拦截（403「您的请求已中断」）。页面顶部有「浏览器直连公司平台」开关，勾选后请求由你的浏览器直接发往平台，不经过 Render，可绕过此拦截；若主界面仍走服务器代理，可在该模式下使用。

## 测试

```bash
# 后端
pip install pytest pytest-asyncio respx
python -m pytest tests/ -q
# 前端（全屏预览、资产侧栏、粘贴参考图、粘贴区预览、规则命名、图像工作台 DOM 测试）
npm install
npm test
```

CI（GitHub Actions）在 push / PR 时自动运行后端与前端两套测试。

## UI/UX 设计系统

本项目使用 `ui-ux-pro-max` 技能（用户级安装在 `~/.workbuddy/skills/ui-ux-pro-max`）辅助 UI 决策。针对本工具生成的设计系统与依据保存在 `design-system/BMD-DESIGN-SYSTEM.md`。据此对 `web.html` 做的改进：

- **视觉**：语义化 CSS token、渐变顶栏与品牌标识、分区卡片标题、分段式标签页、按钮分级；SVG 图标替代 emoji。
- **无障碍**：可见键盘焦点环（WCAG 2.4.7）、`prefers-reduced-motion` 支持、语义色不单独表意、正文行高 1.5–1.75。
- **排版**（技能 Layout/Typography）：4/8px 间距系统、字号阶梯（12/14/16/18/24/32）、移动端正文 ≥16px、系统断点、等宽数字防布局跳动、长文本安全换行。
- **动效**（技能 Animation）：统一时长/缓动 token（`--dur-*`/`--ease-*`）、只动 transform/opacity、卡片与结果错开入场（stagger）、全屏层 scale+fade 入场、按压缩放反馈、退出快于进入、z-index 分层。

UI/UX 约束由 `tests/ui-a11y.test.js`（41 项）守护。

## 目录结构

```
app.py           FastAPI 后端：口令网关、平台代理、四个 API
web.html         单文件前端（原生 HTML/CSS/JS）
requirements.txt 精确锁定的运行依赖
Dockerfile       非 root + 健康检查的容器镜像
render.yaml      Render 部署配置
tests/           回归测试（覆盖 5 项优化）
```
