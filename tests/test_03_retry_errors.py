"""优化点 3：proxy_to 重试不空睡；错误信息抽取统一。"""
import asyncio
import httpx
import app as appmod
from .conftest import b64_payload


async def test_no_sleep_after_last_retry(monkeypatch, upstream):
    """retries=1 时应最多请求 2 次、sleep 1 次（仅两次之间），不能最后多睡一次。"""
    calls = {"n": 0}
    sleeps = []

    def handler(request: httpx.Request):
        calls["n"] += 1
        return httpx.Response(503, json={"error": {"message": "busy"}})

    async def fake_sleep(sec):
        sleeps.append(sec)

    upstream.post(f"{appmod.BASE}/images/generations").mock(side_effect=handler)
    monkeypatch.setattr(appmod.asyncio, "sleep", fake_sleep)

    r = await appmod.proxy_to(f"{appmod.BASE}/images/generations", "sk-test",
                              json_body={"prompt": "x"}, retries=1)
    assert calls["n"] == 2, calls
    assert len(sleeps) == 1, f"最后一次失败后不应再 sleep：{sleeps}"
    assert r.status_code == 503


async def test_success_never_sleeps(monkeypatch, upstream):
    sleeps = []

    async def fake_sleep(sec):
        sleeps.append(sec)

    upstream.post(f"{appmod.BASE}/images/generations").mock(
        return_value=httpx.Response(200, json=b64_payload(1))
    )
    monkeypatch.setattr(appmod.asyncio, "sleep", fake_sleep)
    r = await appmod.proxy_to(f"{appmod.BASE}/images/generations", "sk-test",
                              json_body={"prompt": "x"}, retries=2)
    assert r.status_code == 200
    assert sleeps == [], sleeps


def test_error_helpers_agree():
    """upstream_msg 与 upstream_error 应给出相同的可读信息。"""
    resp = httpx.Response(400, json={"error": {"message": "bad prompt"}})
    from fastapi.responses import JSONResponse
    err_resp = appmod.upstream_error(resp)
    assert isinstance(err_resp, JSONResponse)
    import json as _json
    assert _json.loads(err_resp.body)["error"] == appmod.upstream_msg(resp)

    plain = httpx.Response(500, text="gateway exploded")
    assert appmod.upstream_msg(plain) == "gateway exploded"
