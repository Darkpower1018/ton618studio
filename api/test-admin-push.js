const SUPABASE_URL = process.env.SUPABASE_URL;
const SERVICE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY;
const PUBLISHABLE_KEY = process.env.SUPABASE_PUBLISHABLE_KEY || "sb_publishable_RzkPac46JOSRgGi2k34Jug_ddHxE-Nh";
const SEND_URL = process.env.ADMIN_PUSH_URL || "https://ton618studio.vercel.app/api/send-admin-push";
export default async function handler(req,res) {
  const allowedOrigin="https://ton618studio-admin-ton-620.vercel.app";
  const origin=req.headers.origin||"";
  res.setHeader("Vary","Origin");
  if(origin===allowedOrigin){
    res.setHeader("Access-Control-Allow-Origin",allowedOrigin);
    res.setHeader("Access-Control-Allow-Methods","POST, OPTIONS");
    res.setHeader("Access-Control-Allow-Headers","Authorization, Content-Type");
    res.setHeader("Access-Control-Max-Age","86400");
  }
  if(req.method==="OPTIONS") return res.status(origin===allowedOrigin?204:403).end();
  if(req.method!=="POST") {res.setHeader("Allow","POST, OPTIONS");return res.status(405).json({error:"Method not allowed"});}
  if(!SUPABASE_URL||!SERVICE_KEY||!process.env.ADMIN_PUSH_API_SECRET) return res.status(500).json({error:"推播伺服器尚未完成設定。"});
  try {
    const authorization=req.headers.authorization||"";
    if(!authorization.startsWith("Bearer ")) return res.status(401).json({error:"請先登入管理員帳號。"});
    console.log("Admin push test: validating session");
    const userResponse=await fetch(SUPABASE_URL+"/auth/v1/user",{headers:{apikey:PUBLISHABLE_KEY,Authorization:authorization},signal:AbortSignal.timeout(8000)});
    if(!userResponse.ok) return res.status(401).json({error:"登入已失效，請重新登入。"});
    console.log("Admin push test: checking admin permission");
    const adminResponse=await fetch(SUPABASE_URL+"/rest/v1/rpc/is_admin",{method:"POST",headers:{apikey:PUBLISHABLE_KEY,Authorization:authorization,"Content-Type":"application/json"},body:"{}",signal:AbortSignal.timeout(8000)});
    if(!adminResponse.ok||await adminResponse.json()!==true) return res.status(403).json({error:"此帳號沒有管理員推播權限。"});
    const tests=[
      {title:"🆕 TON618 Studio 新訂單（模擬）",body:"這是一則測試通知，模擬客戶提交新委託；沒有建立真實訂單。",tag:"ton618-test-new-order-"+Date.now()},
      {title:"💰 TON618 Studio 付款成功（模擬）",body:"這是一則測試通知，模擬 PayPal 付款成功；沒有進行任何收費。",tag:"ton618-test-payment-"+Date.now()}
    ];
    const results=[];
    for(const payload of tests){
      console.log("Admin push test: sending",payload.title);
      const response=await fetch(SEND_URL,{method:"POST",headers:{"Content-Type":"application/json","x-admin-push-secret":process.env.ADMIN_PUSH_API_SECRET},body:JSON.stringify(payload),signal:AbortSignal.timeout(18000)});
      const result=await response.json().catch(()=>({}));
      if(!response.ok) return res.status(502).json({error:result.error||"推播服務暫時無法發送通知。",completed:results});
      results.push({sent:Number(result.sent||0),failed:Number(result.failed||0)});
    }
    return res.status(200).json({ok:true,results});
  } catch(error) {console.error("Admin push workflow test failed:",error);const timedOut=error?.name==="TimeoutError"||error?.name==="AbortError";return res.status(timedOut?504:500).json({error:timedOut?"推播伺服器回應逾時，請稍後再試。":"測試通知發送失敗。"});}
}
