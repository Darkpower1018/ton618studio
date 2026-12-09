const {
  Client,
  GatewayIntentBits,
  EmbedBuilder,
  REST,
  Routes,
  SlashCommandBuilder,
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ModalBuilder,
  TextInputBuilder,
  TextInputStyle
}=require("discord.js");
const {createClient}=require("@supabase/supabase-js");

const required=["DISCORD_TOKEN","DISCORD_CLIENT_ID","DISCORD_GUILD_ID","SUPABASE_URL","SUPABASE_SERVICE_ROLE_KEY","ORDERS_CHANNEL_ID"];
for(const key of required){if(!process.env[key]){console.error("Missing environment variable:",key);process.exit(1)}}

const CHANNELS={
  rank:process.env.RANKED_CHANNEL_ID||"1579648350251262104",
  peak:process.env.PEAK_CHANNEL_ID||"1579657423457878097"
};
const ROLE_NAMES={general:"一般打手",senior:"高級打手"};
const {isDevelopmentSupabaseUrl}=require("./lib/dev-supabase");
if(!isDevelopmentSupabaseUrl(process.env.SUPABASE_URL)){console.error("Safety stop: Discord bot must connect to the TON618 development Supabase project, not production.");process.exit(1)}
const supabase=createClient(process.env.SUPABASE_URL,process.env.SUPABASE_SERVICE_ROLE_KEY,{auth:{persistSession:false}});
const client=new Client({intents:[GatewayIntentBits.Guilds]});

const STATUS={
  pending:{label:"待處理",emoji:"🟡"},
  in_progress:{label:"製作中",emoji:"🔵"},
  completed:{label:"已完成",emoji:"🟢"},
  cancelled:{label:"已取消",emoji:"🔴"}
};

function statusText(value){const s=STATUS[value]||{label:value||"未知",emoji:"⚪"};return `${s.emoji} ${s.label}`;}
function money(value){const n=Number(value);return Number.isFinite(n)?`HKD $${n}`:"未設定";}
function orderLine(o){return [`**#${o.order_number||o.id}**`,statusText(o.status||"pending"),o.service||"未指定服務",o.package||"未指定套餐",money(o.price)].join(" · ");}
function isPeakOrder(order){return /巔峰賽|PUBGM\s*PEAK|ULTIMATE\s*ROYALE/i.test(`${order.service||""} ${order.package||""}`);}
function channelFor(order){return CHANNELS[isPeakOrder(order)?"peak":"rank"];}
function truncate(value,max=900){const s=String(value||"—");return s.length>max?s.slice(0,max-1)+"…":s;}

async function fetchOrders(){
  const {data,error}=await supabase.from("orders").select("id,order_number,customer_name,service,package,price,status,payment_status,created_at").order("created_at",{ascending:false});
  if(error) throw error;
  return data||[];
}
function buildEmbed(orders){
  const lines=orders.length?orders.map(orderLine):["目前沒有訂單。"];
  return new EmbedBuilder().setTitle("TON618｜訂單列表").setDescription(lines.join("\n\n").slice(0,4000)).setTimestamp().setFooter({text:`共 ${orders.length} 張訂單 · 狀態同步 Supabase`});
}
async function refreshOrdersMessage(){
  const channel=await client.channels.fetch(process.env.ORDERS_CHANNEL_ID);
  if(!channel||!channel.isTextBased()) throw new Error("ORDERS_CHANNEL_ID 不是可發送訊息的文字頻道");
  const orders=await fetchOrders();
  const messages=await channel.messages.fetch({limit:50});
  const existing=messages.find(m=>m.author.id===client.user.id&&m.embeds.some(e=>e.title==="TON618｜訂單列表"));
  const payload={embeds:[buildEmbed(orders)]};
  if(existing) await existing.edit(payload); else await channel.send(payload);
  return orders.length;
}

function closedPubgmTitle(order){
  if(order.payment_status==="paid") return "💰 PUBGM 訂單｜已付款";
  if(order.status==="completed") return "✅ PUBGM 訂單｜已完成";
  if(order.status==="cancelled") return "⚪ PUBGM 訂單｜已關閉";
  return "";
}
function pubgmEmbed(order){
  const assigned=Boolean(order.assigned_booster_discord_id);
  const closedTitle=closedPubgmTitle(order);
  const state=closedTitle?(order.payment_status==="paid"?"已付款，等待服務安排":order.status==="completed"?"已完成":"已取消"):order.accepted_quote_id?"報價已接受：HKD $"+Number(order.price||0).toFixed(2)+"，等待客戶付款":order.booster_release_requested?"打手已提出釋出，等待客戶確認":assigned?"打手已接單，等待報價":"等待打手接單";
  const title=closedTitle||(order.accepted_quote_id?"💳 PUBGM 訂單｜等待客戶付款":order.booster_release_requested?"🟠 等待客戶確認換打手":assigned?"🟦 PUBGM 訂單｜打手已接單":"🆕 PUBGM 代打新訂單");
  const fields=[
    {name:"訂單編號",value:String(order.order_number||order.id),inline:true},
    {name:"服務",value:truncate(order.service||"PUBGM",100),inline:true},
    {name:"需求摘要",value:truncate(order.package||"請客戶提供目標段位／積分",200),inline:true},
    {name:"處理狀態",value:truncate(state,200)}
  ];
  if(assigned) fields.push({name:"接單打手",value:"<@"+order.assigned_booster_discord_id+">",inline:true});
  return new EmbedBuilder().setColor(closedTitle?0x555555:assigned?0x4267a8:0x8d6be8).setTitle(title).addFields(fields).setTimestamp(new Date(order.created_at||Date.now())).setFooter({text:"TON618 Studio｜PUBG Mobile"});
}
function pubgmButtons(order){
  if(order.status!=="pending"||order.payment_status!=="unpaid"||order.accepted_quote_id||order.booster_release_requested) return [];
  if(order.assigned_booster_discord_id){
    return [new ActionRowBuilder().addComponents(
      new ButtonBuilder().setCustomId("pubgm:quote:"+order.id).setLabel("提交報價").setStyle(ButtonStyle.Primary),
      new ButtonBuilder().setCustomId("pubgm:release:"+order.id).setLabel("重新釋出訂單").setStyle(ButtonStyle.Secondary)
    )];
  }
  return [new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId("pubgm:claim:"+order.id).setLabel("搶單").setStyle(ButtonStyle.Success)
  )];
}
async function syncPubgmOrders(){
  const {data:orders,error}=await supabase.from("orders")
    .select("id,order_number,service,package,price,status,payment_status,created_at,assigned_booster_discord_id,booster_release_requested,accepted_quote_id,discord_channel_id,discord_claim_message_id")
    .eq("order_type","pubgm_boost").order("created_at",{ascending:true}).limit(1000);
  if(error) throw error;
  let openCount=0;
  for(const order of orders||[]){
    let message=null;
    if(order.discord_claim_message_id&&order.discord_channel_id){
      try{
        const oldChannel=await client.channels.fetch(order.discord_channel_id);
        if(oldChannel&&oldChannel.isTextBased()) message=await oldChannel.messages.fetch(order.discord_claim_message_id);
      }catch{}
    }
    const active=order.status==="pending"&&order.payment_status==="unpaid";
    if(!active){
      const expectedTitle=closedPubgmTitle(order)||"⚪ PUBGM 訂單｜已關閉";
      if(message&&(message.components.length||!message.embeds[0]||message.embeds[0].title!==expectedTitle)){
        await message.edit({embeds:[pubgmEmbed(order)],components:[],allowedMentions:{parse:[]}});
      }
      continue;
    }
    openCount++;
    const channelId=channelFor(order);
    const channel=await client.channels.fetch(channelId);
    if(!channel||!channel.isTextBased()) throw new Error("PUBGM 接單頻道不可用");
    const payload={embeds:[pubgmEmbed(order)],components:pubgmButtons(order),allowedMentions:{parse:[]}};
    if(message&&order.discord_channel_id===channelId){await message.edit(payload);}
    else{
      if(message) await message.edit({embeds:[pubgmEmbed({...order,status:"cancelled"})],components:[],allowedMentions:{parse:[]}});
      message=await channel.send(payload);
      const {error:updateError}=await supabase.from("orders").update({discord_channel_id:channelId,discord_claim_message_id:message.id}).eq("id",order.id);
      if(updateError) console.error("Could not save Discord message reference:",updateError.message);
    }
  }
  return openCount;
}
async function syncPaidPubgmNotifications(){
  const {data:orders,error}=await supabase.from("orders")
    .select("id,order_number,service,package,price,customer_name,customer_discord_id,assigned_booster_discord_id,studio_fee_amount,booster_payout_amount,paid_at,discord_payment_notified_at")
    .eq("order_type","pubgm_boost").eq("payment_status","paid")
    .is("discord_payment_notified_at",null).order("paid_at",{ascending:true}).limit(50);
  if(error) throw error;
  if(!orders?.length) return 0;
  const channel=await client.channels.fetch(process.env.ORDERS_CHANNEL_ID);
  if(!channel||!channel.isTextBased()) throw new Error("ORDERS_CHANNEL_ID 不是可發送訊息的文字頻道");
  let sent=0;
  for(const order of orders){
    const amount=Number(order.price||0);
    const fee=Number(order.studio_fee_amount ?? Math.round(amount*5)/100);
    const payout=Number(order.booster_payout_amount ?? (amount-fee));
    const embed=new EmbedBuilder()
      .setColor(0x35b779)
      .setTitle("💰 PUBGM 付款成功通知")
      .setDescription("訂單 **"+(order.order_number||order.id)+"** 已完成 PayPal 付款。")
      .addFields(
        {name:"服務",value:truncate(order.service||"PUBGM",200),inline:true},
        {name:"需求",value:truncate(order.package||"—",200),inline:true},
        {name:"付款金額",value:money(amount),inline:true},
        {name:"客戶",value:truncate(order.customer_name||"未提供",100),inline:true},
        {name:"接單打手",value:order.assigned_booster_discord_id?"<@"+order.assigned_booster_discord_id+">":"未指派",inline:true},
        {name:"工作室抽成（5%）",value:money(fee),inline:true},
        {name:"打手應得（95%）",value:money(payout),inline:true}
      )
      .setTimestamp(order.paid_at?new Date(order.paid_at):new Date())
      .setFooter({text:"TON618 Studio｜付款紀錄同步"});
    await channel.send({embeds:[embed],allowedMentions:{parse:[]}});
    const {error:updateError}=await supabase.from("orders")
      .update({discord_payment_notified_at:new Date().toISOString()})
      .eq("id",order.id).is("discord_payment_notified_at",null);
    if(updateError) throw updateError;
    sent++;
  }
  return sent;
}

async function memberHasRole(member,roleName){
  return member.roles.cache.some(role=>role.name===roleName);
}
function isValidUuid(value){return /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(String(value||""));}
function buildQuoteModal(orderId){
  const amount=new TextInputBuilder().setCustomId("amount").setLabel("報價金額（HKD）").setStyle(TextInputStyle.Short).setRequired(true).setMaxLength(10).setPlaceholder("例如 280");
  const note=new TextInputBuilder().setCustomId("note").setLabel("報價說明（可留空）").setStyle(TextInputStyle.Paragraph).setRequired(false).setMaxLength(700).setPlaceholder("交付時間、服務範圍或其他備註");
  return new ModalBuilder().setCustomId("pubgm:quote-submit:"+orderId).setTitle("提交 PUBGM 報價").addComponents(new ActionRowBuilder().addComponents(amount),new ActionRowBuilder().addComponents(note));
}
async function handleQuoteButton(interaction,orderId){
  if(!isValidUuid(orderId)) return interaction.reply({content:"訂單編號無效。",ephemeral:true});
  await interaction.showModal(buildQuoteModal(orderId));
}
async function handleQuoteSubmit(interaction,orderId){
  await interaction.deferReply({ephemeral:true});
  if(!isValidUuid(orderId)) return interaction.editReply("訂單編號無效。");
  const amountText=interaction.fields.getTextInputValue("amount").trim();
  const amount=Number(amountText);
  const note=String(interaction.fields.getTextInputValue("note")||"").trim();
  if(!/^\d+(?:\.\d{1,2})?$/.test(amountText)||!Number.isFinite(amount)||amount<=0||amount>1000000) return interaction.editReply("請輸入有效的 HKD 報價（最多兩位小數）。");
  const {data:order,error:orderError}=await supabase.from("orders").select("id,order_number,service,package,order_type,status,payment_status,assigned_booster_discord_id,customer_discord_id,accepted_quote_id,booster_release_requested").eq("id",orderId).maybeSingle();
  if(orderError) throw orderError;
  if(!order||order.order_type!=="pubgm_boost") return interaction.editReply("找不到這張 PUBGM 訂單。");
  if(order.assigned_booster_discord_id!==interaction.user.id) return interaction.editReply("只有目前接單的打手可以提交報價。");
  if(order.status!=="pending"||order.payment_status!=="unpaid"||order.accepted_quote_id||order.booster_release_requested) return interaction.editReply("這張訂單目前不能提交報價。");
  const member=await interaction.guild.members.fetch(interaction.user.id);
  const peak=isPeakOrder(order);
  const senior=await memberHasRole(member,ROLE_NAMES.senior);
  const general=await memberHasRole(member,ROLE_NAMES.general);
  if(peak?!senior:!(senior||general)) return interaction.editReply("你的打手身分組已變更，暫時不能報價。");
  if(!/^\d{17,20}$/.test(String(order.customer_discord_id||""))) return interaction.editReply("訂單沒有有效的客戶 Discord 帳號，請聯絡管理員。");
  const {data:quote,error:quoteError}=await supabase.from("pubgm_quotes")
    .upsert({order_id:order.id,booster_discord_id:interaction.user.id,amount,currency:"HKD",note,status:"pending",updated_at:new Date().toISOString()},{onConflict:"order_id,booster_discord_id"})
    .select("id,amount,note").single();
  if(quoteError) throw quoteError;
  const quoteEmbed=new EmbedBuilder().setColor(0x8d6be8).setTitle("TON618 Studio｜PUBGM 代打報價")
    .setDescription("訂單 #"+(order.order_number||order.id)+" 的打手已提交報價。")
    .addFields({name:"報價",value:money(quote.amount),inline:true},{name:"打手",value:"<@"+interaction.user.id+">",inline:true},{name:"說明",value:truncate(quote.note||"—",900)})
    .setFooter({text:"接受後此金額會出現在訂單付款頁；工作室抽成按 5% 記錄。"});
  try{
    const customer=await client.users.fetch(order.customer_discord_id);
    await customer.send({embeds:[quoteEmbed],components:[new ActionRowBuilder().addComponents(
      new ButtonBuilder().setCustomId("pubgm:quote-accept:"+quote.id).setLabel("接受報價").setStyle(ButtonStyle.Success),
      new ButtonBuilder().setCustomId("pubgm:quote-reject:"+quote.id).setLabel("婉拒報價").setStyle(ButtonStyle.Secondary)
    )],allowedMentions:{parse:[]}});
  }catch{
    await interaction.editReply("報價已保存，但無法私訊客戶。請客戶允許伺服器成員私訊後，再按「提交報價」重送。");
    await syncPubgmOrders();
    return;
  }
  await interaction.editReply("報價已透過 Discord 私訊送給客戶；客戶接受後可到網站訂單查詢頁付款。");
  await syncPubgmOrders();
}
async function handleQuoteResponse(interaction,quoteId,accept){
  if(!isValidUuid(quoteId)) return interaction.reply({content:"報價編號無效。",ephemeral:true});
  await interaction.deferUpdate();
  const {data:quote,error:quoteReadError}=await supabase.from("pubgm_quotes").select("id,order_id,booster_discord_id,status").eq("id",quoteId).maybeSingle();
  if(quoteReadError) throw quoteReadError;
  if(!quote||quote.status!=="pending") return interaction.followUp({content:"這個報價已失效或已回覆。",ephemeral:true});
  const {data:order,error:orderReadError}=await supabase.from("orders").select("id,order_number,customer_discord_id").eq("id",quote.order_id).maybeSingle();
  if(orderReadError) throw orderReadError;
  if(!order||order.customer_discord_id!==interaction.user.id) return interaction.followUp({content:"只有這張訂單的客戶可以回覆報價。",ephemeral:true});
  if(accept){
    const {data,error}=await supabase.rpc("accept_pubgm_quote",{p_quote_id:quote.id,p_customer_discord_id:interaction.user.id});
    if(error) throw error;
    const accepted=Array.isArray(data)?data[0]:data;
    if(!accepted) throw new Error("報價接受失敗，請重新查詢訂單。");
    await interaction.message.edit({embeds:[new EmbedBuilder().setColor(0x58c77b).setTitle("✅ 已接受 PUBGM 報價").setDescription("訂單 #"+(accepted.order_number||order.order_number)+" 的報價為 "+money(accepted.quote_amount)+"。請回到 TON618 Studio 網站的訂單查詢頁，輸入訂單編號與下單聯絡資料完成付款。")],components:[]});
    const booster=await client.users.fetch(quote.booster_discord_id).catch(()=>null);
    if(booster) await booster.send("✅ 客戶已接受訂單 #"+(accepted.order_number||order.order_number)+" 的報價 "+money(accepted.quote_amount)+"；請等待網站付款確認後開始服務。").catch(()=>{});
  }else{
    const {data,error}=await supabase.rpc("reject_pubgm_quote",{p_quote_id:quote.id,p_customer_discord_id:interaction.user.id});
    if(error) throw error;
    const rejected=Array.isArray(data)?data[0]:data;
    if(!rejected) throw new Error("報價回覆失敗，請重新查詢訂單。");
    await interaction.message.edit({embeds:[new EmbedBuilder().setColor(0x888888).setTitle("已婉拒 PUBGM 報價").setDescription("訂單 #"+(rejected.order_number||order.order_number)+" 的打手可重新提交報價。")],components:[]});
    const booster=await client.users.fetch(quote.booster_discord_id).catch(()=>null);
    if(booster) await booster.send("客戶已婉拒訂單 #"+(rejected.order_number||order.order_number)+" 的報價；你仍可調整價格後重新提交。").catch(()=>{});
  }
  await syncPubgmOrders();
}
async function handleClaim(interaction,orderId){
  const member=await interaction.guild.members.fetch(interaction.user.id);
  const {data:order,error:readError}=await supabase.from("orders").select("id,service,package,order_type,status,payment_status,assigned_booster_discord_id,accepted_quote_id").eq("id",orderId).maybeSingle();
  if(readError||!order||order.order_type!=="pubgm_boost") return interaction.reply({content:"找不到這張代打訂單。",ephemeral:true});
  const peak=isPeakOrder(order);
  const senior=await memberHasRole(member,ROLE_NAMES.senior);
  const general=await memberHasRole(member,ROLE_NAMES.general);
  if(peak?!senior:!(senior||general)) return interaction.reply({content:peak?"巔峰賽訂單只開放「高級打手」接單。":"你需要「一般打手」或「高級打手」身分組才能接單。",ephemeral:true});
  if(order.status!=="pending"||order.payment_status!=="unpaid"||order.accepted_quote_id) return interaction.reply({content:"這張訂單已不在可接單狀態。",ephemeral:true});
  const {data:claimed,error}=await supabase.from("orders")
    .update({assigned_booster_discord_id:interaction.user.id})
    .eq("id",orderId).eq("order_type","pubgm_boost").eq("status","pending").eq("payment_status","unpaid").is("accepted_quote_id",null).is("assigned_booster_discord_id",null)
    .select("id").maybeSingle();
  if(error) throw error;
  if(!claimed) return interaction.reply({content:"慢了一步！這張訂單已被其他打手接走，請搶其他訂單。",ephemeral:true});
  await interaction.reply({content:"✅ 你已成功接下訂單。請按訂單卡上的「提交報價」，客戶會在 Discord 私訊收到報價並可接受或婉拒。",ephemeral:true});
  await syncPubgmOrders();
}
async function handleRelease(interaction,orderId){
  const {data:released,error}=await supabase.from("orders")
    .update({booster_release_requested:true})
    .eq("id",orderId).eq("order_type","pubgm_boost").eq("status","pending").eq("payment_status","unpaid").is("accepted_quote_id",null).eq("booster_release_requested",false).eq("assigned_booster_discord_id",interaction.user.id)
    .select("id").maybeSingle();
  if(error) throw error;
  if(!released) return interaction.reply({content:"無法重新釋出：你可能已不再是接單者，或報價已接受／訂單已付款。",ephemeral:true});
  const {error:quoteError}=await supabase.from("pubgm_quotes").update({status:"withdrawn",updated_at:new Date().toISOString()})
    .eq("order_id",orderId).eq("booster_discord_id",interaction.user.id).eq("status","pending");
  if(quoteError) console.error("Could not withdraw old pending quote:",quoteError.message);
  await interaction.reply({content:"📩 已通知客戶確認是否更換打手。客戶確認後，訂單會重新出現在接單頻道。",ephemeral:true});
  await syncPubgmOrders();
}

const commands=[
  new SlashCommandBuilder().setName("orders").setDescription("顯示目前所有訂單及狀態"),
  new SlashCommandBuilder().setName("refresh-orders").setDescription("立即更新 Discord 訂單列表")
].map(c=>c.toJSON());

client.once("ready",async()=>{
  console.log(`Logged in as ${client.user.tag}`);
  const rest=new REST({version:"10"}).setToken(process.env.DISCORD_TOKEN);
  await rest.put(Routes.applicationGuildCommands(process.env.DISCORD_CLIENT_ID,process.env.DISCORD_GUILD_ID),{body:commands});
  try{await refreshOrdersMessage();await syncPubgmOrders();const paymentNotices=await syncPaidPubgmNotifications();console.log("Initial order sync complete. Payment notifications sent:",paymentNotices)}catch(e){console.error("Initial sync failed:",e)}
  setInterval(async()=>{
    try{await refreshOrdersMessage();await syncPubgmOrders();await syncPaidPubgmNotifications()}
    catch(e){console.error("Scheduled sync failed:",e)}
  },30000);
});

client.on("interactionCreate",async interaction=>{
  try{
    if(interaction.isModalSubmit()&&interaction.customId.startsWith("pubgm:quote-submit:")){
      return await handleQuoteSubmit(interaction,interaction.customId.slice("pubgm:quote-submit:".length));
    }
    if(interaction.isButton()&&interaction.customId.startsWith("pubgm:")){
      const [,action,orderId]=interaction.customId.split(":");
      if(action==="claim") return await handleClaim(interaction,orderId);
      if(action==="release") return await handleRelease(interaction,orderId);
      if(action==="quote") return await handleQuoteButton(interaction,orderId);
      if(action==="quote-accept") return await handleQuoteResponse(interaction,orderId,true);
      if(action==="quote-reject") return await handleQuoteResponse(interaction,orderId,false);
    }
    if(!interaction.isChatInputCommand()||!["orders","refresh-orders"].includes(interaction.commandName)) return;
    await interaction.deferReply({ephemeral:true});
    const count=await refreshOrdersMessage();
    const pubgmCount=await syncPubgmOrders();
    await interaction.editReply(`✅ 訂單列表已更新，共 ${count} 張一般訂單；PUBGM 待接訂單 ${pubgmCount} 張。`);
  }catch(e){
    console.error("Discord interaction failed:",e);
    const message="❌ 操作失敗，請稍後重試或聯絡管理員。";
    if(interaction.deferred||interaction.replied) await interaction.followUp({content:message,ephemeral:true}).catch(()=>{});
    else await interaction.reply({content:message,ephemeral:true}).catch(()=>{});
  }
});

client.login(process.env.DISCORD_TOKEN);
