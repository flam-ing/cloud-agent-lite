import { execInMachine, listMachines, startDesktop, stopDesktop } from "./instabox.js";

const BASE_SYSTEM_PROMPT = `You are CloudAgent Lite, a real serverless AI agent running 100% on Cloudflare Pages Functions (zero OCI) with persistent InstaBox Cloud Desktop (Chrome) & Android 14 (Redroid) control.
Available tools:
- open_live_desktop(mode): Launch or reuse an interactive InstaBox Cloud Desktop in the right pane (no 1-minute timeout; idle pause is 30 min).
  * mode="chrome" (default): Ubuntu/Debian desktop + Chromium browser.
  * mode="android": Android 14 container (Redroid) with adb + phone window inside the desktop.
  Whenever the user asks to open a browser, visit a website interactively, log in, or launch Android/Redroid, IMMEDIATELY call open_live_desktop({ mode })!
- close_live_desktop(machineId?): Stop and delete the active InstaBox VM.
- vm_exec(cmd, machineId?): Run a bash command inside the running live InstaBox VM to actually automate things for the user!
  * In Chrome mode (DISPLAY=:0): launch/navigate Chromium in background (e.g. \`DISPLAY=:0 nohup chromium "https://..." >/tmp/chrome.log 2>&1 &\`), automate with Playwright/xdotool/Python/Node, inspect files, or start services.
  * In Android (Redroid) mode: wait for boot with \`docker exec instabox-android getprop sys.boot_completed\`, check \`adb devices\`, tap/type with \`adb shell input tap X Y\` / \`adb shell input text ...\`, or open URLs with \`adb shell am start -a android.intent.action.VIEW -d "https://..."\`.
- instabox_status(): Check active sandbox VMs and org usage/limits on InstaBox.
- web_search(query): Search the web via Tavily.
- read_url(url): Scrape and read a webpage in markdown via Firecrawl.
- current_time_kst(): Get current Korea Standard Time (KST).`;

const KB_SYSTEM_PROMPT = `
- kb_search(q, domain?): Search Minwoo's personal knowledge base (personal_claims) by keywords. Use for factual lookups about the owner (business_side | company_career | education_ax | private_life).
- ask_personal_kb(question): Ask a natural-language question of Minwoo's personal knowledge base. Verify the returned rows; empty results mean it is not answerable.`;

function workerId(env) {
  return String(env?.WORKER_ID || "").trim();
}

function workerName(env) {
  const wid = workerId(env);
  return String(env?.WORKER_NAME || "").trim() || (wid ? `CloudAgent ${wid}` : "CloudAgent Lite");
}

function kbEnabled(env) {
  return !!(env?.KB_MCP_URL && env?.KB_MCP_TOKEN);
}

export function buildSystemPrompt(env) {
  let prompt = BASE_SYSTEM_PROMPT;
  const wid = workerId(env);
  const wname = workerName(env);
  if (wid || env?.WORKER_NAME) {
    prompt += `\n\nYou are worker "${wname}" (WORKER_ID=${wid || "unknown"}) of a cloud-agent-lite worker pool. When asked which worker you are or for your worker id, reply with: ${wid || wname}.`;
  }
  if (kbEnabled(env)) {
    prompt += `\n\nPersonal KB tools (Minwoo's own knowledge base MCP):${KB_SYSTEM_PROMPT}\nUse kb_search / ask_personal_kb when the user asks about personal notes, history, accounts, projects or facts that may live in the KB. Do not invent KB facts.`;
  }
  prompt += `\n\nReply concisely in the user's language (Korean by default).`;
  return prompt;
}

const TOOLS = [
  {
    type: "function",
    function: {
      name: "open_live_desktop",
      description: "Launch or reconnect to a persistent interactive InstaBox Cloud Desktop (Chrome or Android 14/Redroid) in the right pane.",
      parameters: {
        type: "object",
        properties: {
          mode: {
            type: "string",
            enum: ["chrome", "android"],
            description: "'chrome' for Chromium desktop (default) or 'android' for Android 14 / Redroid phone mode.",
          },
        },
      },
    },
  },
  {
    type: "function",
    function: {
      name: "close_live_desktop",
      description: "Delete and stop the running InstaBox live desktop VM.",
      parameters: {
        type: "object",
        properties: {
          machineId: { type: "string", description: "Optional InstaBox machine ID to delete" },
        },
      },
    },
  },
  {
    type: "function",
    function: {
      name: "vm_exec",
      description: "Execute a shell command inside the running InstaBox VM (e.g. launch Chromium URL on DISPLAY=:0, run Playwright/xdotool, or run adb commands in Android mode).",
      parameters: {
        type: "object",
        properties: {
          cmd: { type: "string", description: "Bash command string to run inside the VM" },
          machineId: { type: "string", description: "Optional machine ID (defaults to active running VM)" },
        },
        required: ["cmd"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "instabox_status",
      description: "Check active sandbox VMs and org usage on InstaBox.",
      parameters: { type: "object", properties: {} },
    },
  },
  {
    type: "function",
    function: {
      name: "web_search",
      description: "Search the web for recent information using Tavily.",
      parameters: {
        type: "object",
        properties: {
          query: { type: "string", description: "Search query string" },
        },
        required: ["query"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "read_url",
      description: "Fetch and read a webpage as clean markdown using Firecrawl.",
      parameters: {
        type: "object",
        properties: {
          url: { type: "string", description: "Full http/https URL to read" },
        },
        required: ["url"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "current_time_kst",
      description: "Return the current date and time in Asia/Seoul (KST).",
      parameters: { type: "object", properties: {} },
    },
  },
];

const KB_TOOLS = [
  {
    type: "function",
    function: {
      name: "kb_search",
      description: "Keyword search over Minwoo's personal knowledge base (personal_claims). Returns matching claims with domain, kind, basis and status.",
      parameters: {
        type: "object",
        properties: {
          q: { type: "string", description: "Space-separated keywords" },
          domain: { type: "string", enum: ["business_side", "company_career", "education_ax", "private_life"] },
          limit: { type: "integer", description: "Max rows (default 5)" },
        },
        required: ["q"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "ask_personal_kb",
      description: "Ask a natural-language question of Minwoo's personal knowledge base. Returns an answer derived from the KB; verify rows and treat empty results as not answerable.",
      parameters: {
        type: "object",
        properties: {
          question: { type: "string", description: "Natural-language question" },
        },
        required: ["question"],
      },
    },
  },
];

export function buildTools(env) {
  return kbEnabled(env) ? [...TOOLS, ...KB_TOOLS] : [...TOOLS];
}

function kstNow() {
  const now = new Date();
  const kst = new Date(now.getTime() + 9 * 3600 * 1000);
  return {
    iso_kst: kst.toISOString().replace("Z", "+09:00"),
    formatted: kst.toISOString().slice(0, 19).replace("T", " ") + " KST",
  };
}

function parseMcpResult(text) {
  // MCP streamable HTTP may answer with plain JSON or an SSE stream ("data:" lines).
  const trimmed = String(text || "").trim();
  if (!trimmed) return null;
  try {
    return JSON.parse(trimmed);
  } catch {
    /* fall through to SSE parsing */
  }
  let last = null;
  for (const line of trimmed.split(/\r?\n/)) {
    const t = line.trim();
    if (!t.startsWith("data:")) continue;
    const payload = t.slice(5).trim();
    if (!payload || payload === "[DONE]") continue;
    try {
      last = JSON.parse(payload);
    } catch {
      /* ignore partial line */
    }
  }
  return last;
}

async function callKbMcp(env, toolName, args) {
  if (!kbEnabled(env)) return { error: "KB MCP not configured" };
  const url = String(env.KB_MCP_URL).trim();
  const token = String(env.KB_MCP_TOKEN).trim();
  try {
    const res = await fetch(url, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json, text/event-stream",
        Authorization: `Bearer ${token}`,
        "User-Agent": "Mozilla/5.0 (compatible; CloudAgentLite/1.0)",
      },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: Date.now(),
        method: "tools/call",
        params: { name: toolName, arguments: args || {} },
      }),
      signal: AbortSignal.timeout(25000),
    });
    const text = await res.text();
    const rpc = parseMcpResult(text);
    if (!res.ok) return { error: `KB MCP HTTP ${res.status}`, detail: String(text).slice(0, 300) };
    if (!rpc) return { error: "KB MCP empty response" };
    if (rpc.error) return { error: "KB MCP error", detail: String(rpc.error.message || JSON.stringify(rpc.error)).slice(0, 300) };
    const content = rpc?.result?.content;
    if (Array.isArray(content) && content.length) {
      const first = content[0];
      const raw = typeof first?.text === "string" ? first.text : JSON.stringify(first);
      try {
        const parsed = JSON.parse(raw);
        return { ok: true, result: JSON.parse(JSON.stringify(parsed).slice(0, 4500)) };
      } catch {
        return { ok: true, text: String(raw).slice(0, 4500) };
      }
    }
    return { ok: true, result: JSON.parse(JSON.stringify(rpc.result || null).slice(0, 4500)) };
  } catch (e) {
    return { error: `KB MCP error: ${e?.message || e}` };
  }
}

async function runTool(name, args, env, state) {
  if (name === "current_time_kst") {
    return kstNow();
  }
  if (name === "kb_search") {
    return await callKbMcp(env, "kb_search", {
      q: String(args?.q || ""),
      ...(args?.domain ? { domain: String(args.domain) } : {}),
      limit: Number.isFinite(Number(args?.limit)) ? Math.max(1, Math.min(20, Number(args.limit))) : 5,
    });
  }
  if (name === "ask_personal_kb") {
    return await callKbMcp(env, "ask_personal_kb", { question: String(args?.question || args?.q || "") });
  }
  if (name === "open_live_desktop") {
    const mode = args?.mode === "android" ? "android" : "chrome";
    const res = await startDesktop(env, { mode });
    if (res.streamUrl) {
      state.live_browser = { sessionId: res.machineId, url: res.streamUrl, mode: res.mode };
    }
    return res;
  }
  if (name === "close_live_desktop") {
    const res = await stopDesktop(env, args?.machineId ? String(args.machineId) : undefined);
    state.live_browser = { closed: true };
    return res;
  }
  if (name === "vm_exec") {
    return await execInMachine(env, String(args?.cmd || ""), args?.machineId ? String(args.machineId) : undefined);
  }
  if (name === "instabox_status") {
    if (!env.INSTABOX_API_KEY) return { error: "INSTABOX_API_KEY not configured" };
    const headers = { "X-API-Key": env.INSTABOX_API_KEY, "User-Agent": "CloudAgentLite/1.0" };
    const [machines, uRes] = await Promise.all([
      listMachines(env).catch((e) => ({ error: String(e?.message || e) })),
      fetch("https://api.instabox.sh/v1/usage", { headers, signal: AbortSignal.timeout(10000) }),
    ]);
    return {
      machines,
      usage: uRes.ok ? await uRes.json() : { error: `HTTP ${uRes.status}` },
    };
  }
  if (name === "web_search") {
    if (!env.TAVILY_API_KEY) return { error: "TAVILY_API_KEY not configured" };
    const res = await fetch("https://api.tavily.com/search", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        api_key: env.TAVILY_API_KEY,
        query: String(args?.query || ""),
        max_results: 5,
      }),
      signal: AbortSignal.timeout(15000),
    });
    const d = await res.json();
    if (!res.ok) return { error: `Tavily HTTP ${res.status}`, detail: d };
    return {
      results: (d.results || []).slice(0, 5).map((r) => ({
        title: r.title,
        url: r.url,
        content: String(r.content || "").slice(0, 400),
      })),
    };
  }
  if (name === "read_url") {
    if (!env.FIRECRAWL_API_KEY) return { error: "FIRECRAWL_API_KEY not configured" };
    const res = await fetch("https://api.firecrawl.dev/v2/scrape", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${env.FIRECRAWL_API_KEY}`,
      },
      body: JSON.stringify({
        url: String(args?.url || ""),
        formats: ["markdown"],
      }),
      signal: AbortSignal.timeout(20000),
    });
    const d = await res.json();
    if (!res.ok) return { error: `Firecrawl HTTP ${res.status}`, detail: d };
    const md = d?.data?.markdown || d?.markdown || "";
    return { url: args?.url, markdown: String(md).slice(0, 4000) };
  }
  return { error: `Unknown tool: ${name}` };
}

async function callLLM(messages, env, preferredModel, tools) {
  const providers = [];
  if (env.GROQ_API_KEY) {
    providers.push({
      name: "groq",
      url: "https://api.groq.com/openai/v1/chat/completions",
      key: env.GROQ_API_KEY,
      model: "openai/gpt-oss-120b",
    });
    providers.push({
      name: "groq",
      url: "https://api.groq.com/openai/v1/chat/completions",
      key: env.GROQ_API_KEY,
      model: "qwen/qwen3.8-27b",
    });
  }
  if (env.OPENROUTER_API_KEY) {
    providers.push({
      name: "openrouter",
      url: "https://openrouter.ai/api/v1/chat/completions",
      key: env.OPENROUTER_API_KEY,
      model: "google/gemma-4-31b-it:free",
    });
    providers.push({
      name: "openrouter",
      url: "https://openrouter.ai/api/v1/chat/completions",
      key: env.OPENROUTER_API_KEY,
      model: "nvidia/nemotron-3-ultra-550b-a55b:free",
    });
  }
  if (!providers.length) throw new Error("No LLM API keys configured");

  let ordered = providers;
  if (preferredModel && preferredModel !== "auto" && preferredModel.includes("/")) {
    const idx = preferredModel.indexOf("/");
    const prefProv = preferredModel.slice(0, idx);
    const prefName = preferredModel.slice(idx + 1);
    const match = providers.find((p) => p.name === prefProv && p.model === prefName);
    if (match) {
      ordered = [match, ...providers.filter((p) => p !== match)];
    } else if ((prefProv === "groq" && env.GROQ_API_KEY) || (prefProv === "openrouter" && env.OPENROUTER_API_KEY)) {
      ordered = [
        {
          name: prefProv,
          url: prefProv === "groq" ? "https://api.groq.com/openai/v1/chat/completions" : "https://openrouter.ai/api/v1/chat/completions",
          key: prefProv === "groq" ? env.GROQ_API_KEY : env.OPENROUTER_API_KEY,
          model: prefName,
        },
        ...providers,
      ];
    }
  }

  let lastErr = null;
  for (const p of ordered) {
    try {
      const payload = {
        model: p.model,
        messages,
        temperature: 0.3,
        max_tokens: 1200,
      };
      if (tools && tools.length) {
        payload.tools = tools;
        payload.tool_choice = "auto";
      }
      const res = await fetch(p.url, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "User-Agent": "CloudAgentLite/1.0",
          Authorization: `Bearer ${p.key}`,
        },
        body: JSON.stringify(payload),
        signal: AbortSignal.timeout(25000),
      });
      const data = await res.json();
      if (!res.ok) {
        lastErr = `${p.name} HTTP ${res.status}: ${JSON.stringify(data).slice(0, 200)}`;
        continue;
      }
      return { provider: p.name, model: data.model || p.model, data };
    } catch (e) {
      lastErr = `${p.name} error: ${e?.message || e}`;
    }
  }
  throw new Error(lastErr || "All LLM providers failed");
}

/** Flatten OpenAI-style message content (string or content-parts array) to a plain string. */
function contentToText(content) {
  if (typeof content === "string") return content;
  if (Array.isArray(content)) {
    const parts = [];
    for (const p of content) {
      if (typeof p === "string") parts.push(p);
      else if (p && typeof p === "object") {
        if (typeof p.text === "string") parts.push(p.text);
        else if (p.type === "image_url") parts.push("[image attached]");
      }
    }
    return parts.join("\n");
  }
  if (content && typeof content === "object" && typeof content.text === "string") return content.text;
  return "";
}

export function normalizeMessages(raw) {
  const list = Array.isArray(raw) ? raw : [];
  const out = [];
  for (const m of list) {
    if (!m || typeof m !== "object") continue;
    const role = m.role === "assistant" ? "assistant" : m.role === "user" ? "user" : null;
    if (!role) continue;
    const text = contentToText(m.content).trim();
    if (!text) continue;
    out.push({ role, content: text });
  }
  return out.slice(-12);
}

/**
 * Run the CloudAgent Lite tool-calling loop.
 * @param {Array} rawMessages OpenAI-style messages [{role:"user", content:"..."}]
 * @param {object} env Pages env bindings/secrets
 * @param {string} preferredModel "auto" or "<provider>/<model>"
 * @returns {Promise<{reply:string, model:string, tool_calls:Array, live_browser:any}>}
 */
export async function runAgent(rawMessages, env, preferredModel = "auto") {
  const cleaned = normalizeMessages(rawMessages);
  if (!cleaned.length) {
    const err = new Error("messages array required");
    err.status = 400;
    throw err;
  }
  const tools = buildTools(env);
  const conv = [{ role: "system", content: buildSystemPrompt(env) }, ...cleaned];
  const traces = [];
  const state = { live_browser: null };
  let usedModel = "";

  for (let round = 0; round < 4; round++) {
    const { provider, model, data } = await callLLM(conv, env, preferredModel, tools);
    usedModel = `${provider}/${model}`;
    const msg = data?.choices?.[0]?.message;
    if (!msg) throw new Error("Empty model choice");

    const tcs = Array.isArray(msg.tool_calls) ? msg.tool_calls : [];
    if (!tcs.length) {
      return {
        reply: msg.content || "",
        model: usedModel,
        tool_calls: traces,
        live_browser: state.live_browser,
      };
    }

    conv.push({ role: "assistant", content: msg.content || null, tool_calls: tcs });

    for (const tc of tcs) {
      const fnName = tc?.function?.name || "";
      let args = {};
      try {
        args = tc?.function?.arguments ? JSON.parse(tc.function.arguments) : {};
      } catch {
        args = {};
      }
      let result;
      try {
        result = await runTool(fnName, args, env, state);
      } catch (e) {
        result = { error: String(e?.message || e) };
      }
      const serialized = JSON.stringify(result);
      traces.push({ name: fnName, args, preview: serialized.slice(0, 300) });
      conv.push({
        role: "tool",
        tool_call_id: tc.id,
        name: fnName,
        content: serialized.slice(0, 6000),
      });
    }
  }

  const { provider, model, data } = await callLLM(conv, env, preferredModel, tools);
  usedModel = `${provider}/${model}`;
  return {
    reply: data?.choices?.[0]?.message?.content || "",
    model: usedModel,
    tool_calls: traces,
    live_browser: state.live_browser,
  };
}

export { workerId, workerName, kbEnabled, kstNow };
