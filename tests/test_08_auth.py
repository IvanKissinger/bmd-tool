"""访问口令（后端接口守门）与浏览器直连并存：口令不再整页拦截，而是和 API 密钥并排在配置卡片里填写。"""
import httpx
import app as appmod


def _enable_pw(monkeypatch, pw="secret-123"):
    monkeypatch.setattr(appmod, "ACCESS_PASSWORD", pw)


async def test_index_always_serves_app_even_when_not_authed(monkeypatch, ac):
    """首页不再有登录墙：未登录也直接进入工作台，口令输入框与密钥并排放在配置卡片里。"""
    _enable_pw(monkeypatch)
    r = await ac.get("/")
    assert r.status_code == 200
    assert "图像工作台" in r.text, "未登录也应拿到完整工作台页面"
    assert 'id="pw"' in r.text and 'id="key"' in r.text, "口令与密钥输入框同时存在"
    assert 'id="pw-field"' in r.text
    cfg = (await ac.get("/xwf/config")).json()
    assert cfg["access_protected"] is True and cfg["authed"] is False


async def test_api_requires_password(monkeypatch, ac):
    _enable_pw(monkeypatch)
    r = await ac.post("/xwf/verify", data={"api_key": "sk-abc"})
    assert r.status_code == 401
    assert "口令" in r.json()["error"]
    assert "连接配置" in r.json()["error"], "提示应指向页面内的连接配置"


async def test_login_wrong_password(monkeypatch, ac):
    _enable_pw(monkeypatch)
    r = await ac.post("/xwf/login", data={"password": "wrong"})
    assert r.status_code == 401
    assert "口令" in r.json()["error"]


async def test_login_sets_cookie_and_unlocks(monkeypatch, upstream, ac):
    upstream.get(f"{appmod.BASE}/models").mock(
        return_value=httpx.Response(401, json={"error": {"message": "Invalid token"}})
    )
    _enable_pw(monkeypatch)
    r = await ac.post("/xwf/login", data={"password": "secret-123"})
    assert r.status_code == 200, r.text
    assert appmod.COOKIE_NAME in r.cookies
    cfg = (await ac.get("/xwf/config")).json()
    assert cfg["access_protected"] is True and cfg["authed"] is True
    # 带上会话后业务接口放行（进到平台校验：密钥无效 -> 401 但文案是「密钥」）
    r2 = await ac.post("/xwf/verify", data={"api_key": "sk-abc"})
    assert r2.status_code == 401
    assert "口令" not in r2.json()["error"], r2.text


async def test_logout_clears_cookie(monkeypatch, ac):
    _enable_pw(monkeypatch)
    await ac.post("/xwf/login", data={"password": "secret-123"})
    r = await ac.post("/xwf/logout")
    assert r.status_code == 200
    cfg = (await ac.get("/xwf/config")).json()
    assert cfg["authed"] is False


async def test_header_password_also_accepted(monkeypatch, upstream, ac):
    upstream.get(f"{appmod.BASE}/models").mock(
        return_value=httpx.Response(401, json={"error": {"message": "Invalid token"}})
    )
    _enable_pw(monkeypatch)
    r = await ac.post("/xwf/verify", data={"api_key": "sk-abc"}, headers={"X-Access-Password": "secret-123"})
    assert r.status_code == 401
    assert "口令" not in r.json()["error"], r.text


async def test_cookie_token_changes_with_password(monkeypatch, ac):
    _enable_pw(monkeypatch, "pw-A")
    tok_a = appmod._session_token()
    monkeypatch.setattr(appmod, "ACCESS_PASSWORD", "pw-B")
    assert appmod._session_token() != tok_a, "改口令后旧会话令牌应失效"


async def test_no_password_means_open(ac):
    r = await ac.get("/")
    assert "图像工作台" in r.text
    cfg = (await ac.get("/xwf/config")).json()
    assert cfg["access_protected"] is False and cfg["authed"] is True
