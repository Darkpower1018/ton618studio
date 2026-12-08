export const DEVELOPMENT_SUPABASE_URL = "https://sdkcfhlmwdkmubseruih.supabase.co";

export function isDevelopmentSupabaseUrl(url) {
  return typeof url === "string" && url.replace(/\/+$/, "") === DEVELOPMENT_SUPABASE_URL;
}
