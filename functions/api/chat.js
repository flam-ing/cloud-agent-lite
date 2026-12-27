import { runAgent } from "../../lib/agent.js";

export async function onRequestPost({ request, env }) {
  try {
    const body = await request.json().catch(() => ({}));
    const preferredModel = typeof body.model === "string" ? body.model.trim() : "auto";
    const res = await runAgent(body.messages, env, preferredModel);
    return Response.json(res);
  } catch (e) {
    const status = e?.status === 400 ? 400 : 500;
    return Response.json({ error: String(e?.message || e) }, { status });
  }
}
