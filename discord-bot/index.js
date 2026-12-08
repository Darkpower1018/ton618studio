const {
  Client,
  GatewayIntentBits,
  EmbedBuilder,
  REST,
  Routes,
  SlashCommandBuilder,
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle
}=require("discord.js");
const {createClient}=require("@supabase/supabase-js");

const required=["DISCORD_TOKEN","DISCORD_CLIENT_ID","DISCORD_GUILD_ID","SUPABASE_URL","SUPABASE_SERVICE_ROLE_KEY","ORDERS_CHANNEL_ID"];
for(const key of required){if(!process.env[key]){console.error("Missing environment variable:",key);process.exit(1)}}

const CHANNELS={
  rank:process.env.RANKED_CHANNEL_ID||"1579648350251262104",
  peak:process.env.PEAK_CHANNEL_ID||"1579657423457878097"
};
const ROLE_NAMES={general:"一般打手",senior:"高級打手"};
const DEV_SUPABASE_URL="https://sdkcfhlmwdkmubseruih.supabase.co";
if(process.env.SUPABASE_URL!==DEV_SUPABASE_URL){console.error("Safety stop: Discord bot must connect to the TON618 development Supabase project, not production.");process.exit(1)}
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

function pubgmEmbed(order){
  const assigned=Boolean(order.assigned_booster_discord_id);
  return new EmbedBuilder()
    .setColor(assigned?0x4267a8:0x8d6be8)
    .setTitle(order.booster_release_requested?"🟠 等待客戶確認換打手":assigned?"🟦 PUBGM 訂單｜已有人接單":"🆕 PUBGM 代打新訂單")
    .setDescription(`**訂單編號：** ${order.order_number||order.id}\n**服務：** ${order.service||"PUBGM"}\n**需求／套餐：** ${order.package||"—"}`)
    .addFields(
      {name:"客戶",value:truncate(order.customer_name,200),inline:true},
      {name:"客戶 Discord ID",value:order.customer_discord_id?`\`${order.customer_discord_id}\``:"未提供",inline:true},
      {name:"報價狀態",value:order.booster_release_requested?"打手已提出釋出，等待客戶按「換個打手」":"尚待打手與客戶確認",inline:true},
      {name:"需求詳情",value:truncate(order.details,900)}
    )
    .addFields(assigned?{name:"目前接單打手",value:`<@${order.assigned_booster_discord_id}>`,inline:true}:{name:"接單狀態",value:"等待符合資格的打手搶單",inline:true})
    .setTimestamp(new Date(order.created_at||Date.now()))
    .setFooter({text:"TON618 Studio｜PUBG Mobile"});
}
function pubgmButtons(order){
  if(order.booster_release_requested) return [];
  if(order.assigned_booster_discord_id){
    return [new ActionRowBuilder().addComponents(
      new ButtonBuilder().setCustomId(`pubgm:release:${order.id}`).setLabel("重新釋出訂單").setStyle(ButtonStyle.Secondary)
    )];
  }
  return [new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId(`pubgm:claim:${order.id}`).setLabel("搶單").setStyle(ButtonStyle.Success)
  )];
}
async function syncPubgmOrders(){
  const {data:orders,error}=await supabase.from("orders")
    .select("id,order_number,customer_name,service,package,price,status,payment_status,created_at,details,customer_discord_id,assigned_booster_discord_id,booster_release_requested,discord_channel_id,discord_claim_message_id")
    .eq("order_type","pubgm_boost").eq("status","pending").eq("payment_status","unpaid")
    .order("created_at",{ascending:true});
  if(error) throw error;
  for(const order of orders||[]){
    const channelId=channelFor(order);
    const channel=await client.channels.fetch(channelId);
    if(!channel||!channel.isTextBased()) throw new Error(`PUBGM 頻道不可用：${channelId}`);
    let message=null;
    if(order.discord_claim_message_id&&order.discord_channel_id===channelId){
      try{message=await channel.messages.fetch(order.discord_claim_message_id)}catch{}
    }
    const payload={embeds:[pubgmEmbed(order)],components:pubgmButtons(order),allowedMentions:{parse:[]}};
    if(message){await message.edit(payload);}
    else{
      message=await channel.send(payload);
      const {error:updateError}=await supabase.from("orders").update({discord_channel_id:channelId,discord_claim_message_id:message.id}).eq("id",order.id);
      if(updateError) console.error("Could not save Discord message reference:",updateError.message);
    }
  }
  return (orders||[]).length;
}
async function memberHasRole(member,roleName){
  return member.roles.cache.some(role=>role.name===roleName);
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
  await interaction.reply({content:"✅ 你已成功接下訂單。請透過客戶提供的 Discord 聯絡方式商議價格；若談不攏，可按訂單卡上的「重新釋出訂單」。",ephemeral:true});
  await syncPubgmOrders();
}
async function handleRelease(interaction,orderId){
  const {data:released,error}=await supabase.from("orders")
    .update({booster_release_requested:true})
    .eq("id",orderId).eq("order_type","pubgm_boost").eq("status","pending").eq("payment_status","unpaid").is("accepted_quote_id",null).eq("booster_release_requested",false).eq("assigned_booster_discord_id",interaction.user.id)
    .select("id").maybeSingle();
  if(error) throw error;
  if(!released) return interaction.reply({content:"無法重新釋出：你可能已不是接單者，或訂單已付款／開始處理。",ephemeral:true});
  const {error:quoteError}=await supabase.from("pubgm_quotes").update({status:"withdrawn",updated_at:new Date().toISOString()})
    .eq("order_id",orderId).eq("booster_discord_id",interaction.user.id).eq("status","pending");
  if(quoteError) console.error("Could not withdraw old pending quote:",quoteError.message);
  await interaction.reply({content:"📩 已通知客戶確認是否更換打手。客戶按下「換個打手」後，訂單才會重新出現在搶單頻道。",ephemeral:true});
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
  try{await refreshOrdersMessage();await syncPubgmOrders();console.log("Initial order sync complete.")}catch(e){console.error("Initial sync failed:",e)}
  setInterval(async()=>{
    try{await refreshOrdersMessage();await syncPubgmOrders()}
    catch(e){console.error("Scheduled sync failed:",e)}
  },30000);
});

client.on("interactionCreate",async interaction=>{
  try{
    if(interaction.isButton()&&interaction.customId.startsWith("pubgm:")){
      const [,action,orderId]=interaction.customId.split(":");
      if(action==="claim") return await handleClaim(interaction,orderId);
      if(action==="release") return await handleRelease(interaction,orderId);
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
