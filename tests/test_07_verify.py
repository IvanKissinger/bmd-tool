"""连接测试 /xwf/verify：真实校验访问口令与 API 密钥。"""
import httpx
import app as appmod


async def test_verify_ok(upstream, ac):
    upstream.get(f"{appmod.BASE}/models").mock(return_value=httpx.Response(200, json={"data": []}))
    resp = await ac.post("/xwf/verify", data={"api_key": "sk-abc123"})
    assert resp.status_code == 200, resp.text
    assert resp.json().get("ok") is True


async def test_verify_invalid_key(upstream, ac):
    upstream.get(f"{appmod.BASE}/models").mock(
        return_value=httpx.Response(401, json={"error": {"message": "Invalid token"}})
    )
    resp = await ac.post("/xwf/verify", data={"api_key": "sk-bad"})
    assert resp.status_code == 401, resp.text
    assert "密钥" in resp.json()["error"], resp.text


async def test_verify_missing_key(ac):
    resp = await ac.post("/xwf/verify", data={})
    assert resp.status_code == 400, resp.text


async def test_verify_waf_block(upstream, ac):
    """平台返回 403（WAF 拦截页）时，给出可读提示而不是 HTML 原样吐出。"""
    upstream.get(f"{appmod.BASE}/models").mock(
        return_value=httpx.Response(403, text="<html>WAF拦截页面</html>")
    )
    resp = await ac.post("/xwf/verify", data={"api_key": "sk-abc123"})
    assert resp.status_code == 502, resp.text
    assert "WAF" in resp.json()["error"] or "拒绝" in resp.json()["error"], resp.text
