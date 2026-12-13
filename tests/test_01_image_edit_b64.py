"""优化点 1：/xwf/image/edit 必须显式要求 b64_json，并把返回图正确解析给前端。"""
import httpx
import app as appmod
from .conftest import b64_payload


async def test_edit_requests_b64_json_and_returns_images(upstream, ac):
    captured = {}

    def handler(request: httpx.Request):
        captured["body"] = request.content.decode("utf-8", errors="ignore")
        return httpx.Response(200, json=b64_payload(2))

    upstream.post(f"{appmod.BASE}/images/edits").mock(side_effect=handler)

    resp = await ac.post(
        "/xwf/image/edit",
        data={"prompt": "把猫变成水彩风", "api_key": "sk-test"},
        files={"image": ("cat.png", b"\x89PNG\r\n\x1a\nfake", "image/png")},
    )
    assert resp.status_code == 200, resp.text
    body = resp.json()

    # 关键断言 1：必须在表单里显式要求 b64_json
    assert "response_format" in captured["body"], (
        "edit 请求没有携带 response_format，平台默认返回 url，parse_images 将拿到空数组"
    )
    assert "b64_json" in captured["body"]

    # 关键断言 2：两图必须被解析成 data URI 返回
    assert len(body["images"]) == 2, body
    assert all(img.startswith("data:image/png;base64,") for img in body["images"]), body


async def test_parse_images_falls_back_to_url(upstream, ac):
    """平台若忽略 response_format 而回传 url，也不能把图片丢掉。"""
    upstream.post(f"{appmod.BASE}/images/edits").mock(
        return_value=httpx.Response(200, json={"data": [{"url": "https://img.example/a.png"}]})
    )
    resp = await ac.post(
        "/xwf/image/edit",
        data={"prompt": "x", "api_key": "sk-test"},
        files={"image": ("a.png", b"fake", "image/png")},
    )
    assert resp.status_code == 200
    assert resp.json()["images"] == ["https://img.example/a.png"]


async def test_edit_upstream_error_is_json(upstream, ac):
    """非 200 时应返回结构化 JSON 错误，而不是抛异常。"""
    upstream.post(f"{appmod.BASE}/images/edits").mock(
        return_value=httpx.Response(400, json={"error": {"message": "bad prompt"}})
    )
    resp = await ac.post(
        "/xwf/image/edit",
        data={"prompt": "x", "api_key": "sk-test"},
        files={"image": ("a.png", b"fake", "image/png")},
    )
    assert resp.status_code == 400
    assert resp.json()["error"] == "bad prompt"
