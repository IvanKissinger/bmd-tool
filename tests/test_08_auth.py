"""访问口令（后端登录会话）与浏览器直连并存：口令守门在后端，生成请求仍由浏览器直连。"""
import httpx
import app as appmod


def _enable_pw(monkeypatch, pw="secret-123"):
    monkeypatch.setattr(appmod, "ACCESS_PASSWORD", pw)


async def test_index_shows_login_when_not_authed(monkeypatch, ac):
    _enable_pw(monkeypatch)
    r = await ac.get("/")
    assert r.status_code == 200
    assert "访问口令" in r.text and "xwf/login" in r.text
    # 未登录不应下发应用本身
    assert "图像工作台" not in r.text


async def test_api_requires_password(monkeypatch, ac):
    _enable_pw(monkeypatch)
    r = await ac.post("/xwf/verify", data={"api_key": "sk-abc"})
    assert r.status_code == 401
    assert "口令" in r.json()["error"]


async def test_login_wrong_password(monkeypatch, ac):
    _enable_pw(monkeypatch)
    r = await ac.post("/xwf/login", data={"password": "wrong"})
    assert r.status_code == 401
    assert "口令" in r.json()["error"]


async def test_login_sets_cookie_and_unlocks(monkeypatch, ac):
    _enable_pw(monkeypatch)
    r = await ac.post("/xwf/login", data={"password": "secret-123"})
    assert r.status_code == 200, r.text
    assert appmod.COOKIE_NAME in r.cookies
    # cookie 带上后首页返回应用本身
    r2 = await ac.get("/")
    assert "图像工作台" in r2.text, "登录后应返回完整应用"
    # 配置接口显示已通过
    cfg = (await ac.get("/xwf/config")).json()
    assert cfg["access_protected"] is True and cfg["authed"] is True


async def test_header_password_also_accepted(monkeypatch, ac):
    _enable_pw(monkeypatch)
    r = await ac.post("/xwf/verify", data={"api_key": "sk-abc"}, headers={"X-Access-Password": "secret-123"})
    # 通过网关后进入业务校验：平台返回 401 时文案应是「密钥」而不是网关的「口令」
    assert r.status_code == 401
    assert "口令" not in r.json()["error"], r.text


async def test_cookie_token_changes_with_password(monkeypatch, ac):
    _enable_pw(monkeypatch, "pw-A")
    tok_a = appmod._session_token()
    monkeypatch.setattr(appmod, "ACCESS_PASSWORD", "pw-B")
    assert appmod._session_token() != tok_a, "改口令后旧会话令牌应失效"


async def test_no_password_means_open(ac):
    # 默认测试环境 ACCESS_PASSWORD 为空：直接可用
    r = await ac.get("/")
    assert "图像工作台" in r.text
