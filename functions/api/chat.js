import { execInMachine, listMachines, startDesktop, stopDesktop } from "../../lib/instabox.js";

const SYSTEM_PROMPT = `You are CloudAgent Lite, a real serverless AI agent running 100% on Cloudflare Pages Functions (zero OCI) with persistent InstaBox Cloud Desktop (Chrome) & Android 14 (Redroid) control.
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
- current_time_kst(): Get current Korea Standard Time (KST).

If the user asks to open a URL in the live browser, first ensure the desktop is open via open_live_desktop(), then use vm_exec() if needed to navigate Chrome or Android to that URL. Reply concisely in the user's language (Korean by default).`;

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
