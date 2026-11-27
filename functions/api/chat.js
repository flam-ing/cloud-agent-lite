import { startBrowserSession, stopBrowserSession } from "../../lib/browserbase.js";

const SYSTEM_PROMPT = `You are CloudAgent Lite, a real serverless AI agent running 100% on Cloudflare Pages Functions (zero OCI) with live Cloud Chrome (Browserbase) and Cloud VM (InstaBox) control.
Available tools:
- open_live_browser(): Launch a real live cloud Chrome browser session on Browserbase and display it interactively in the user's side pane. Whenever the user asks to open a browser, visit any website interactively, or sign in somewhere, IMMEDIATELY call open_live_browser() so the live Chrome window opens for them right next to the chat!
- close_live_browser(sessionId): Release/close a Browserbase session.
- instabox_status(): Check active sandbox VMs and org usage on InstaBox.
- instabox_create(name): Provision a new Ubuntu sandbox VM on InstaBox.
- instabox_delete(machineId): Delete/stop an InstaBox sandbox VM.
- web_search(query): Search the web via Tavily.
- read_url(url): Scrape and read a webpage in markdown via Firecrawl.
- current_time_kst(): Get current Korea Standard Time (KST).

Never claim you cannot open a browser or control VMs — use your tools directly and reply concisely in the user's language (Korean by default).`;

const TOOLS = [
  {
    type: "function",
    function: {
      name: "open_live_browser",
      description: "Launch a real interactive Cloud Chrome browser via Browserbase so it appears in the right pane.",
      parameters: { type: "object", properties: {} },
    },
  },
  {
    type: "function",
    function: {
      name: "close_live_browser",
      description: "Close and release a running Browserbase live Chrome session.",
      parameters: {
        type: "object",
        properties: {
          sessionId: { type: "string", description: "Browserbase session ID to release" },
        },
        required: ["sessionId"],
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
      name: "instabox_create",
      description: "Create a new cloud Linux sandbox VM on InstaBox.",
      parameters: {
        type: "object",
        properties: {
          name: { type: "string", description: "Optional machine name (default: agent-vm)" },
        },
      },
    },
  },
  {
    type: "function",
    function: {
      name: "instabox_delete",
      description: "Delete a cloud Linux sandbox VM on InstaBox by machine ID.",
      parameters: {
        type: "object",
        properties: {
          machineId: { type: "string", description: "InstaBox machine ID" },
        },
        required: ["machineId"],
      },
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

function kstNow() {
  const now = new Date();
  const kst = new Date(now.getTime() + 9 * 3600 * 1000);
  return {
    iso_kst: kst.toISOString().replace("Z", "+09:00"),
    formatted: kst.toISOString().slice(0, 19).replace("T", " ") + " KST",
  };
}

async function runTool(name, args, env, state) {
  if (name === "current_time_kst") {
    return kstNow();
  }
  if (name === "open_live_browser") {
    const sess = await startBrowserSession(env);
    if (sess.debuggerFullscreenUrl) {
      state.live_browser = { sessionId: sess.sessionId, url: sess.debuggerFullscreenUrl };
    }
    return sess;
  }
  if (name === "close_live_browser") {
    const res = await stopBrowserSession(String(args?.sessionId || ""), env);
    state.live_browser = null;
    return res;
  }
  if (name === "instabox_status") {
    if (!env.INSTABOX_API_KEY) return { error: "INSTABOX_API_KEY not configured" };
    const headers = { "X-API-Key": env.INSTABOX_API_KEY, "User-Agent": "CloudAgentLite/1.0" };
    const [mRes, uRes] = await Promise.all([
      fetch("https://api.instabox.sh/v1/machines", { headers, signal: AbortSignal.timeout(10000) }),
      fetch("https://api.instabox.sh/v1/usage", { headers, signal: AbortSignal.timeout(10000) }),
    ]);
    return {
      machines: mRes.ok ? await mRes.json() : { error: `HTTP ${mRes.status}` },
      usage: uRes.ok ? await uRes.json() : { error: `HTTP ${uRes.status}` },
    };
  }
  if (name === "instabox_create") {
    if (!env.INSTABOX_API_KEY) return { error: "INSTABOX_API_KEY not configured" };
    const res = await fetch("https://api.instabox.sh/v1/machines", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-API-Key": env.INSTABOX_API_KEY,
        "User-Agent": "CloudAgentLite/1.0",
      },
      body: JSON.stringify({ name: String(args?.name || "agent-vm") }),
      signal: AbortSignal.timeout(15000),
    });
    const d = await res.json().catch(() => ({}));
    return res.ok ? d : { error: `InstaBox create HTTP ${res.status}`, detail: d };
  }
  if (name === "instabox_delete") {
    if (!env.INSTABOX_API_KEY) return { error: "INSTABOX_API_KEY not configured" };
    const id = String(args?.machineId || "");
    if (!id) return { error: "machineId required" };
    const res = await fetch(`https://api.instabox.sh/v1/machines/${encodeURIComponent(id)}`, {
      method: "DELETE",
      headers: { "X-API-Key": env.INSTABOX_API_KEY, "User-Agent": "CloudAgentLite/1.0" },
      signal: AbortSignal.timeout(15000),
    });
    const d = await res.json().catch(() => ({ ok: res.ok }));
    return res.ok ? d : { error: `InstaBox delete HTTP ${res.status}`, detail: d };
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

async function callLLM(messages, env, preferredModel) {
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
      const res = await fetch(p.url, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "User-Agent": "CloudAgentLite/1.0",
          Authorization: `Bearer ${p.key}`,
        },
        body: JSON.stringify({
          model: p.model,
          messages,
          tools: TOOLS,
          tool_choice: "auto",
          temperature: 0.3,
          max_tokens: 1200,
        }),
        signal: AbortSignal.timeout(20000),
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

export async function onRequestPost({ request, env }) {
  try {
    const body = await request.json().catch(() => ({}));
    const preferredModel = typeof body.model === "string" ? body.model.trim() : "auto";
    const userMsgs = Array.isArray(body.messages) ? body.messages : [];
    const cleaned = userMsgs
      .filter((m) => m && (m.role === "user" || m.role === "assistant") && typeof m.content === "string")
      .slice(-12);

    if (!cleaned.length) {
      return Response.json({ error: "messages array required" }, { status: 400 });
    }

    const conv = [{ role: "system", content: SYSTEM_PROMPT }, ...cleaned];
    const traces = [];
    const state = { live_browser: null };
    let usedModel = "";

    for (let round = 0; round < 4; round++) {
      const { provider, model, data } = await callLLM(conv, env, preferredModel);
      usedModel = `${provider}/${model}`;
      const msg = data?.choices?.[0]?.message;
      if (!msg) throw new Error("Empty model choice");

      const tcs = Array.isArray(msg.tool_calls) ? msg.tool_calls : [];
      if (!tcs.length) {
        return Response.json({
          reply: msg.content || "",
          model: usedModel,
          tool_calls: traces,
          live_browser: state.live_browser,
        });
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

    const { provider, model, data } = await callLLM(conv, env, preferredModel);
    usedModel = `${provider}/${model}`;
    return Response.json({
      reply: data?.choices?.[0]?.message?.content || "",
      model: usedModel,
      tool_calls: traces,
      live_browser: state.live_browser,
    });
  } catch (e) {
    return Response.json({ error: String(e?.message || e) }, { status: 500 });
  }
}
