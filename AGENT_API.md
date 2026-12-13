# Agent 智能体调用指南

本站 API 是标准 HTTP 接口，任何能发 HTTP 请求的 Agent（Claude / GPT function calling、Python/Node 脚本、n8n、Coze 等）都能直接调用生图、转写、合成。

## 0. 先分清两个凭证

| 凭证 | 传递方式 | 谁提供 | 是否必需 |
|---|---|---|---|
| **API 密钥** `sk-...` | 表单字段 `api_key`（或 `Authorization: Bearer <key>`） | 每个使用者自己的公司平台密钥 | **必需**，否则 400 |
| **访问口令** | 请求头 `X-Access-Password: <口令>` | 管理员设置的服务端口令 | 仅当服务端设了 `BMD_ACCESS_PASSWORD` 才必需 |

- 没有 API 密钥 → 返回 `400`，**无法生图**。
- 服务端设了访问口令但请求头没带 → 返回 `401`。
- 判断服务端是否启用口令：`GET /xwf/config` 看 `access_protected`。

> 说明：Agent 是服务端 HTTP 客户端，不受浏览器 CORS 限制。本站的 CORS 设置只影响"浏览器网页里的 JS"能否跨域读响应，与 Agent 调用无关。

## 1. 生图接口

`POST /xwf/image/generate`（`multipart/form-data`）

| 参数 | 类型 | 说明 |
|---|---|---|
| `prompt` | string | 必填，提示词 |
| `api_key` | string | 必填，你的 sk- 密钥 |
| `model` | string | 默认 `gpt-image-2` |
| `size` | string | `1024x1024`(默认) / `768x1024` / `1024x1536` / `720x1280` / `1024x768` / `1536x1024` / `1280x720` |
| `n` | int | 1–4，生成张数（自动按顺序返回） |
| `quality` / `background` / `output_format` / `input_fidelity` | string | 可选，平台高级参数 |
| `image` | file | 可选，参考图，可多张（1 张=编辑，多张=合成） |

**返回**：
```json
{
  "images": ["data:image/png;base64,iVBOR...", "..."],
  "model": "gpt-image-2",
  "count": 2,
  "partial": false
}
```
`images` 是 data URI 数组。`partial=true` 表示部分失败，会附带 `failed` 与 `errors`。

## 2. 其他接口

- `POST /xwf/image/edit` — 图生图编辑（`image` 文件 + `prompt` + `api_key`）
- `POST /xwf/audio/transcribe` — 语音转文字（`file` + `api_key`）
- `POST /xwf/audio/tts` — 语音合成（`input` + `voice` + `api_key`），返回 `audio/wav` 二进制
- `GET /health` — 健康检查（无需凭证）
- `GET /xwf/config` — 查看是否启用访问口令

## 3. curl 示例

```bash
curl -X POST https://你的域名/xwf/image/generate \
  -H "X-Access-Password: 服务端口令" \
  -F "prompt=一只戴帽子的猫，水彩风" \
  -F "size=1024x1024" \
  -F "n=2" \
  -F "api_key=sk-你的密钥"
```

## 4. Python 示例（httpx）

```python
import httpx, base64

def generate(prompt, api_key, password="", n=1, size="1024x1024"):
    headers = {"X-Access-Password": password} if password else {}
    data = {"prompt": prompt, "api_key": api_key, "n": str(n), "size": size}
    r = httpx.post("https://你的域名/xwf/image/generate",
                   data=data, headers=headers, timeout=300)
    r.raise_for_status()
    j = r.json()
    # 保存图片
    for i, uri in enumerate(j["images"]):
        b64 = uri.split(",", 1)[1] if "," in uri else uri
        with open(f"out_{i+1}.png", "wb") as f:
            f.write(base64.b64decode(b64))
    return j
```

## 5. Claude / Anthropic tool use 示例

定义工具：
```json
{
  "name": "generate_image",
  "description": "根据提示词生成图片，返回图片文件的保存路径",
  "input_schema": {
    "type": "object",
    "properties": {
      "prompt": {"type": "string", "description": "图片内容的描述"},
      "size": {"type": "string", "enum": ["1024x1024", "1024x1536", "1536x1024"]},
      "n": {"type": "integer", "minimum": 1, "maximum": 4}
    },
    "required": ["prompt"]
  }
}
```

处理工具调用时（伪代码）：
```python
if tool.name == "generate_image":
    result = generate(tool.input["prompt"], API_KEY, ACCESS_PASSWORD,
                      n=tool.input.get("n", 1), size=tool.input.get("size", "1024x1024"))
    return tool_result(f"已生成 {result['count']} 张图片：out_1.png ...")
```

把 `API_KEY`（用户的 sk-）与 `ACCESS_PASSWORD`（若启用）放在 Agent 的服务端配置/环境变量里，不要写进 prompt。

## 6. 注意事项

- **密钥安全**：sk- 密钥只应存在于 Agent 的服务端配置，不要硬编码在前端或日志里。
- **额度**：生图消耗的是密钥所属账号的额度，注意设 `n` 的上限与调用频率。
- **超时**：生图可能较慢，HTTP 超时建议 ≥ 300 秒。
- **频率**：本站未做限流，建议在 Agent 侧加调用频率控制。
