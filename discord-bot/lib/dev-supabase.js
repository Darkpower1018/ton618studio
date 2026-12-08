const DEVELOPMENT_SUPABASE_URL = "https://sdkcfhlmwdkmubseruih.supabase.co";

function isDevelopmentSupabaseUrl(url) {
  return typeof url === "string" && url.replace(/\/+$/, "") === DEVELOPMENT_SUPABASE_URL;
}

module.exports = { DEVELOPMENT_SUPABASE_URL, isDevelopmentSupabaseUrl };
