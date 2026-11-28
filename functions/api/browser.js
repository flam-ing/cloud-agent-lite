import { getDesktopStatus, startDesktop, stopDesktop } from "../../lib/instabox.js";

export async function onRequestPost({ request, env }) {
  try {
    const body = await request.json().catch(() => ({}));
    const action = body?.action;
    if (action === "start") {
      const mode = body?.mode === "android" ? "android" : "chrome";
      return Response.json(await startDesktop(env, { mode }));
    }
    if (action === "stop") {
      return Response.json(await stopDesktop(env, body?.machineId || body?.sessionId));
    }
    if (action === "status") {
      return Response.json(await getDesktopStatus(env));
    }
    return Response.json({ error: "action must be 'start', 'stop', or 'status'" }, { status: 400 });
  } catch (e) {
    return Response.json({ error: String(e?.message || e) }, { status: 500 });
  }
}
