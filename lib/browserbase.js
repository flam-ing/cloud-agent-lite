export async function startBrowserSession(env) {
  if (!env.BROWSERBASE_API_KEY || !env.BROWSERBASE_PROJECT_ID) {
    throw new Error("BROWSERBASE_API_KEY or BROWSERBASE_PROJECT_ID not configured");
  }
  const createRes = await fetch("https://api.browserbase.com/v1/sessions", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-BB-API-Key": env.BROWSERBASE_API_KEY,
    },
    body: JSON.stringify({ projectId: env.BROWSERBASE_PROJECT_ID }),
    signal: AbortSignal.timeout(15000),
  });
  const created = await createRes.json().catch(() => ({}));
  if (!createRes.ok || !created?.id) {
    throw new Error(`Browserbase create HTTP ${createRes.status}: ${JSON.stringify(created).slice(0, 200)}`);
  }

  const dbgRes = await fetch(`https://api.browserbase.com/v1/sessions/${created.id}/debug`, {
    headers: { "X-BB-API-Key": env.BROWSERBASE_API_KEY },
    signal: AbortSignal.timeout(10000),
  });
  const dbg = await dbgRes.json().catch(() => ({}));
  if (!dbgRes.ok) {
    throw new Error(`Browserbase debug HTTP ${dbgRes.status}: ${JSON.stringify(dbg).slice(0, 200)}`);
  }

  return {
    ok: true,
    sessionId: created.id,
    status: created.status || "RUNNING",
    debuggerFullscreenUrl: dbg.debuggerFullscreenUrl || "",
    debuggerUrl: dbg.debuggerUrl || "",
  };
}

export async function stopBrowserSession(sessionId, env) {
  if (!env.BROWSERBASE_API_KEY || !env.BROWSERBASE_PROJECT_ID) {
    throw new Error("BROWSERBASE_API_KEY or BROWSERBASE_PROJECT_ID not configured");
  }
  if (!sessionId) throw new Error("sessionId required");
  const res = await fetch(`https://api.browserbase.com/v1/sessions/${encodeURIComponent(sessionId)}`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-BB-API-Key": env.BROWSERBASE_API_KEY,
    },
    body: JSON.stringify({
      projectId: env.BROWSERBASE_PROJECT_ID,
      status: "REQUEST_RELEASE",
    }),
    signal: AbortSignal.timeout(10000),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(`Browserbase stop HTTP ${res.status}: ${JSON.stringify(data).slice(0, 200)}`);
  }
  return { ok: true, released: sessionId, status: data.status || "REQUEST_RELEASE" };
}
