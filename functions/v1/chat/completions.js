import { runAgent, workerId, workerName } from "../../../lib/agent.js";
import { CORS, isAuthorized } from "../../a2a.js";

function newCompletionId() {
  const uuid = typeof crypto !== "undefined" && crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(36).slice(2)}`;
  return `chatcmpl-${uuid}`;
}

/**
 * OpenAI-compatible chat completions bridge (so bots.ai-ing.org/room/ or any
 * OpenAI-compatible client can call this worker as a custom bot).
 * POST /v1/chat/completions  body: {model, messages, stream?}
 */
export async function onRequestPost({ request, env }) {
  if (!isAuthorized(request, env)) {
    return Response.json(
      { error: { message: "Unauthorized: invalid or missing token", type: "authentication_error", code: "invalid_api_key" } },
      { status: 401, headers: CORS }
    );
  }
  let body;
  try {
    body = await request.json();
  } catch {
    return Response.json(
      { error: { message: "invalid JSON body", type: "invalid_request_error" } },
      { status: 400, headers: CORS }
    );
  }
  const messages = Array.isArray(body?.messages) ? body.messages : null;
  if (!messages || !messages.length) {
    return Response.json(
      { error: { message: "messages array required", type: "invalid_request_error" } },
      { status: 400, headers: CORS }
    );
  }
  // Pass through an explicit "<provider>/<model>" preference; anything else → auto.
  const rawModel = typeof body.model === "string" ? body.model.trim() : "";
  const preferredModel = /^(groq|openrouter)\//.test(rawModel) ? rawModel : "auto";
  const wantStream = body.stream === true;

  try {
    const res = await runAgent(messages, env, preferredModel);
    const id = newCompletionId();
    const created = Math.floor(Date.now() / 1000);
    const modelId = rawModel && !/^(groq|openrouter)\//.test(rawModel) ? rawModel : `cloud-agent-${workerId(env) || "lite"}`;
    const reply = res.reply || "";

    if (wantStream) {
      const chunk1 = {
        id,
        object: "chat.completion.chunk",
        created,
        model: modelId,
        choices: [{ index: 0, delta: { role: "assistant", content: reply }, finish_reason: null }],
      };
      const chunk2 = {
        id,
        object: "chat.completion.chunk",
        created,
        model: modelId,
        choices: [{ index: 0, delta: {}, finish_reason: "stop" }],
      };
      const sse = `data: ${JSON.stringify(chunk1)}\n\ndata: ${JSON.stringify(chunk2)}\n\ndata: [DONE]\n\n`;
      return new Response(sse, {
        status: 200,
        headers: {
          ...CORS,
          "Content-Type": "text/event-stream; charset=utf-8",
          "Cache-Control": "no-cache",
          "X-Worker-Id": workerId(env) || "local",
          "X-Agent-Model": res.model || "",
        },
      });
    }

    return Response.json(
      {
        id,
        object: "chat.completion",
        created,
        model: modelId,
        choices: [{ index: 0, message: { role: "assistant", content: reply }, finish_reason: "stop" }],
        usage: { prompt_tokens: 0, completion_tokens: 0, total_tokens: 0 },
        metadata: {
          worker_id: workerId(env) || "local",
          worker_name: workerName(env),
          upstream_model: res.model,
          tool_calls: res.tool_calls || [],
          live_browser: res.live_browser || null,
        },
      },
      { status: 200, headers: { ...CORS, "X-Worker-Id": workerId(env) || "local", "X-Agent-Model": res.model || "" } }
    );
  } catch (e) {
    const status = e?.status === 400 ? 400 : 500;
    return Response.json(
      { error: { message: String(e?.message || e), type: "server_error" } },
      { status, headers: CORS }
    );
  }
}

export async function onRequestOptions() {
  return new Response(null, { status: 204, headers: CORS });
}
