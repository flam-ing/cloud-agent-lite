import { runAgent, workerId, workerName, kbEnabled } from "../lib/agent.js";

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Authorization, X-A2A-Token",
  "Access-Control-Max-Age": "86400",
};

function newId(prefix) {
  const uuid = typeof crypto !== "undefined" && crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(36).slice(2)}`;
  return `${prefix}-${uuid}`;
}

function baseUrl(origin) {
  return String(origin || "").replace(/\/+$/, "");
}

/** Standard A2A Agent Card for this worker (GET /.well-known/agent.json). */
export function buildAgentCard(origin, env) {
  const wid = workerId(env) || "local";
  const name = workerName(env);
  const base = baseUrl(origin);
  const skills = [
    {
      id: "cloud-agent",
      name: "CloudAgent Lite worker",
      description:
        "General-purpose serverless agent: agentic chat with LLM fallback (Groq → OpenRouter), live web search (Tavily), URL reading (Firecrawl), and InstaBox cloud desktop (Chrome) / Android 14 (Redroid) sandbox VMs.",
      tags: ["general", "web-search", "scrape", "instabox", "cloud-desktop", "android"],
      examples: ["최신 뉴스를 검색해서 3줄로 요약해줘", "이 URL을 읽고 핵심만 정리해줘", "브라우저를 열어서 사이트에 접속해줘"],
      inputModes: ["text/plain"],
      outputModes: ["text/plain"],
    },
  ];
  if (kbEnabled(env)) {
    skills.push({
      id: "personal-kb",
      name: "Personal KB lookup",
      description: "Read-only lookup against Minwoo's personal knowledge base MCP (kb_search, ask_personal_kb).",
      tags: ["kb", "notes", "personal"],
      examples: ["내 KB에서 포트원 관련 기록 찾아줘"],
      inputModes: ["text/plain"],
      outputModes: ["text/plain"],
    });
  }
  return {
    name,
    description: `CloudAgent Lite serverless worker #${wid} on Cloudflare Pages Functions with web search, URL scraping, cloud desktop/Android VMs and automatic LLM fallback${kbEnabled(env) ? ", plus read-only personal KB MCP tools" : ""}.`,
    url: base,
    version: "0.1.0",
    protocolVersion: "0.3.0",
    provider: { organization: "flam-ing", url: "https://github.com/flam-ing/cloud-agent-lite" },
    capabilities: { streaming: false, pushNotifications: false, stateTransitionHistory: false },
    defaultInputModes: ["text/plain"],
    defaultOutputModes: ["text/plain"],
    skills,
    metadata: {
      worker_id: wid,
      worker_name: name,
      a2a_endpoint: `${base}/a2a`,
      chat_endpoint: `${base}/api/chat`,
      openai_compatible_endpoint: `${base}/v1/chat/completions`,
      auth: env?.A2A_TOKEN ? "bearer" : "none",
    },
  };
}

function isAuthorized(request, env) {
  const expected = String(env?.A2A_TOKEN || "").trim();
  if (!expected) return true;
  const auth = (request.headers.get("authorization") || "").trim();
  let token = "";
  if (auth.toLowerCase().startsWith("bearer ")) token = auth.slice(7).trim();
  else if (auth) token = auth;
  if (!token) token = (request.headers.get("x-a2a-token") || "").trim();
  return !!token && token === expected;
}

function partsToText(parts) {
  if (!Array.isArray(parts)) return "";
  const out = [];
  for (const p of parts) {
    if (!p) continue;
    if (typeof p === "string") out.push(p);
    else if (typeof p.text === "string") out.push(p.text);
    else if (p.kind === "text" && typeof p.text === "string") out.push(p.text);
  }
  return out.join("\n").trim();
}

function extractMessageText(msg) {
  if (!msg) return "";
  if (typeof msg === "string") return msg.trim();
  if (typeof msg === "object") {
    if (Array.isArray(msg.parts)) return partsToText(msg.parts);
    if (typeof msg.text === "string") return msg.text.trim();
    if (typeof msg.content === "string") return msg.content.trim();
    if (Array.isArray(msg.content)) return partsToText(msg.content);
    if (Array.isArray(msg.messages)) {
      // last user message inside a nested message object
      for (let i = msg.messages.length - 1; i >= 0; i--) {
        const m = msg.messages[i];
        if (m && (m.role === "user" || !m.role)) return extractMessageText(m);
      }
    }
  }
  return "";
}

function historyToMessages(raw) {
  const list = Array.isArray(raw) ? raw : [];
  const out = [];
  for (const m of list) {
    if (!m || typeof m !== "object") continue;
    const role = m.role === "assistant" || m.role === "agent" ? "assistant" : "user";
    let text = "";
    if (Array.isArray(m.parts)) text = partsToText(m.parts);
    else if (typeof m.content === "string") text = m.content.trim();
    else if (Array.isArray(m.content)) text = partsToText(m.content);
    else if (typeof m.text === "string") text = m.text.trim();
    if (text) out.push({ role, content: text });
  }
  return out.slice(-8);
}

function rpcError(id, code, message, status = 200) {
  return Response.json({ jsonrpc: "2.0", id: id ?? null, error: { code, message } }, { status, headers: CORS });
}

function buildTaskResult({ taskId, contextId, userMsgId, prompt, reply, model, tool_calls, live_browser, wid, name }) {
  const ts = new Date().toISOString();
  const agentMessage = {
    kind: "message",
    role: "agent",
    messageId: newId("msg"),
    parts: [{ kind: "text", text: reply || "" }],
    contextId,
    taskId,
    metadata: { worker_id: wid, worker_name: name, model },
  };
  const history = [
    {
      kind: "message",
      role: "user",
      messageId: userMsgId || newId("msg"),
      parts: [{ kind: "text", text: prompt }],
      contextId,
      taskId,
    },
    agentMessage,
  ];
  return {
    kind: "task",
    id: taskId,
    contextId,
    status: { state: "completed", timestamp: ts, message: agentMessage },
    artifacts: [
      {
        artifactId: newId("art"),
        name: "reply",
        description: "CloudAgent Lite reply",
        parts: [{ kind: "text", text: reply || "" }],
        metadata: { worker_id: wid, model },
      },
    ],
    history,
    metadata: {
      worker_id: wid,
      worker_name: name,
      model,
      tool_calls: Array.isArray(tool_calls) ? tool_calls : [],
      live_browser: live_browser || null,
    },
  };
}

export async function onRequestPost({ request, env }) {
  const origin = new URL(request.url).origin;
  const wid = workerId(env) || "local";
  const name = workerName(env);

  let body;
  try {
    body = await request.json();
  } catch {
    return Response.json({ ok: false, error: "invalid JSON body" }, { status: 400, headers: CORS });
  }
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return Response.json({ ok: false, error: "JSON body must be an object" }, { status: 400, headers: CORS });
  }

  const isRpc = body.jsonrpc === "2.0" || (typeof body.method === "string" && body.params !== undefined);
  const rpcId = body.id !== undefined ? body.id : null;

  if (!isAuthorized(request, env)) {
    if (isRpc) return rpcError(rpcId, -32001, "Unauthorized: invalid or missing A2A token", 401);
    return Response.json({ ok: false, error: "Unauthorized: invalid or missing A2A token" }, { status: 401, headers: CORS });
  }

  let prompt = "";
  let history = [];
  let contextId = "";
  let taskId = "";
  let userMsgId = "";
  let preferredModel = "auto";
  let stream = false;

  if (isRpc) {
    const method = String(body.method || "").trim();
    const params = body.params && typeof body.params === "object" ? body.params : {};
    const supported = ["message/send", "tasks/send", "message/stream", "tasks/sendSubscribe"];
    if (!supported.includes(method)) {
      return rpcError(
        rpcId,
        -32601,
        `Method not found: ${method || "(missing)"}. Supported: ${supported.join(", ")} (stateless worker; tasks/get is not supported)`,
        200
      );
    }
    stream = method === "message/stream" || method === "tasks/sendSubscribe";
    const msg = params.message || params.input || (params.prompt !== undefined ? { text: String(params.prompt) } : null);
    prompt = extractMessageText(msg);
    history = historyToMessages(params.history || params.messages);
    contextId = String(params.contextId || (msg && msg.contextId) || body.contextId || newId("ctx"));
    taskId = String(params.id || (msg && msg.taskId) || newId("task"));
    userMsgId = String((msg && msg.messageId) || newId("msg"));
    preferredModel = String(params.model || body.model || "auto").trim() || "auto";
    if (!prompt) {
      return rpcError(rpcId, -32602, "Invalid params: message has no text parts", 400);
    }
  } else {
    // Simple JSON: {prompt | message | text | query | messages}
    if (Array.isArray(body.messages)) {
      history = historyToMessages(body.messages.slice(0, -1));
      const last = body.messages[body.messages.length - 1];
      prompt = last ? extractMessageText(last) : "";
    }
    if (!prompt) prompt = extractMessageText(body.message || body.prompt || body.text || body.query || "");
    contextId = String(body.contextId || newId("ctx"));
    taskId = String(body.taskId || newId("task"));
    userMsgId = newId("msg");
    preferredModel = String(body.model || "auto").trim() || "auto";
    stream = body.stream === true;
    if (!prompt) {
      return Response.json(
        { ok: false, error: "prompt, message or text is required (or use A2A JSON-RPC message/send)" },
        { status: 400, headers: CORS }
      );
    }
  }

  try {
    const res = await runAgent([...history, { role: "user", content: prompt }], env, preferredModel);
    if (isRpc) {
      const task = buildTaskResult({
        taskId,
        contextId,
        userMsgId,
        prompt,
        reply: res.reply || "",
        model: res.model,
        tool_calls: res.tool_calls,
        live_browser: res.live_browser,
        wid,
        name,
      });
      const rpcResponse = { jsonrpc: "2.0", id: rpcId, result: task };
      if (stream) {
        const sse = `data: ${JSON.stringify(rpcResponse)}\n\ndata: [DONE]\n\n`;
        return new Response(sse, {
          status: 200,
          headers: { ...CORS, "Content-Type": "text/event-stream; charset=utf-8", "Cache-Control": "no-cache" },
        });
      }
      return Response.json(rpcResponse, { status: 200, headers: CORS });
    }
    return Response.json(
      {
        ok: true,
        worker_id: wid,
        worker_name: name,
        task_id: taskId,
        context_id: contextId,
        status: "completed",
        reply: res.reply || "",
        model: res.model,
        tool_calls: res.tool_calls || [],
        live_browser: res.live_browser || null,
      },
      { status: 200, headers: CORS }
    );
  } catch (e) {
    const status = e?.status === 400 ? 400 : 500;
    if (isRpc) return rpcError(rpcId, -32603, `Internal error: ${String(e?.message || e)}`, status);
    return Response.json({ ok: false, error: String(e?.message || e) }, { status, headers: CORS });
  }
}

export async function onRequestGet({ request, env }) {
  const origin = new URL(request.url).origin;
  return Response.json(
    {
      ok: true,
      worker_id: workerId(env) || "local",
      worker_name: workerName(env),
      service: "cloud-agent-lite-a2a",
      auth_required: !!env?.A2A_TOKEN,
      endpoints: {
        agent_card: `${baseUrl(origin)}/.well-known/agent.json`,
        a2a: `${baseUrl(origin)}/a2a`,
        api_a2a: `${baseUrl(origin)}/api/a2a`,
        chat: `${baseUrl(origin)}/api/chat`,
        openai_compatible: `${baseUrl(origin)}/v1/chat/completions`,
      },
      methods: ["message/send", "tasks/send", "message/stream", "tasks/sendSubscribe"],
    },
    { status: 200, headers: CORS }
  );
}

export async function onRequestOptions() {
  return new Response(null, { status: 204, headers: CORS });
}

export { CORS, isAuthorized };
