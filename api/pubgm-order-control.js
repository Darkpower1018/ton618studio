const SUPABASE_URL = process.env.SUPABASE_URL;
const SUPABASE_SERVICE_ROLE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY;

const KEYS = {
  rank: "pubgm_rank_accepting",
  peak: "pubgm_peak_accepting"
};

function json(res, status, body) {
  res.status(status).json(body);
}

function supabaseHeaders(extra = {}) {
  return {
    "Content-Type": "application/json",
    apikey: SUPABASE_SERVICE_ROLE_KEY,
    Authorization: "Bearer " + SUPABASE_SERVICE_ROLE_KEY,
    ...extra
  };
}

async function readSettings() {
  const url = new URL("/rest/v1/studio_settings", SUPABASE_URL);
  url.searchParams.set("key", "in.(" + Object.values(KEYS).join(",") + ")");
  url.searchParams.set("select", "key,value,updated_at");
  const response = await fetch(url, { headers: supabaseHeaders() });
  if (!response.ok) throw new Error("無法讀取 PUBGM 接單設定：" + response.status);
  const rows = await response.json();
  const values = Object.fromEntries(rows.map(row => [row.key, row.value === true]));
  return {
    rankAccepting: values[KEYS.rank] === true,
    peakAccepting: values[KEYS.peak] === true,
    configured: Object.keys(values).length === 2,
    updatedAt: rows.reduce((latest, row) => !latest || row.updated_at > latest ? row.updated_at : latest, null)
  };
}

async function requireAdmin(req) {
  const authorization = req.headers.authorization || "";
  if (!authorization.startsWith("Bearer ")) throw new Error("請先登入管理員帳號。");
  const userResponse = await fetch(SUPABASE_URL + "/auth/v1/user", {
    headers: { apikey: SUPABASE_SERVICE_ROLE_KEY, Authorization: authorization }
  });
  if (!userResponse.ok) throw new Error("登入已失效，請重新登入。");
  const user = await userResponse.json();
  const profileUrl = new URL("/rest/v1/profiles", SUPABASE_URL);
  profileUrl.searchParams.set("id", "eq." + user.id);
  profileUrl.searchParams.set("select", "role");
  profileUrl.searchParams.set("limit", "1");
  const profileResponse = await fetch(profileUrl, { headers: supabaseHeaders() });
  if (!profileResponse.ok) throw new Error("無法驗證管理員權限。");
  const profiles = await profileResponse.json();
  if (profiles[0]?.role !== "admin") throw new Error("只有管理員可以修改接單設定。");
  return user;
}

export default async function handler(req, res) {
  if (!SUPABASE_URL || !SUPABASE_SERVICE_ROLE_KEY) {
    return json(res, 500, { error: "Server 尚未設定 Supabase credentials。" });
  }

  res.setHeader("Cache-Control", "no-store, max-age=0");
  try {
    if (req.method === "GET") {
      const settings = await readSettings();
      return json(res, 200, settings);
    }

    if (req.method !== "POST") {
      res.setHeader("Allow", "GET, POST");
      return json(res, 405, { error: "Method not allowed" });
    }

    const user = await requireAdmin(req);
    const body = req.body || {};
    const key = KEYS[body.service];
    if (!key || typeof body.accepting !== "boolean") {
      return json(res, 400, { error: "接單服務或狀態無效。" });
    }

    const response = await fetch(SUPABASE_URL + "/rest/v1/studio_settings?on_conflict=key", {
      method: "POST",
      headers: supabaseHeaders({ Prefer: "resolution=merge-duplicates,return=minimal" }),
      body: JSON.stringify([{
        key,
        value: body.accepting,
        updated_at: new Date().toISOString(),
        updated_by: user.id
      }])
    });
    if (!response.ok) {
      console.error("PUBGM order control update failed:", response.status, await response.text());
      return json(res, 500, { error: "儲存接單設定失敗，請確認已執行資料庫 migration。" });
    }

    return json(res, 200, { ok: true, service: body.service, accepting: body.accepting });
  } catch (error) {
    console.error("PUBGM order control error:", error);
    return json(res, 403, { error: error.message || "無法更新接單設定。" });
  }
}
