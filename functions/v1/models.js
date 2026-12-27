import { workerId, workerName } from "../../lib/agent.js";
import { CORS, isAuthorized } from "../a2a.js";

/** OpenAI-compatible model list. GET /v1/models */
export async function onRequestGet({ request, env }) {
  if (!isAuthorized(request, env)) {
    return Response.json(
      { error: { message: "Unauthorized: invalid or missing token", type: "authentication_error", code: "invalid_api_key" } },
      { status: 401, headers: CORS }
    );
  }
  const wid = workerId(env) || "lite";
  const created = 1735689600; // 2025-01-01T00:00:00Z
  const id = `cloud-agent-${wid}`;
  return Response.json(
    {
      object: "list",
      data: [
        { id, object: "model", created, owned_by: "flam-ing", name: workerName(env) },
        { id: "cloud-agent-lite", object: "model", created, owned_by: "flam-ing", name: workerName(env) },
        { id: "groq/openai/gpt-oss-120b", object: "model", created, owned_by: "groq" },
        { id: "openrouter/google/gemma-4-31b-it:free", object: "model", created, owned_by: "openrouter" },
      ],
    },
    { status: 200, headers: CORS }
  );
}

export async function onRequestOptions() {
  return new Response(null, { status: 204, headers: CORS });
}
