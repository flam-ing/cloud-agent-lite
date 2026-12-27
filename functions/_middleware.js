import { buildAgentCard } from "./a2a.js";

/**
 * Serves the A2A Agent Card at /.well-known/agent.json (and the newer
 * /.well-known/agent-card.json alias) for every worker deployment.
 * Everything else falls through to the normal Pages routing/static assets.
 */
export async function onRequest(context) {
  const url = new URL(context.request.url);
  if (url.pathname === "/.well-known/agent.json" || url.pathname === "/.well-known/agent-card.json") {
    const headers = {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "public, max-age=300",
      "Access-Control-Allow-Origin": "*",
      "Access-Control-Allow-Methods": "GET, OPTIONS",
    };
    if (context.request.method === "OPTIONS") return new Response(null, { status: 204, headers });
    if (context.request.method !== "GET" && context.request.method !== "HEAD") {
      return new Response(JSON.stringify({ error: "method not allowed" }), { status: 405, headers });
    }
    const card = buildAgentCard(url.origin, context.env);
    return new Response(context.request.method === "HEAD" ? null : JSON.stringify(card, null, 2), {
      status: 200,
      headers,
    });
  }
  return context.next();
}
