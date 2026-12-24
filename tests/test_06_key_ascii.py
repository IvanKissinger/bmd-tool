"""密钥含非 ASCII 字符时给出明确提示，而不是误报「代理连接平台失败」。"""
import httpx
import app as appmod


async def test_non_ascii_key_rejected(ac):
    resp = await ac.post(
        "/xwf/image/generate",
        data={"prompt": "猫", "api_key": "sk-中文密钥"},
    )
    assert resp.status_code == 400, resp.text
    body = resp.json()
    assert "英文字符" in body["error"] or "格式" in body["error"], body


async def test_fullwidth_space_key_rejected(ac):
    resp = await ac.post(
        "/xwf/audio/tts",
        data={"input": "你好", "api_key": "sk-abc\u3000def"},
    )
    assert resp.status_code == 400, resp.text


async def test_normal_ascii_key_passes(upstream, ac):
    upstream.post(f"{appmod.BASE}/images/generations").mock(
        return_value=httpx.Response(200, json={"data": [{"b64_json": "aaaa"}]})
    )
    resp = await ac.post(
        "/xwf/image/generate",
        data={"prompt": "猫", "api_key": "sk-abc123XYZ_-"},
    )
    assert resp.status_code == 200, resp.text
