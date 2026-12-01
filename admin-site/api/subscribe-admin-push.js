const SUPABASE_URL = process.env.SUPABASE_URL;
const SUPABASE_SERVICE_ROLE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY;
const SUPABASE_PUBLISHABLE_KEY = process.env.SUPABASE_PUBLISHABLE_KEY;
function sendJson(res, status, body) { res.status(status).json(body); }

export default async function handler(req, res) {
  if (req.method !== "POST") { res.setHeader("Allow", "POST"); return sendJson(res, 405, { error: "Method not allowed" }); }
  if (!SUPABASE_URL || !SUPABASE_SERVICE_ROLE_KEY || !SUPABASE_PUBLISHABLE_KEY) return sendJson(res, 500, { error: "推播伺服器尚未完成 Supabase 設定。" });
  try {
    const auth = req.headers.authorization || "";
    if (!auth.startsWith("Bearer ")) return sendJson(res, 401, { error: "請先登入管理員帳號。" });
    const userResponse = await fetch(SUPABASE_URL + "/auth/v1/user", { headers: { apikey: SUPABASE_PUBLISHABLE_KEY, Authorization: auth } });
    if (!userResponse.ok) return sendJson(res, 401, { error: "登入已失效，請重新登入。" });
    const user = await userResponse.json();
    const adminResponse = await fetch(SUPABASE_URL + "/rest/v1/rpc/is_admin", {
      method: "POST",
      headers: { apikey: SUPABASE_PUBLISHABLE_KEY, Authorization: auth, "Content-Type": "application/json" },
      body: "{}"
    });
    if (!adminResponse.ok || await adminResponse.json() !== true) return sendJson(res, 403, { error: "此帳號沒有管理員推播權限。" });
    const body = req.body || {}, endpoint = String(body.endpoint || ""), keys = body.keys || {};
    const p256dh = String(keys.p256dh || ""), keyAuth = String(keys.auth || "");
    if (!endpoint.startsWith("https://") || !p256dh || !keyAuth) return sendJson(res, 400, { error: "推播訂閱資料不完整。" });
    const response = await fetch(SUPABASE_URL + "/rest/v1/admin_push_subscriptions?on_conflict=endpoint", {
      method: "POST",
      headers: { apikey: SUPABASE_SERVICE_ROLE_KEY, Authorization: "Bearer " + SUPABASE_SERVICE_ROLE_KEY, "Content-Type": "application/json", Prefer: "resolution=merge-duplicates,return=minimal" },
      body: JSON.stringify({ user_id: user.id, endpoint, p256dh, auth: keyAuth, user_agent: String(req.headers["user-agent"] || "").slice(0, 500), active: true, updated_at: new Date().toISOString() })
    });
    if (!response.ok) { console.error("Saving admin push subscription failed:", response.status, await response.text()); return sendJson(res, 500, { error: "無法儲存推播設定，請稍後再試。" }); }
    return sendJson(res, 200, { ok: true });
  } catch (error) { console.error("Subscribe admin push error:", error); return sendJson(res, 500, { error: "推播設定失敗。" }); }
}
