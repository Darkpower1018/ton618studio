const DEVELOPMENT_SUPABASE_URL = "https://sdkcfhlmwdkmubseruih.supabase.co";

function hexToBytes(hex) {
  if (!/^[0-9a-f]+$/i.test(hex) || hex.length % 2 !== 0) {
    throw new Error("Invalid hexadecimal signature");
  }
  const bytes = new Uint8Array(hex.length / 2);
  for (let i = 0; i < bytes.length; i++) {
    bytes[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  }
  return bytes;
}

async function verifyDiscordRequest(request, body, publicKey) {
  const signature = request.headers.get("X-Signature-Ed25519");
  const timestamp = request.headers.get("X-Signature-Timestamp");
  if (!signature || !timestamp || !publicKey) return false;

  try {
    const key = await crypto.subtle.importKey(
      "raw",
      hexToBytes(publicKey),
      { name: "Ed25519" },
      false,
      ["verify"]
    );
    return await crypto.subtle.verify(
      { name: "Ed25519" },
      key,
      hexToBytes(signature),
      new TextEncoder().encode(timestamp + body)
    );
  } catch {
    return false;
  }
}

function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "content-type": "application/json; charset=utf-8" }
  });
}

function validateDevelopmentEnvironment(env) {
  const url = String(env.SUPABASE_URL || "").replace(/\/+$/, "");
  if (url !== DEVELOPMENT_SUPABASE_URL) {
    throw new Error("Safety stop: this Worker may only use the TON618 development Supabase project.");
  }
  if (!env.SUPABASE_SERVICE_ROLE_KEY) {
    throw new Error("Missing development Supabase service role secret.");
  }
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    if (request.method === "GET" && url.pathname === "/") {
      return json({
        service: "TON618 Discord Worker",
        environment: "development",
        status: "scaffold-only",
        note: "Discord interactions are not enabled until the development Discord application is verified."
      });
    }

    if (request.method !== "POST" || url.pathname !== "/interactions") {
      return json({ error: "Not found" }, 404);
    }

    const body = await request.text();
    const valid = await verifyDiscordRequest(request, body, env.DISCORD_PUBLIC_KEY);
    if (!valid) return new Response("Invalid request signature", { status: 401 });

    let interaction;
    try {
      interaction = JSON.parse(body);
    } catch {
      return new Response("Invalid JSON", { status: 400 });
    }

    // Discord endpoint verification (PING).
    if (interaction.type === 1) return json({ type: 1 });

    // Fail closed until the full interaction handlers are ported and tested.
    // Do not route live customer/worker interactions to this scaffold.
    return json({
      type: 4,
      data: {
        content: "TON618 開發版 Bot 正在設定中，請稍後再試。",
        flags: 64
      }
    });
  },

  async scheduled(_controller, env) {
    // Cron processing will be added only after the development DB schema and
    // Discord development application have been verified.
    validateDevelopmentEnvironment(env);
  }
};
