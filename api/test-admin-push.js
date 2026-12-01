const SUPABASE_URL = process.env.SUPABASE_URL;
const SERVICE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY;
const PUBLISHABLE_KEY = process.env.SUPABASE_PUBLISHABLE_KEY || "sb_publishable_RzkPac46JOSRgGi2k34Jug_ddHxE-Nh";
const SEND_URL = process.env.ADMIN_PUSH_URL || "https://ton618studio.vercel.app/api/send-admin-push";
function setCors(req,res) {
  const origin=req.headers.origin;
  if(origin==="https://ton618studio-admin.vercel.app"||origin==="https://ton618studio-admin-ton-620.vercel.app") res.setHeader("Access-Control-Allow-Origin",origin);
  res.setHeader("Vary","Origin");
  res.setHeader("Access-Control-Allow-Headers","Authorization, Content-Type");
  res.setHeader("Access-Control-Allow-Methods","POST, OPTIONS");
}
export default async function handler(req,res) {
  setCors(req,res);
  if(req.method==="OPTIONS") return res.status(204).end();
  if(req.method!=="POST") {res.setHeader("Allow","POST, OPTIONS");return res.status(405).json({error:"Method not allowed"});}
  if(!SUPABASE_URL||!SERVICE_KEY||!process.env.ADMIN_PUSH_API_SECRET) return res.status(500).json({error:"推播伺服器尚未完成設定。"});
  try {
    const authorization=req.headers.authorization||"";
    if(!authorization.startsWith("Bearer ")) return res.status(401).json({error:"請先登入管理員帳號。"});
    const userResponse=await fetch(SUPABASE_URL+"/auth/v1/user",{headers:{apikey:PUBLISHABLE_KEY,Authorization:authorization}});
    if(!userResponse.ok) return res.status(401).json({error:"登入已失效，請重新登入。"});
    const adminResponse=await fetch(SUPABASE_URL+"/rest/v1/rpc/is_admin",{method:"POST",headers:{apikey:PUBLISHABLE_KEY,Authorization:authorization,"Content-Type":"application/json"},body:"{}"});
    if(!adminResponse.ok||await adminResponse.json()!==true) return res.status(403).json({error:"此帳號沒有管理員推播權限。"});
    const response=await fetch(SEND_URL,{method:"POST",headers:{"Content-Type":"application/json","x-admin-push-secret":process.env.ADMIN_PUSH_API_SECRET},body:JSON.stringify({title:"TON618 Studio 測試通知",body:"成功！你的管理員手機推播功能已正常運作。",tag:"ton618-admin-test-"+Date.now()})});
    const result=await response.json().catch(()=>({}));
    if(!response.ok) return res.status(502).json({error:result.error||"推播服務暫時無法發送通知。"});
    return res.status(200).json({ok:true,sent:Number(result.sent||0),failed:Number(result.failed||0)});
  } catch(error) {console.error("Admin push test failed:",error);return res.status(500).json({error:"測試通知發送失敗。"});}
}
