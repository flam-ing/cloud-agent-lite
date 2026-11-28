export async function onRequestGet({ env }) {
  return Response.json({
    ok: true,
    mode: "serverless-cloudflare-pages",
    configured_tools: {
      llm_groq: !!env.GROQ_API_KEY,
      llm_openrouter: !!env.OPENROUTER_API_KEY,
      web_search_tavily: !!env.TAVILY_API_KEY,
      scrape_firecrawl: !!env.FIRECRAWL_API_KEY,
      vm_instabox: !!env.INSTABOX_API_KEY,
      desktop_instabox: !!env.INSTABOX_API_KEY,
    },
  });
}
