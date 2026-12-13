"""优化点 5：TTS voice 参数透传、前端控件存在、依赖与 CI 配置齐全。"""
import json
import pathlib
import httpx
import app as appmod

ROOT = pathlib.Path(__file__).resolve().parents[1]


async def test_tts_voice_is_forwarded(upstream, ac):
    captured = {}

    def handler(request: httpx.Request):
        captured["body"] = json.loads(request.content)
        return httpx.Response(200, content=b"RIFF" + b"\x00" * 2000, headers={"content-type": "audio/wav"})

    upstream.post(f"{appmod.BASE}/audio/speech").mock(side_effect=handler)
    resp = await ac.post(
        "/xwf/audio/tts",
        data={"input": "你好", "voice": "female-01", "api_key": "sk-test"},
    )
    assert resp.status_code == 200, resp.text
    assert captured["body"]["voice"] == "female-01", captured
    assert captured["body"]["input"] == "你好"


async def test_tts_without_voice_omits_field(upstream, ac):
    captured = {}
    upstream.post(f"{appmod.BASE}/audio/speech").mock(
        side_effect=lambda r: (captured.update(body=json.loads(r.content)),
                               httpx.Response(200, content=b"RIFF" + b"\x00" * 2000))[1]
    )
    resp = await ac.post("/xwf/audio/tts", data={"input": "你好", "api_key": "sk-test"})
    assert resp.status_code == 200
    assert "voice" not in captured["body"]


def test_frontend_has_voice_control():
    html = (ROOT / "web.html").read_text(encoding="utf-8")
    assert 'id="tts-voice"' in html
    assert 'f.append("voice"' in html


def test_requirements_are_pinned():
    req = (ROOT / "requirements.txt").read_text(encoding="utf-8")
    lines = [l.strip() for l in req.splitlines() if l.strip() and not l.startswith("#")]
    assert lines, "requirements.txt 不应为空"
    for line in lines:
        assert "==" in line, f"依赖未锁版本：{line}"


def test_ci_workflow_exists():
    wf = ROOT / ".github" / "workflows" / "test.yml"
    assert wf.exists()
    text = wf.read_text(encoding="utf-8")
    assert "pytest" in text


def test_readme_exists():
    readme = ROOT / "README.md"
    assert readme.exists()
    text = readme.read_text(encoding="utf-8")
    for kw in ("部署", "访问口令", "环境变量"):
        assert kw in text, f"README 缺少：{kw}"
