const API_BASE = "https://api.instabox.sh/v1";

function requireApiKey(env) {
  if (!env?.INSTABOX_API_KEY) {
    throw new Error("INSTABOX_API_KEY is not configured");
  }
  return env.INSTABOX_API_KEY;
}

function modeToTemplate(mode) {
  return mode === "android" ? "android" : "agent-browser";
}

function templateToMode(templateId) {
  return templateId === "android" ? "android" : "chrome";
}

async function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function ibFetch(env, method, path, { body, idemp = false, extraHeaders = {}, timeoutMs = 25000 } = {}) {
  const apiKey = requireApiKey(env);
  const headers = {
    "X-API-Key": apiKey,
    "User-Agent": "CloudAgentLite/1.0",
    ...extraHeaders,
  };
  if (idemp) {
    headers["Idempotency-Key"] = crypto.randomUUID();
  }
  const init = {
    method,
    headers,
    signal: AbortSignal.timeout(timeoutMs),
  };
  if (body !== undefined) {
    headers["Content-Type"] = "application/json";
    init.body = JSON.stringify(body);
  }
  const res = await fetch(`${API_BASE}${path}`, init);
  const raw = await res.text();
  let data = {};
  try {
    data = raw ? JSON.parse(raw) : {};
  } catch {
    data = { raw };
  }
  if (!res.ok) {
    const msg = data?.error?.message || data?.message || raw.slice(0, 200);
    throw new Error(`InstaBox ${method} ${path} HTTP ${res.status}: ${msg}`);
  }
  return data;
}

export async function listMachines(env) {
  const data = await ibFetch(env, "GET", "/machines");
  return Array.isArray(data?.machines) ? data.machines : [];
}

async function waitForRunning(env, machineId, maxWaitMs = 45000) {
  const deadline = Date.now() + maxWaitMs;
  while (Date.now() < deadline) {
    const m = await ibFetch(env, "GET", `/machines/${encodeURIComponent(machineId)}`);
    if (m.state === "running") return m;
    if (m.state === "failed" || m.state === "error") {
      throw new Error(`InstaBox machine ${machineId} entered state: ${m.state}`);
    }
    await sleep(1500);
  }
  throw new Error(`Timed out waiting for InstaBox machine ${machineId} to start`);
}

async function waitForDeleted(env, machineId, maxWaitMs = 20000) {
  const deadline = Date.now() + maxWaitMs;
  while (Date.now() < deadline) {
    const machines = await listMachines(env);
    if (!machines.some((m) => m.id === machineId)) return;
    await sleep(1000);
  }
  throw new Error(`Timed out waiting for InstaBox machine ${machineId} deletion`);
}

async function ensureDesktopStarted(env, machineId) {
  const started = await ibFetch(env, "POST", `/machines/${encodeURIComponent(machineId)}/desktop`, {
    body: { action: "start", width: 1280, height: 800 },
  });
  if (started?.running) return started;

  const deadline = Date.now() + 25000;
  while (Date.now() < deadline) {
    await sleep(1500);
    const st = await ibFetch(env, "POST", `/machines/${encodeURIComponent(machineId)}/desktop`, {
      body: { action: "status" },
    });
    if (st?.running) return st;
    if (st?.failed) throw new Error("InstaBox desktop failed to start");
  }
  return started;
}

async function createStreamUrl(env, machineId) {
  return ibFetch(env, "POST", `/machines/${encodeURIComponent(machineId)}/desktop/stream`, {
    body: { viewOnly: false, ttlSeconds: 3600 },
  });
}

/**
 * Start (or reuse/switch to) an InstaBox VM with live interactive desktop streaming.
 * Supports "chrome" (agent-browser) and "android" (Android 14 / Redroid) modes.
 */
export async function startDesktop(env, { mode = "chrome" } = {}) {
  const normalizedMode = mode === "android" ? "android" : "chrome";
  const targetTemplate = modeToTemplate(normalizedMode);
  const machines = await listMachines(env);

  let target = machines.find((m) => m?.template?.id === targetTemplate);

  if (!target && machines.length > 0) {
    // Free tier allows 1 machine per org: remove the other-template machine before switching.
    for (const m of machines) {
      await stopDesktop(env, m.id);
      await waitForDeleted(env, m.id);
    }
  }

  if (target) {
    if (target.state !== "running") {
      try {
        await ibFetch(env, "POST", `/machines/${encodeURIComponent(target.id)}/start`, { idemp: true });
      } catch (e) {
        if (target.state === "suspended" || target.state === "paused") {
          await ibFetch(env, "POST", `/machines/${encodeURIComponent(target.id)}/resume`, { idemp: true });
        } else {
          throw e;
        }
      }
      target = await waitForRunning(env, target.id);
    }
  } else {
    const created = await ibFetch(env, "POST", "/machines", {
      idemp: true,
      body: {
        name: normalizedMode === "android" ? "agent-android" : "agent-chrome",
        template: targetTemplate,
      },
    });
    if (!created?.machineId) {
      throw new Error(`Unexpected create response: ${JSON.stringify(created)}`);
    }
    target = await waitForRunning(env, created.machineId);
  }

  await ensureDesktopStarted(env, target.id);
  const stream = await createStreamUrl(env, target.id);

  return {
    ok: true,
    running: true,
    machineId: target.id,
    mode: normalizedMode,
    template: targetTemplate,
    streamUrl: stream?.url || "",
    expiresAt: stream?.expiresAt || "",
  };
}

/**
 * Check if a running InstaBox VM exists and return its fresh desktop stream URL.
 * Does not wake paused/stopped machines on initial page load.
 */
export async function getDesktopStatus(env) {
  if (!env?.INSTABOX_API_KEY) {
    return { ok: true, running: false };
  }
  const machines = await listMachines(env);
  if (!machines.length) {
    return { ok: true, running: false };
  }
  const running = machines.find((m) => m.state === "running");
  if (!running) {
    const first = machines[0];
    return {
      ok: true,
      running: false,
      machineId: first.id,
      state: first.state,
      mode: templateToMode(first?.template?.id),
    };
  }
  await ensureDesktopStarted(env, running.id);
  const stream = await createStreamUrl(env, running.id);
  return {
    ok: true,
    running: true,
    machineId: running.id,
    mode: templateToMode(running?.template?.id),
    template: running?.template?.id || "agent-browser",
    streamUrl: stream?.url || "",
    expiresAt: stream?.expiresAt || "",
  };
}

/**
 * Delete an InstaBox machine cleanly with required confirmation header.
 */
export async function stopDesktop(env, machineId) {
  let targetId = machineId;
  if (!targetId) {
    const machines = await listMachines(env);
    targetId = machines[0]?.id;
  }
  if (!targetId) {
    return { ok: true, deleted: null, message: "No active machine" };
  }
  const res = await ibFetch(env, "DELETE", `/machines/${encodeURIComponent(targetId)}`, {
    idemp: true,
    extraHeaders: { "X-Confirm-Delete": targetId },
  });
  return { ok: true, deleted: targetId, operation: res };
}

/**
 * Execute a shell command inside the running InstaBox VM via REST API.
 */
export async function execInMachine(env, cmd, machineId) {
  if (!cmd || typeof cmd !== "string") {
    throw new Error("cmd string is required");
  }
  let targetId = machineId;
  let templateId = "";
  if (!targetId) {
    const machines = await listMachines(env);
    const active = machines.find((m) => m.state === "running") || machines[0];
    if (!active) {
      return { error: "No active InstaBox VM. Call open_live_desktop first." };
    }
    if (active.state !== "running") {
      await ibFetch(env, "POST", `/machines/${encodeURIComponent(active.id)}/start`, { idemp: true });
      await waitForRunning(env, active.id);
    }
    targetId = active.id;
    templateId = active?.template?.id || "";
  }
  const res = await ibFetch(env, "POST", `/machines/${encodeURIComponent(targetId)}/exec`, {
    body: { cmd },
    timeoutMs: 25000,
  });
  return {
    machineId: targetId,
    mode: templateId ? templateToMode(templateId) : undefined,
    exitCode: res.exitCode ?? null,
    stdout: String(res.stdout || "").slice(0, 5000),
    stderr: String(res.stderr || "").slice(0, 2000),
    timedOut: !!res.timedOut,
  };
}
