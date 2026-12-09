const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Authorization",
};

const KV_KEY = "active_tunnel";

function jsonResponse(payload, status = 200) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
      ...CORS_HEADERS,
    },
  });
}

function offlineHtml() {
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>Kuro-Music · Offline</title>
  <style>
    body { margin:0; min-height:100vh; display:grid; place-items:center; background:#09090B; color:#FAFAFA; font-family:system-ui,-apple-system,sans-serif; padding:24px; }
    .card { max-width:420px; background:#131316; border:1px solid rgba(255,255,255,0.1); border-radius:16px; padding:24px; text-align:center; }
    h1 { margin:0 0 8px; font-size:20px; }
    p { margin:0; color:#A1A1AA; font-size:14px; line-height:1.5; }
    .dot { display:inline-block; width:8px; height:8px; border-radius:999px; background:#F59E0B; margin-right:8px; }
  </style>
</head>
<body>
  <div class="card">
    <h1><span class="dot"></span>Kuro-Music Server Offline</h1>
    <p>No active Cloudflare Quick Tunnel is registered yet. Make sure the home Docker stack is running and refresh in a few seconds.</p>
  </div>
</body>
</html>`;
}

export default {
  async fetch(request, env) {
    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: CORS_HEADERS });
    }

    const url = new URL(request.url);

    if (url.pathname === "/_update" && request.method === "POST") {
      const auth = request.headers.get("Authorization") || "";
      const expected = `Bearer ${env.UPDATE_SECRET || ""}`;
      if (!env.UPDATE_SECRET || auth !== expected) {
        return jsonResponse({ error: "Unauthorized" }, 401);
      }

      let body;
      try {
        body = await request.json();
      } catch {
        return jsonResponse({ error: "Invalid JSON body" }, 400);
      }

      const target = typeof body?.url === "string" ? body.url.trim().replace(/\/+$/, "") : "";
      if (!target.startsWith("https://")) {
        return jsonResponse({ error: "url must start with https://" }, 400);
      }

      const record = {
        url: target,
        updated_at: new Date().toISOString(),
      };
      await env.KURO_KV.put(KV_KEY, JSON.stringify(record));
      return jsonResponse({ ok: true, ...record }, 200);
    }

    const raw = await env.KURO_KV.get(KV_KEY);
    let record = null;
    if (raw) {
      try {
        record = JSON.parse(raw);
      } catch {
        record = null;
      }
    }

    if (url.pathname === "/endpoint") {
      if (!record?.url) {
        return jsonResponse({ error: "No active tunnel registered yet" }, 503);
      }
      return jsonResponse(record, 200);
    }

    if (!record?.url) {
      return new Response(offlineHtml(), {
        status: 503,
        headers: {
          "Content-Type": "text/html; charset=utf-8",
          "Cache-Control": "no-store",
        },
      });
    }

    const targetUrl = `${record.url}${url.pathname}${url.search}`;
    return new Response(null, {
      status: 302,
      headers: {
        Location: targetUrl,
        "Cache-Control": "no-store",
        ...CORS_HEADERS,
      },
    });
  },
};
