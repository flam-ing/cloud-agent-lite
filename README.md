# cloud-agent-lite

Zero-OCI serverless **CloudAgent** running on **Cloudflare Pages + Pages Functions**, combining a doodling sketchbook split-pane UI with live Cloud Chrome (`Browserbase`), Cloud Sandbox VMs (`InstaBox`), Web Search (`Tavily`), URL Scraping (`Firecrawl`), and automatic LLM fallback (`Groq` → `OpenRouter`).

Live URL: https://cloud-agent-lite.pages.dev

## Features
- **Agent Chat + Tool Calling Loop** (`/api/chat`): Multi-round tool calls with user-selectable models (`auto`, `groq/openai/gpt-oss-120b`, `groq/qwen/qwen3.8-27b`, `openrouter/google/gemma-4-31b-it:free`, `openrouter/nvidia/nemotron-3-ultra-550b-a55b:free`).
- **Live Cloud Chrome** (`/api/browser`, `open_live_browser` / `close_live_browser`): Launches interactive Browserbase Chrome sessions right inside the side pane.
- **Cloud Sandbox VMs** (`instabox_status` / `instabox_create` / `instabox_delete`): Inspects, provisions, and deletes InstaBox Linux VMs.
- **Web Search & Scraping** (`web_search` / `read_url`): Live Tavily web search and Firecrawl markdown reader.

## Required Cloudflare Pages Secrets
Set these in Cloudflare Pages (`wrangler pages secret bulk` or Dashboard) — never commit raw secrets:
- `GROQ_API_KEY`
- `OPENROUTER_API_KEY`
- `TAVILY_API_KEY`
- `FIRECRAWL_API_KEY`
- `INSTABOX_API_KEY`
- `BROWSERBASE_API_KEY`
- `BROWSERBASE_PROJECT_ID`
