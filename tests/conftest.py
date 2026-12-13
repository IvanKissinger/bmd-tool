import sys, pathlib
sys.path.insert(0, str(pathlib.Path(__file__).resolve().parents[1]))

import pytest, pytest_asyncio, respx
import httpx
import app as appmod


@pytest.fixture
def upstream():
    """拦截所有发往平台的请求，返回一个 respx router。"""
    with respx.mock(assert_all_called=False) as router:
        yield router


@pytest_asyncio.fixture
async def ac():
    """用 ASGI 方式在进程内驱动 FastAPI，不需要真的起服务。"""
    transport = httpx.ASGITransport(app=appmod.app)
    async with httpx.AsyncClient(transport=transport, base_url="http://test") as client:
        yield client


def b64_payload(n=1, prefix="IMG"):
    import base64
    data = [{"b64_json": base64.b64encode(f"{prefix}{i}".encode()).decode()} for i in range(n)]
    return {"data": data}
