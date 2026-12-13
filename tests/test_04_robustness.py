"""优化点 4：上传大小限制、健康检查端点、httpx 连接池配置。"""
import httpx
import app as appmod
from .conftest import b64_payload


async def test_oversized_upload_rejected(upstream, ac):
    """超过上限的参考图/音频应在服务端被拒绝，返回 413 且带明确提示。"""
    big = b"x" * (16 * 1024 * 1024 + 1)
    upstream.post(f"{appmod.BASE}/images/edits").mock(
        return_value=httpx.Response(200, json=b64_payload(1))
    )
    resp = await ac.post(
        "/xwf/image/generate",
        data={"prompt": "x", "api_key": "sk-test"},
        files={"image": ("huge.png", big, "image/png")},
    )
    assert resp.status_code == 413, resp.text
    assert "大小" in resp.text or "上限" in resp.text or "过大" in resp.text


async def test_health_endpoint(ac):
    """容器/平台探活用轻量端点。"""
    resp = await ac.get("/health")
    assert resp.status_code == 200
    assert resp.json().get("status") == "ok"


def test_client_has_connection_limits():
    """全局 client 必须显式设置连接池上限，避免无界连接。"""
    pool = appmod.client._transport._pool
    assert pool._max_connections is not None
    assert pool._max_connections <= 200
    assert pool._max_keepalive_connections is not None
