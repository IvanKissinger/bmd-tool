"""优化点 2：文生图优先单次请求携带 n；失败时逐个补跑并保留已成功的图片。"""
import json
import re
import httpx
import app as appmod
from .conftest import b64_payload


def extract_n(request: httpx.Request):
    body = request.content.decode("utf-8", errors="ignore")
    if "application/json" in request.headers.get("content-type", ""):
        try:
            return json.loads(body).get("n")
        except Exception:
            return None
    m = re.search(r'name="n"\r\n\r\n(\d+)', body)
    return int(m.group(1)) if m else None


def gen_payload(n=1):
    return {"data": [{"b64_json": "a" * 8} for _ in range(n)]}


async def test_batch_single_request_when_supported(upstream, ac):
    calls = []

    def handler(request: httpx.Request):
        calls.append(extract_n(request))
        return httpx.Response(200, json=gen_payload(3))

    upstream.post(f"{appmod.BASE}/images/generations").mock(side_effect=handler)
    resp = await ac.post("/xwf/image/generate", data={"prompt": "cat", "n": "3", "api_key": "sk-test"})

    assert resp.status_code == 200, resp.text
    assert calls == [3], f"应单次请求携带 n=3，实际调用：{calls}"
    body = resp.json()
    assert body["count"] == 3
    assert body.get("partial") is not True


async def test_partial_success_keeps_generated_images(upstream, ac):
    calls = []

    def handler(request: httpx.Request):
        n = extract_n(request)
        calls.append(n)
        if n == 3:
            return httpx.Response(400, json={"error": {"message": "n unsupported"}})
        if len(calls) == 3:
            return httpx.Response(400, json={"error": {"message": "one failed"}})
        return httpx.Response(200, json=gen_payload(1))

    upstream.post(f"{appmod.BASE}/images/generations").mock(side_effect=handler)
    resp = await ac.post("/xwf/image/generate", data={"prompt": "cat", "n": "3", "api_key": "sk-test"})

    assert resp.status_code == 200, resp.text
    body = resp.json()
    assert body["count"] == 2, body
    assert body["partial"] is True, body
    assert body["failed"] == 1, body
    assert len(calls) == 4, calls


async def test_all_failed_returns_502(upstream, ac):
    upstream.post(f"{appmod.BASE}/images/generations").mock(
        return_value=httpx.Response(400, json={"error": {"message": "always bad"}})
    )
    resp = await ac.post("/xwf/image/generate", data={"prompt": "cat", "n": "2", "api_key": "sk-test"})
    assert resp.status_code == 502
    assert "always bad" in resp.text


async def test_n_is_clamped_to_4(upstream, ac):
    calls = []
    upstream.post(f"{appmod.BASE}/images/generations").mock(
        side_effect=lambda request: (calls.append(extract_n(request)), httpx.Response(200, json=gen_payload(4)))[1]
    )
    resp = await ac.post("/xwf/image/generate", data={"prompt": "cat", "n": "10", "api_key": "sk-test"})
    assert resp.status_code == 200
    assert calls == [4], calls


async def test_edit_with_n_also_batches(upstream, ac):
    calls = []
    upstream.post(f"{appmod.BASE}/images/edits").mock(
        side_effect=lambda request: (calls.append(extract_n(request)), httpx.Response(200, json=gen_payload(2)))[1]
    )
    resp = await ac.post(
        "/xwf/image/edit",
        data={"prompt": "x", "n": "2", "api_key": "sk-test"},
        files={"image": ("a.png", b"fake", "image/png")},
    )
    assert resp.status_code == 200
    assert calls == [2], calls
