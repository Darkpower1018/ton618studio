import webpush from "web-push";
const SUPABASE_URL = process.env.SUPABASE_URL;
const SERVICE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY;
export default async function handler(req, res) {
  if (req.method !== "POST") { res.setHeader("Allow", "POST"); return res.status(405).json({ error: "Method not allowed" }); }
  if (!process.env.ADMIN_PUSH_API_SECRET || req.headers["x-admin-push-secret"] !== process.env.ADMIN_PUSH_API_SECRET) return res.status(401).json({ error: "Unauthorized" });
  if (!SUPABASE_URL || !SERVICE_KEY || !process.env.VAPID_PUBLIC_KEY || !process.env.VAPID_PRIVATE_KEY || !process.env.VAPID_SUBJECT) return res.status(500).json({ error: "Push service is not configured" });
  try {
    webpush.setVapidDetails(process.env.VAPID_SUBJECT, process.env.VAPID_PUBLIC_KEY, process.env.VAPID_PRIVATE_KEY);
    const list = await fetch(SUPABASE_URL + "/rest/v1/admin_push_subscriptions?active=eq.true&select=id,endpoint,p256dh,auth", { headers: { apikey: SERVICE_KEY, Authorization: "Bearer " + SERVICE_KEY } });
    if (!list.ok) throw new Error("Could not load subscriptions: " + list.status);
    const subscriptions = await list.json();
    const payload = JSON.stringify({ title: String(req.body?.title || "TON618 Studio 管理通知").slice(0, 80), body: String(req.body?.body || "你有一筆新的管理通知。").slice(0, 180), url: "/?page=orders", tag: String(req.body?.tag || "ton618-admin-" + Date.now()).slice(0, 100) });
    const results = await Promise.allSettled(subscriptions.map(async item => {
      try { await webpush.sendNotification({ endpoint: item.endpoint, keys: { p256dh: item.p256dh, auth: item.auth } }, payload); return true; }
      catch (error) {
        if (error.statusCode === 404 || error.statusCode === 410) {
          await fetch(SUPABASE_URL + "/rest/v1/admin_push_subscriptions?id=eq." + item.id, { method: "PATCH", headers: { apikey: SERVICE_KEY, Authorization: "Bearer " + SERVICE_KEY, "Content-Type": "application/json" }, body: JSON.stringify({ active: false, updated_at: new Date().toISOString() }) });
          return false;
        }
        throw error;
      }
    }));
    const sent = results.filter(r => r.status === "fulfilled" && r.value).length;
    const failed = results.length - sent;
    if (failed) console.error("Admin push delivery failures:", results.filter(r => r.status === "rejected").map(r => String(r.reason)));
    return res.status(200).json({ ok: true, sent, failed });
  } catch (error) { console.error("Send admin push error:", error); return res.status(500).json({ error: "Unable to send admin push" }); }
}
