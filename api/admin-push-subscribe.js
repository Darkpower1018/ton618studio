const SUPABASE_URL = process.env.SUPABASE_URL;
const SERVICE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY;
const PUBLISHABLE_KEY = process.env.SUPABASE_PUBLISHABLE_KEY || "sb_publishable_RzkPac46JOSRgGi2k34Jug_ddHxE-Nh";
const ALLOWED_ORIGINS = new Set(["https://ton618studio-admin.vercel.app", "https://ton618studio-admin-ton-620.vercel.app"]);
function cors(req,res) {
  const origin=req.headers.origin;
  if(ALLOWED_ORIGINS.has(origin)) res.setHeader("Access-Control-Allow-Origin",origin);
  res.setHeader("Vary","Origin");
  res.setHeader("Access-Control-Allow-Headers","Authorization, Content-Type");
  res.setHeader("Access-Control-Allow-Methods","POST, OPTIONS");
}
export default async function handler(req,res) {
  cors(req,res);
  if(req.method==="OPTIONS") return res.status(204).end();
  if(req.method!=="POST") {res.setHeader("Allow","POST, OPTIONS");return res.status(405).json({error:"Method not allowed"});}
  if(!SUPABASE_URL||!SERVICE_KEY) return res.status(500).json({error:"推播伺服器尚未完成設定。"});
  try {
    const authorization=req.headers.authorization||"";
    if(!authorization.startsWith("Bearer ")) return res.status(401).json({error:"請先登入管理員帳號。"});
    const userResponse=await fetch(SUPABASE_URL+"/auth/v1/user",{headers:{apikey:PUBLISHABLE_KEY,Authorization:authorization}});
    if(!userResponse.ok) return res.status(401).json({error:"登入已失效，請重新登入。"});
    const user=await userResponse.json();
    const adminResponse=await fetch(SUPABASE_URL+"/rest/v1/rpc/is_admin",{method:"POST",headers:{apikey:PUBLISHABLE_KEY,Authorization:authorization,"Content-Type":"application/json"},body:"{}"});
    if(!adminResponse.ok||await adminResponse.json()!==true) return res.status(403).json({error:"此帳號沒有管理員推播權限。"});
    const body=req.body||{},endpoint=String(body.endpoint||""),keys=body.keys||{};
    if(!endpoint.startsWith("https://")||!keys.p256dh||!keys.auth) return res.status(400).json({error:"推播訂閱資料不完整。"});
    const saved=await fetch(SUPABASE_URL+"/rest/v1/admin_push_subscriptions?on_conflict=endpoint",{method:"POST",headers:{apikey:SERVICE_KEY,Authorization:"Bearer "+SERVICE_KEY,"Content-Type":"application/json",Prefer:"resolution=merge-duplicates,return=minimal"},body:JSON.stringify({user_id:user.id,endpoint,p256dh:keys.p256dh,auth:keys.auth,user_agent:String(req.headers["user-agent"]||"").slice(0,500),active:true,updated_at:new Date().toISOString()})});
    if(!saved.ok){console.error("Save push subscription:",saved.status,await saved.text());return res.status(500).json({error:"無法儲存推播設定，請稍後再試。"});}
    return res.status(200).json({ok:true});
  } catch(error){console.error("Admin push subscribe:",error);return res.status(500).json({error:"推播設定失敗。"});}
}
