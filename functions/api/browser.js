import { startBrowserSession, stopBrowserSession } from "../../lib/browserbase.js";

export async function onRequestPost({ request, env }) {
  try {
    const body = await request.json().catch(() => ({}));
    const action = body?.action;
    if (action === "start") {
      return Response.json(await startBrowserSession(env));
    }
    if (action === "stop") {
      return Response.json(await stopBrowserSession(body?.sessionId, env));
    }
    return Response.json({ error: "action must be 'start' or 'stop'" }, { status: 400 });
  } catch (e) {
    return Response.json({ error: String(e?.message || e) }, { status: 500 });
  }
}
