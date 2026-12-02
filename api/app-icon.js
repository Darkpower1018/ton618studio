const SUPABASE_ICON_BASE = "https://qtceqmnbeobsndpwnisf.supabase.co/storage/v1/object/public/works/app-icons";

export default async function handler(req, res) {
  if (req.method !== "GET" && req.method !== "HEAD") {
    res.setHeader("Allow", "GET, HEAD");
    return res.status(405).end("Method not allowed");
  }

  const app = req.query?.app === "admin" ? "admin" : "front";
  const customIconUrl = `${SUPABASE_ICON_BASE}/${app}.png`;
  const fallbackPath = app === "admin" ? "/admin-app-icon.svg" : "/app-icon.svg";
  const protocol = req.headers["x-forwarded-proto"] || "https";
  const host = req.headers.host;
  const fallbackUrl = host ? `${protocol}://${host}${fallbackPath}` : fallbackPath;

  try {
    const check = await fetch(customIconUrl, { method: "HEAD", cache: "no-store" });
    const target = check.ok ? customIconUrl : fallbackUrl;
    res.setHeader("Cache-Control", "no-store, max-age=0, must-revalidate");
    res.setHeader("Location", target);
    return res.status(302).end();
  } catch (error) {
    res.setHeader("Cache-Control", "no-store, max-age=0, must-revalidate");
    res.setHeader("Location", fallbackUrl);
    return res.status(302).end();
  }
}
