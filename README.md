# cloud-agent-lite

Zero-OCI serverless **CloudAgent** running on **Cloudflare Pages + Pages Functions**, combining a doodling sketchbook split-pane UI with live Cloud Chrome (`Browserbase`), Cloud Sandbox VMs (`InstaBox`), Web Search (`Tavily`), URL Scraping (`Firecrawl`), and automatic LLM fallback (`Groq` → `OpenRouter`).

Live URL: https://cloud-agent-lite.pages.dev

## Features
- **Agent Chat + Tool Calling Loop** (`/api/chat`): Multi-round tool calls with user-selectable models (`auto`, `groq/openai/gpt-oss-120b`, `groq/qwen/qwen3.8-27b`, `openrouter/google/gemma-4-31b-it:free`, `openrouter/nvidia/nemotron-3-ultra-550b-a55b:free`).
- **Live Cloud Chrome** (`/api/browser`, `open_live_desktop` / `close_live_browser`): Launches interactive Browserbase Chrome sessions right inside the side pane.
- **Cloud Sandbox VMs** (`instabox_status` / `instabox_create` / `instabox_delete`): Inspects, provisions, and deletes InstaBox Linux VMs.
- **Web Search & Scraping** (`web_search` / `read_url`): Live Tavily web search and Firecrawl markdown reader.
- **A2A (Agent2Agent) protocol**:
  - `GET /.well-known/agent.json` — A2A Agent Card (also served at `/.well-known/agent-card.json`).
  - `POST /a2a` (alias `POST /api/a2a`) — A2A JSON-RPC `message/send`, `tasks/send`, `message/stream`, `tasks/sendSubscribe`; also accepts simple JSON `{ "prompt" | "message" | "text" | "messages" }`.
  - `GET /a2a` — endpoint info / health.
- **OpenAI-compatible bridge** (for bots.ai-ing.org/room custom bots or any OpenAI client):
  - `POST /v1/chat/completions` (`{ model, messages, stream? }`, supports SSE when `stream:true`)
  - `GET /v1/models`
- **Optional Personal KB MCP tools** (`kb_search`, `ask_personal_kb`): enabled only when `KB_MCP_URL` and `KB_MCP_TOKEN` are set.

## Required Cloudflare Pages Secrets
Set these in Cloudflare Pages (`wrangler pages secret bulk` or Dashboard) — never commit raw secrets:
- `GROQ_API_KEY`
- `OPENROUTER_API_KEY`
- `TAVILY_API_KEY`
- `FIRECRAWL_API_KEY`
- `INSTABOX_API_KEY`
- `BROWSERBASE_API_KEY`
- `BROWSERBASE_PROJECT_ID`

## Optional Worker / A2A Variables
- `WORKER_ID` — short worker id shown in the agent card and replies (e.g. `278`).
- `WORKER_NAME` — display name (e.g. `CloudAgent 278`).
- `A2A_TOKEN` — if set, `POST /a2a`, `POST /api/a2a`, `/v1/chat/completions` and `/v1/models` require `Authorization: Bearer <A2A_TOKEN>` (or `X-A2A-Token: <A2A_TOKEN>`). The agent card stays public.
- `KB_MCP_URL` / `KB_MCP_TOKEN` — optional personal KB MCP endpoint (e.g. `https://kb.ai-ing.org/mcp`) and bearer token; enables the read-only `kb_search` / `ask_personal_kb` tools.

## A2A Examples

Agent card:

```bash
curl -s https://cloud-agent-278.pages.dev/.well-known/agent.json
```

A2A JSON-RPC `message/send`:

```bash
curl -s https://cloud-agent-278.pages.dev/a2a \
  -H "Authorization: Bearer $A2A_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"jsonrpc":"2.0","id":1,"method":"message/send","params":{"message":{"kind":"message","role":"user","messageId":"m-1","parts":[{"kind":"text","text":"ping — reply with your worker id in one short line"}]}}}'
```

Simple JSON:

```bash
curl -s https://cloud-agent-278.pages.dev/a2a \
  -H "Authorization: Bearer $A2A_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"prompt":"ping — reply with your worker id in one short line"}'
```

OpenAI-compatible (bot room custom bot: base URL `https://cloud-agent-278.pages.dev/v1`, model `cloud-agent-278`, api key = `A2A_TOKEN`):

```bash
curl -s https://cloud-agent-278.pages.dev/v1/chat/completions \
  -H "Authorization: Bearer $A2A_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"model":"cloud-agent-278","messages":[{"role":"user","content":"안녕"}]}'
```
