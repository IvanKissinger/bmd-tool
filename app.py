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
import asyncio
import pathlib

import httpx
from fastapi import FastAPI, Form, UploadFile, File, Request
from fastapi.responses import HTMLResponse, Response, JSONResponse
from fastapi.middleware.cors import CORSMiddleware

BASE = "https://ai-platform.xwfintech.com/v1"
PORT = int(os.environ.get("PORT", "10000"))
ACCESS_PASSWORD = os.environ.get("BMD_ACCESS_PASSWORD", "").strip()

app = FastAPI(title="BMD小工具（网页版）")
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"], allow_methods=["*"], allow_headers=["*"],
)
client = httpx.AsyncClient(timeout=300.0)


def html_path():
    return pathlib.Path(__file__).with_name("web.html")


# ---- 访问口令网关：设置 BMD_ACCESS_PASSWORD 后，所有 API 必须带正确口令 ----
@app.middleware("http")
async def access_gate(request: Request, call_next):
    if ACCESS_PASSWORD:
        path = request.url.path
        # 首页与配置探测保持开放，便于前端知道"需要口令"并提示用户输入
        if path not in ("/", "/xwf/config"):
            if request.headers.get("X-Access-Password", "") != ACCESS_PASSWORD:
                return JSONResponse(
                    status_code=401,
                    content={"error": "访问口令不正确（请在页面顶部「访问口令」处填入管理员提供的口令）"},
                )
    return await call_next(request)


def resolve_key(request: Request, form_key: str = ""):
    auth = request.headers.get("Authorization", "")
    if auth.startswith("Bearer "):
        return auth[7:]
    if form_key:
        return form_key
    return ""


def parse_images(payload: dict):
    return ["data:image/png;base64," + it["b64_json"]
            for it in payload.get("data", []) if it.get("b64_json")]


async def proxy_to(target_url: str, key: str, *, json_body=None, data=None, files=None, retries: int = 1):
    """转发到平台；对 5xx / 网络异常做最多 retries 次重试（间隔 3s）。返回 httpx.Response 或异常对象。"""
    last = None
    for _ in range(retries + 1):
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


@app.get("/", response_class=HTMLResponse)
async def index():
    resp = HTMLResponse(html_path().read_text(encoding="utf-8"))
    resp.headers["Cache-Control"] = "no-store, no-cache, max-age=0, must-revalidate"
    return resp


@app.get("/xwf/config")
async def get_cfg():
    return {
        "access_protected": bool(ACCESS_PASSWORD),
        "base": "",  # 网页版 API 与页面同源，前端无需填地址
    }


async def _one_gen(key, model, prompt, size, extra, imgs):
    """单次生成/编辑请求，返回 {"images":[...]} 或 {"error":"..."}。"""
    if imgs:
        fkey = "image" if len(imgs) == 1 else "image[]"
        files = [(fkey, (name, raw, ct)) for (name, raw, ct) in imgs]
        # 平台默认返回 url 字段，而本工具 parse_images 只认 b64_json —— 必须显式要回 b64
        data = {"model": model, "prompt": prompt, "size": size,
                "response_format": "b64_json", **extra}
        r = await proxy_to(f"{BASE}/images/edits", key, data=data, files=files, retries=1)
    else:
        body = {"model": model, "prompt": prompt, "size": size,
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
    n = max(1, min(int(n), 4))
    imgs = []
    for f in (image or []):
        if f and f.filename:
            raw = await f.read()
            if raw:
                imgs.append((f.filename, raw, f.content_type or "image/png"))
    extra = {}
    for k, v in (("quality", quality), ("background", background), ("output_format", output_format)):
        if v:
            extra[k] = v
    if imgs and input_fidelity:
        extra["input_fidelity"] = input_fidelity
    sem = asyncio.Semaphore(3)

    async def _run():
        async with sem:
            return await _one_gen(key, model, prompt, size, dict(extra), imgs)

    results = await asyncio.gather(*[_run() for _ in range(n)])
    images_out = []
    for res in results:
        if "error" in res:
            return JSONResponse(status_code=502, content={"error": res["error"]})
        images_out.extend(res.get("images", []))
    return {"images": images_out, "model": model,
            "from_reference": bool(imgs), "ref_count": len(imgs), "count": len(images_out)}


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
    raw = await image.read()
    files = {"image": (image.filename, raw, image.content_type or "image/png")}
    data = {"model": model, "prompt": prompt, "n": n}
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
    raw = await file.read()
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
    try:
        body = resp.json()
        msg = (body.get("error", {}) or {}).get("message") or body.get("message") or json.dumps(body, ensure_ascii=False)
    except Exception:
        msg = resp.text or f"HTTP {resp.status_code}"
    return JSONResponse(status_code=resp.status_code, content={"error": msg})


if __name__ == "__main__":
    import uvicorn
    print(f"[BMD小工具·网页版] 监听 0.0.0.0:{PORT}"
          + (f" | 已启用访问口令" if ACCESS_PASSWORD else " | 未设访问口令（建议部署时配置 BMD_ACCESS_PASSWORD）"))
    uvicorn.run(app, host="0.0.0.0", port=PORT)