export default function handler(req, res) {
  if (req.method !== "GET") {
    res.setHeader("Allow", "GET");
    return res.status(405).end();
  }
  const url = process.env.SUPABASE_URL;
  const publishableKey = process.env.SUPABASE_PUBLISHABLE_KEY;
  if (!url || !publishableKey) {
    res.setHeader("Cache-Control", "no-store");
    return res.status(503).json({ error: "Supabase public configuration is missing for this deployment." });
  }
  res.setHeader("Content-Type", "application/javascript; charset=utf-8");
  res.setHeader("Cache-Control", "no-store");
  return res.status(200).send(
    "window.TON618_SUPABASE_CONFIG = Object.freeze(" +
    JSON.stringify({ url, publishableKey }) +
    ");"
  );
}
