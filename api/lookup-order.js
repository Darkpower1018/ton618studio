const SUPABASE_URL = process.env.SUPABASE_URL;
const SUPABASE_SERVICE_ROLE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY;
const SUPABASE_PUBLISHABLE_KEY = process.env.SUPABASE_PUBLISHABLE_KEY;
function json(res,status,body){res.status(status).json(body);}
export default async function handler(req,res){
 if(req.method==="GET"){
  if(!SUPABASE_URL||!SUPABASE_PUBLISHABLE_KEY){res.setHeader("Cache-Control","no-store");return json(res,503,{error:"Supabase public configuration is missing."});}
  res.setHeader("Content-Type","application/javascript; charset=utf-8");
  res.setHeader("Cache-Control","no-store");
  return res.status(200).send("window.TON618_SUPABASE_CONFIG = Object.freeze("+JSON.stringify({url:SUPABASE_URL,publishableKey:SUPABASE_PUBLISHABLE_KEY})+");");
 }
 if(req.method!=="POST"){res.setHeader("Allow","GET, POST");return json(res,405,{error:"Method not allowed"});}
 if(!SUPABASE_URL||!SUPABASE_SERVICE_ROLE_KEY)return json(res,500,{error:"Server 尚未設定 Supabase server credentials。"});
 try{
  const body=req.body||{}; const orderNumber=String(body.orderNumber||"").trim(); const identifier=String(body.identifier||"").trim();
  const action=String(body.action||"lookup");
  if(!orderNumber||!identifier)return json(res,400,{error:"請輸入訂單編號與 Email / 暱稱。"});
  const headers={"Content-Type":"application/json","apikey":SUPABASE_SERVICE_ROLE_KEY,"Authorization":"Bearer "+SUPABASE_SERVICE_ROLE_KEY};
  const orderResponse=await fetch(SUPABASE_URL+"/rest/v1/orders?order_number=eq."+encodeURIComponent(orderNumber)+"&select=*&limit=1",{headers});
  if(!orderResponse.ok)throw new Error("無法取得訂單資料。");
  const order=(await orderResponse.json())?.[0];
  if(!order)return json(res,404,{error:"找不到訂單，請確認訂單編號。"});
  const value=identifier.toLowerCase(); let matched=String(order.contact||"").toLowerCase()===value;
  if(order.user_id){
   const profileResponse=await fetch(SUPABASE_URL+"/rest/v1/profiles?id=eq."+encodeURIComponent(order.user_id)+"&select=id,email,display_name&limit=1",{headers});
   if(profileResponse.ok){const profile=(await profileResponse.json())?.[0]; matched=matched||String(profile?.email||"").toLowerCase()===value||String(profile?.display_name||"").toLowerCase()===value;}
  }
  if(!matched)return json(res,404,{error:"找不到符合的訂單，請確認 Email / 暱稱。"});
  if(action==="customer_switch_booster"){
   if(order.order_type!=="pubgm_boost"||order.status!=="pending"||order.payment_status!=="unpaid"||!order.booster_release_requested||order.accepted_quote_id||!order.assigned_booster_discord_id){
    return json(res,409,{error:"這張訂單目前不需要更換打手，或已無法更換。"});
   }
   const patch=await fetch(SUPABASE_URL+"/rest/v1/orders?id=eq."+encodeURIComponent(order.id)+"&order_type=eq.pubgm_boost&status=eq.pending&payment_status=eq.unpaid&booster_release_requested=eq.true&accepted_quote_id=is.null&assigned_booster_discord_id=not.is.null",{
    method:"PATCH",headers:{...headers,"Prefer":"return=representation"},body:JSON.stringify({assigned_booster_discord_id:null,booster_release_requested:false,accepted_quote_id:null,studio_fee_amount:0,booster_payout_amount:0})
   });
   if(!patch.ok)throw new Error("無法更新訂單狀態。");
   const updated=(await patch.json())?.[0];
   if(!updated)return json(res,409,{error:"訂單狀態已變更，請重新查詢後再試。"});
   await fetch(SUPABASE_URL+"/rest/v1/pubgm_quotes?order_id=eq."+encodeURIComponent(order.id)+"&status=eq.pending",{
    method:"PATCH",headers:{...headers,"Prefer":"return=minimal"},body:JSON.stringify({status:"withdrawn",updated_at:new Date().toISOString()})
   });
   return json(res,200,{ok:true,order:updated,message:"已確認更換打手，訂單將重新進入搶單頻道。"});
  }
  if(action!=="lookup")return json(res,400,{error:"不支援的操作。"});
  return json(res,200,{ok:true,order});
 }catch(error){console.error(error);return json(res,500,{error:"查詢失敗，請稍後再試。"});}
}