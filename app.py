"""
BMD小工具 —— 网页多用户版（部署到公网/内网服务器，同事浏览器打开即用）
- 同事各自在浏览器填写自己的 API 密钥（sk-），随请求发送，服务器不存储任何密钥
- 访问口令：设置环境变量 BMD_ACCESS_PASSWORD 后，所有 API 调用需带正确口令（X-Access-Password 头）
- 直连 ai-platform.xwfintech.com（新希望金融科技），不经过第三方
- 启动：uvicorn app:app --host 0.0.0.0 --port $PORT（Render 等平台注入 PORT）

相比本地 exe 版的差异：
  · 去掉"把密钥存到服务端 config.json"（改为每用户浏览器自带 key）
  · 去掉端口扫描 / 杀旧进程 / 自动开浏览器（那是单机 exe 的逻辑）
  · 加访问口令网关，避免公网被外人白嫖额度
功能同本地版：图像 gpt-image-2（含 b64_json 修复）、语音转文字 credit-asr、语音合成 IndexTTS-1.5
"""
import os
import sys
import json
import hmac
import hashlib
import asyncio
import pathlib

import httpx
from fastapi import FastAPI, Form, UploadFile, File, Request
from fastapi.responses import HTMLResponse, Response, JSONResponse
from fastapi.middleware.cors import CORSMiddleware

BASE = os.environ.get("BMD_UPSTREAM", "https://ai-platform.xwfintech.com/v1").rstrip("/")
PORT = int(os.environ.get("PORT", "10000"))
ACCESS_PASSWORD = os.environ.get("BMD_ACCESS_PASSWORD", "").strip()
# 单文件上传上限（默认 16MB，可用 BMD_MAX_UPLOAD_MB 调整），防止超大文件把内存打爆
MAX_UPLOAD_BYTES = int(os.environ.get("BMD_MAX_UPLOAD_MB", "16")) * 1024 * 1024

app = FastAPI(title="BMD小工具（网页版）")
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"], allow_methods=["*"], allow_headers=["*"],
)
# 显式连接池上限，避免并发请求无界创建连接
client = httpx.AsyncClient(
    timeout=300.0,
    limits=httpx.Limits(max_connections=100, max_keepalive_connections=20, keepalive_expiry=30.0),
)


def html_path():
    return pathlib.Path(__file__).with_name("web.html")


# ---- 访问口令网关（设置 BMD_ACCESS_PASSWORD 后启用） ----
# 两种通过方式：
#   1) 请求头 X-Access-Password: <口令>（脚本 / API 调用）
#   2) 登录后下发的 HttpOnly cookie（页面输入口令，点「进入」后持久有效）
# 首页、静态配置、健康检查、登录接口保持开放，便于前端引导用户输入口令。
COOKIE_NAME = "bmd_session"
_OPEN_PATHS = ("/", "/health", "/diag", "/xwf/config", "/xwf/login")


def _session_token() -> str:
    """由口令派生会话令牌（不存明文口令），改口令后旧会话自动失效。"""
    return hmac.new(ACCESS_PASSWORD.encode("utf-8"), b"bmd-tool-session-v1", hashlib.sha256).hexdigest()


def _is_authed(request: Request) -> bool:
    if not ACCESS_PASSWORD:
        return True
    hdr = request.headers.get("X-Access-Password", "")
    if hdr and hmac.compare_digest(hdr, ACCESS_PASSWORD):
        return True
    ck = request.cookies.get(COOKIE_NAME, "")
    if ck and hmac.compare_digest(ck, _session_token()):
        return True
    return False


@app.middleware("http")
async def access_gate(request: Request, call_next):
    if ACCESS_PASSWORD:
        path = request.url.path
        if path not in _OPEN_PATHS and not _is_authed(request):
            return JSONResponse(
                status_code=401,
                content={"error": "需要访问口令：请在页面顶部填入管理员提供的口令，点「进入」后再使用。"},
            )
    return await call_next(request)


@app.post("/xwf/login")
async def login(request: Request, password: str = Form("")):
    """校验访问口令并下发会话 cookie。"""
    if not ACCESS_PASSWORD:
        return {"ok": True, "access_protected": False}
    if not hmac.compare_digest(password or "", ACCESS_PASSWORD):
        return JSONResponse(status_code=401, content={"error": "访问口令不正确，请核对后重试。"})
    resp = JSONResponse({"ok": True, "access_protected": True})
    resp.set_cookie(
        COOKIE_NAME, _session_token(),
        max_age=60 * 60 * 24 * 30, httponly=True, samesite="lax", path="/",
        secure=request.url.scheme == "https",
    )
    return resp


@app.post("/xwf/logout")
async def logout():
    resp = JSONResponse({"ok": True})
    resp.delete_cookie(COOKIE_NAME, path="/")
    return resp


def resolve_key(request: Request, form_key: str = ""):
    auth = request.headers.get("Authorization", "")
    if auth.startswith("Bearer "):
        return auth[7:]
    if form_key:
        return form_key
    return ""


def key_is_ascii(key: str) -> bool:
    """密钥会放进 HTTP 头（Bearer），只能含 ASCII 可见字符；含中文/全角符号会导致编码错误。"""
    return bool(key) and all(32 <= ord(c) < 127 for c in key)


def bad_key_response():
    return JSONResponse(status_code=400, content={
        "error": "API 密钥格式不正确：其中含有非英文字符（中文、全角符号或全角空格）。请重新复制 sk- 密钥，确保只含英文、数字和常见符号后再试。"
    })


def parse_images(payload: dict):
    """解析平台返回的图片：优先 b64_json 转 data URI；兼容平台忽略格式参数时回落的 url。"""
    out = []
    for it in payload.get("data", []):
        if it.get("b64_json"):
            out.append("data:image/png;base64," + it["b64_json"])
        elif it.get("url"):
            out.append(it["url"])
    return out


async def proxy_to(target_url: str, key: str, *, json_body=None, data=None, files=None, retries: int = 1):
    """转发到平台；对 5xx / 网络异常做最多 retries 次重试（间隔 3s）。返回 httpx.Response 或异常对象。"""
    last = None
    for attempt in range(retries + 1):
        try:
            kw = {"headers": {"Authorization": f"Bearer {key}"}}
            if json_body is not None:
                kw["json"] = json_body
            if data is not None:
                kw["data"] = data
            if files is not None:
                kw["files"] = files
            r = await client.post(target_url, **kw)
            if r.status_code < 500:
                return r
            last = r  # 5xx：记下，准备重试
        except Exception as e:  # 网络异常
            last = e
        # 只有还要重试时才等待，最后一次失败直接返回，不多睡 3 秒
        if attempt < retries:
            await asyncio.sleep(3)
    return last


def upstream_msg(resp):
    """从平台错误响应里抽取可读信息（字符串）。"""
    try:
        body = resp.json()
        return (body.get("error", {}) or {}).get("message") or body.get("message") or json.dumps(body, ensure_ascii=False)
    except Exception:
        return resp.text or f"HTTP {resp.status_code}"


def no_key_response():
    return JSONResponse(status_code=400, content={"error": "未填写 API 密钥：请在页面顶部填写你自己的 sk- 密钥"})


def oversized_response():
    mb = MAX_UPLOAD_BYTES // (1024 * 1024)
    return JSONResponse(status_code=413, content={
        "error": f"上传文件过大（上限 {mb}MB），请压缩或裁剪后再试，避免服务端内存被占满"})


async def read_upload(f: UploadFile):
    """受控读取上传文件；超限返回 (None, 错误响应)，正常返回 (raw, None)。"""
    raw = await f.read()
    if len(raw) > MAX_UPLOAD_BYTES:
        return None, oversized_response()
    return raw, None


@app.get("/health")
async def health():
    """供容器/平台探活，无需口令。"""
    return {"status": "ok", "max_upload_mb": MAX_UPLOAD_BYTES // (1024 * 1024)}


@app.get("/diag")
async def diag():
    """连通性诊断：从运行本服务的机器看能否连到公司平台。不返回任何密钥。"""
    import socket, time
    info = {"platform": BASE}
    t0 = time.time()
    try:
        info["dns"] = socket.gethostbyname("ai-platform.xwfintech.com")
    except Exception as e:
        info["dns_error"] = f"{type(e).__name__}: {e}"[:200]
    try:
        r = await client.get(f"{BASE}/models", timeout=8.0)
        info["http_status"] = r.status_code
        info["content_type"] = r.headers.get("content-type", "")[:60]
        info["body_snippet"] = r.text[:2600].replace("\n", " ")
        info["waf"] = ("WAF" in r.text or "拦截" in r.text or "server" in r.headers.get("server", "").lower())
        info["headers"] = {k: v[:120] for k, v in r.headers.items() if k.lower() in ("server", "via", "x-cache", "cf-ray", "location", "set-cookie")}
        info["body_len"] = len(r.text)
    except Exception as e:
        info["error"] = f"{type(e).__name__}: {e}"[:300]
    info["elapsed_s"] = round(time.time() - t0, 2)
    return info


LOGIN_HTML = """<!DOCTYPE html>
<html lang="zh-CN"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>BMD 创意工具箱 · 访问口令</title>
<style>
  *{box-sizing:border-box}
  body{margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;
    font-family:-apple-system,"Segoe UI","Microsoft YaHei",sans-serif;
    background:radial-gradient(1200px 480px at 50% -160px,#dce7ff 0%,#f4f6fb 62%);color:#16202e}
  .box{width:100%;max-width:380px;background:#fff;border:1px solid #e3e8f0;border-radius:14px;
    box-shadow:0 10px 30px rgba(16,24,40,.1);padding:28px 26px;margin:16px}
  .brand{display:flex;align-items:center;gap:10px;margin-bottom:6px}
  .brand .logo{width:34px;height:34px;border-radius:10px;background:#eef2ff;color:#2f6bff;
    display:flex;align-items:center;justify-content:center}
  .brand b{font-size:17px}
  .sub{color:#5b6675;font-size:13px;margin:0 0 18px}
  label{display:block;font-size:13px;color:#5b6675;margin-bottom:6px}
  input{width:100%;padding:11px 12px;border:1px solid #cbd5e1;border-radius:8px;font-size:15px}
  input:focus{outline:none;border-color:#2f6bff;box-shadow:0 0 0 3px rgba(47,107,255,.25)}
  button{width:100%;margin-top:14px;padding:12px;border:0;border-radius:8px;background:#2f6bff;color:#fff;
    font-size:15px;font-weight:600;cursor:pointer}
  button:hover{background:#1d4ed8}
  button:disabled{opacity:.6;cursor:not-allowed}
  .err{color:#dc2626;font-size:13px;margin-top:10px;min-height:18px}
</style></head>
<body>
<div class="box">
  <div class="brand">
    <span class="logo"><svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="3" width="18" height="18" rx="3"/><circle cx="8.5" cy="8.5" r="1.5"/><path d="M21 15l-5-5L5 21"/></svg></span>
    <b>BMD 创意工具箱</b>
  </div>
  <p class="sub">请输入管理员提供的访问口令后进入。</p>
  <form id="f">
    <label for="pw">访问口令</label>
    <input id="pw" type="password" autocomplete="current-password" placeholder="输入访问口令" required autofocus>
    <button id="b" type="submit">进入</button>
    <div class="err" id="err"></div>
  </form>
</div>
<script>
document.getElementById('f').addEventListener('submit', async (e) => {
  e.preventDefault();
  const b = document.getElementById('b'), err = document.getElementById('err');
  b.disabled = true; err.textContent = '';
  try {
    const fd = new FormData(); fd.append('password', document.getElementById('pw').value);
    const r = await fetch('/xwf/login', {method: 'POST', body: fd});
    const j = await r.json().catch(() => ({}));
    if (!r.ok) { err.textContent = j.error || '口令不正确'; b.disabled = false; return; }
    location.reload();
  } catch (ex) { err.textContent = '请求失败：' + ex.message; b.disabled = false; }
});
</script>
</body></html>"""


@app.get("/", response_class=HTMLResponse)
async def index(request: Request):
    # 设了口令且未通过校验：只返回登录页，应用本身不下发
    if ACCESS_PASSWORD and not _is_authed(request):
        resp = HTMLResponse(LOGIN_HTML)
    else:
        resp = HTMLResponse(html_path().read_text(encoding="utf-8"))
    resp.headers["Cache-Control"] = "no-store, no-cache, max-age=0, must-revalidate"
    return resp


@app.get("/xwf/config")
async def get_cfg(request: Request):
    return {
        "access_protected": bool(ACCESS_PASSWORD),
        "authed": _is_authed(request),
        "base": "",  # 网页版 API 与页面同源，前端无需填地址
    }


@app.post("/xwf/verify")
async def verify(request: Request, api_key: str = Form("")):
    """连接测试：真实验证访问口令（网关已校验）与 API 密钥是否可用。"""
    key = resolve_key(request, api_key)
    if not key:
        return no_key_response()
    if not key_is_ascii(key):
        return bad_key_response()
    try:
        r = await client.get(f"{BASE}/models", headers={"Authorization": f"Bearer {key}"}, timeout=15.0)
    except Exception as e:
        return JSONResponse(status_code=502, content={"error": f"代理请求失败：{e}"})
    if r.status_code == 200:
        return {"ok": True}
    if r.status_code == 401:
        return JSONResponse(status_code=401, content={"error": "API 密钥无效或已过期，请重新复制 sk- 密钥"})
    if r.status_code == 403 or "WAF" in r.text or "拦截" in r.text:
        return JSONResponse(status_code=502, content={"error": "平台拒绝了本服务器的请求（可能被 WAF 拦截），请稍后重试或联系管理员"})
    return JSONResponse(status_code=502, content={"error": upstream_msg(r)})


async def _one_gen(key, model, prompt, size, extra, imgs, n=1):
    """单次生成/编辑请求（可一次要 n 张），返回 {"images":[...]} 或 {"error":"..."}。"""
    if imgs:
        fkey = "image" if len(imgs) == 1 else "image[]"
        files = [(fkey, (name, raw, ct)) for (name, raw, ct) in imgs]
        # 平台默认返回 url 字段，而本工具 parse_images 只认 b64_json —— 必须显式要回 b64
        data = {"model": model, "prompt": prompt, "size": size, "n": n,
                "response_format": "b64_json", **extra}
        r = await proxy_to(f"{BASE}/images/edits", key, data=data, files=files, retries=1)
    else:
        body = {"model": model, "prompt": prompt, "size": size, "n": n,
                "response_format": "b64_json", **extra}
        r = await proxy_to(f"{BASE}/images/generations", key, json_body=body, retries=1)
    if isinstance(r, Exception):
        return {"error": f"代理请求失败：{r}"}
    if r.status_code != 200:
        return {"error": upstream_msg(r)}
    return {"images": parse_images(r.json())}


@app.post("/xwf/image/generate")
async def image_generate(
    request: Request,
    prompt: str = Form(...),
    model: str = Form("gpt-image-2"),
    size: str = Form("1024x1024"),
    n: int = Form(1),
    quality: str = Form(""),
    background: str = Form(""),
    output_format: str = Form(""),
    input_fidelity: str = Form(""),
    image: list[UploadFile] = File(None),
    api_key: str = Form(""),
):
    """文生图 / 多参考图生成。上传 1 张图=参考图编辑；多张图=多图合成。"""
    key = resolve_key(request, api_key)
    if not key:
        return no_key_response()
    if not key_is_ascii(key):
        return bad_key_response()
    n = max(1, min(int(n), 4))
    imgs = []
    for f in (image or []):
        if f and f.filename:
            raw, err = await read_upload(f)
            if err:
                return err
            if raw:
                imgs.append((f.filename, raw, f.content_type or "image/png"))
    extra = {}
    for k, v in (("quality", quality), ("background", background), ("output_format", output_format)):
        if v:
            extra[k] = v
    if imgs and input_fidelity:
        extra["input_fidelity"] = input_fidelity
    # 策略：优先单次请求要 n 张（省配额/连接）；若平台不支持批量或返回不足，
    # 再逐个补跑缺失张数。部分失败时保留已成功的图，而不是整批 502 丢光。
    first = await _one_gen(key, model, prompt, size, dict(extra), imgs, n=n)
    images_out = list(first.get("images", []))
    failures = []

    if "error" in first:
        failures.append(first["error"])
    if len(images_out) < n:
        missing = n - len(images_out)
        sem = asyncio.Semaphore(3)

        async def _run():
            async with sem:
                return await _one_gen(key, model, prompt, size, dict(extra), imgs, n=1)

        for res in await asyncio.gather(*[_run() for _ in range(missing)]):
            if "error" in res:
                failures.append(res["error"])
            else:
                images_out.extend(res.get("images", []))

    if not images_out:
        return JSONResponse(status_code=502, content={"error": failures[0] if failures else "生成失败"})

    result = {"images": images_out, "model": model,
              "from_reference": bool(imgs), "ref_count": len(imgs), "count": len(images_out)}
    if failures:
        # failed 指用户实际少拿到的张数（批量失败后若已补跑成功则不算损失）
        result.update({"partial": True,
                       "failed": max(0, n - len(images_out)),
                       "errors": failures[:5]})
    return result


@app.post("/xwf/image/edit")
async def image_edit(
    request: Request,
    image: UploadFile = File(...),
    prompt: str = Form(...),
    model: str = Form("gpt-image-2"),
    size: str = Form(""),
    n: int = Form(1),
    api_key: str = Form(""),
):
    """图生图 / 编辑。"""
    key = resolve_key(request, api_key)
    if not key:
        return no_key_response()
    if not key_is_ascii(key):
        return bad_key_response()
    raw, err = await read_upload(image)
    if err:
        return err
    files = {"image": (image.filename, raw, image.content_type or "image/png")}
    # 平台 edits 默认返回 url，而前端只认 b64_json —— 与 generate 一样显式要求回传 b64
    data = {"model": model, "prompt": prompt, "n": n,
            "response_format": "b64_json"}
    if size and model.startswith("gpt-image"):
        data["size"] = size
    r = await proxy_to(f"{BASE}/images/edits", key, data=data, files=files, retries=1)
    if isinstance(r, Exception):
        return JSONResponse(status_code=502, content={"error": f"代理请求失败：{r}"})
    if r.status_code != 200:
        return upstream_error(r)
    return {"images": parse_images(r.json()), "model": model}


@app.post("/xwf/audio/transcribe")
async def audio_transcribe(
    request: Request,
    file: UploadFile = File(...),
    model: str = Form("credit-asr"),
    prompt: str = Form(""),
    api_key: str = Form(""),
):
    key = resolve_key(request, api_key)
    if not key:
        return no_key_response()
    if not key_is_ascii(key):
        return bad_key_response()
    raw, err = await read_upload(file)
    if err:
        return err
    if not raw:
        return JSONResponse(status_code=400, content={"error": "未收到音频文件，请先选择文件"})
    ct = file.content_type or "audio/wav"
    files = {"file": (file.filename or "audio.wav", raw, ct)}
    data = {"model": model}
    if prompt:
        data["prompt"] = prompt
    r = await proxy_to(f"{BASE}/audio/transcriptions", key, data=data, files=files, retries=1)
    if isinstance(r, Exception):
        return JSONResponse(status_code=502, content={"error": f"代理请求失败：{r}"})
    if r.status_code != 200:
        return upstream_error(r)
    return r.json()


@app.post("/xwf/audio/tts")
async def audio_tts(
    request: Request,
    input: str = Form(...),
    model: str = Form("IndexTTS-1.5"),
    voice: str = Form(""),
    api_key: str = Form(""),
):
    key = resolve_key(request, api_key)
    if not key:
        return no_key_response()
    if not key_is_ascii(key):
        return bad_key_response()
    body = {"model": model, "input": input}
    if voice:
        body["voice"] = voice
    r = await proxy_to(f"{BASE}/audio/speech", key, json_body=body, retries=1)
    if isinstance(r, Exception):
        return JSONResponse(status_code=502, content={"error": f"代理请求失败：{r}"})
    if r.status_code == 200:
        if not r.content or len(r.content) < 1024:
            return JSONResponse(status_code=502, content={
                "error": "语音合成返回了空音频（平台侧 200 但无内容），请稍后重试；若持续出现，可换更长一点的文本"
            })
        return Response(content=r.content, media_type="audio/wav")
    return upstream_error(r)


def upstream_error(resp):
    """把平台错误响应转成 JSONResponse，错误文案与 upstream_msg 保持同一来源。"""
    return JSONResponse(status_code=resp.status_code, content={"error": upstream_msg(resp)})


if __name__ == "__main__":
    import uvicorn
    print(f"[BMD小工具·网页版] 监听 0.0.0.0:{PORT}"
          + (f" | 已启用访问口令" if ACCESS_PASSWORD else " | 未设访问口令（建议部署时配置 BMD_ACCESS_PASSWORD）"))
    uvicorn.run(app, host="0.0.0.0", port=PORT)