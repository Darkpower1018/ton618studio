import { isDevelopmentSupabaseUrl } from "../lib/dev-supabase.mjs";
import { calculatePubgmQuote } from "../lib/pubgm-pricing.mjs";
const SUPABASE_URL = process.env.SUPABASE_URL;
const SUPABASE_SERVICE_ROLE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY;
const DISCORD_WEBHOOK_URL = process.env.DISCORD_WEBHOOK_URL;

async function getPubgmPricing(headers) {
  const response = await fetch(`${SUPABASE_URL}/rest/v1/pubgm_pricing_settings?id=eq.1&select=*`, { headers });
  if (!response.ok) throw new Error("無法讀取代打報價設定。");
  const rows = await response.json();
  if (!rows[0]) throw new Error("代打報價設定尚未初始化。");
  return rows[0];
}

function json(res, status, body) {
  res.status(status).json(body);
}

export default async function handler(req, res) {
  if (req.method !== "POST") {
    res.setHeader("Allow", "POST");
    return json(res, 405, { error: "Method not allowed" });
  }

  if (!SUPABASE_URL || !SUPABASE_SERVICE_ROLE_KEY) {
    return json(res, 500, { error: "Server 尚未設定 Supabase server credentials。" });
  }
  if (process.env.VERCEL_ENV !== "production" && !isDevelopmentSupabaseUrl(SUPABASE_URL)) {
    return json(res, 503, { error: "開發環境資料庫設定不正確，已停止操作。" });
  }

  try {
    const body = req.body || {};
    const headers = {
      "Content-Type": "application/json",
      "apikey": SUPABASE_SERVICE_ROLE_KEY,
      "Authorization": "Bearer " + SUPABASE_SERVICE_ROLE_KEY
    };
    if (body.action === "quote") {
      const boostType = String(body.boostType || "");
      const pricing = await getPubgmPricing(headers);
      try {
        return json(res, 200, calculatePubgmQuote(boostType, body.boost, pricing));
      } catch (error) {
        return json(res, 400, { error: error.message || "代打報價資料無效。" });
      }
    }
    const name = String(body.name || "").trim();
    const contactType = String(body.contactType || "").trim();
    const contact = String(body.contact || "").trim();
    const customerDiscordId = String(body.customerDiscordId || "").trim();
    const service = String(body.service || "").trim();
    const details = String(body.details || "").trim();
    const materials = String(body.materials || "").trim();
    const materialPath = String(body.materialPath || "").trim();
    const couponCode = String(body.couponCode || "").trim().toUpperCase();
    const authHeader = req.headers.authorization || "";
    let userId = null;
    let accountProfile = null;
    let discountAmount = 0;
    let appliedCoupon = null;

    if (!name || !contactType || !contact || !service || !details) {
      return json(res, 400, { error: "請完整填寫委託資料。" });
    }

    const servicesResponse = await fetch(
      `${SUPABASE_URL}/rest/v1/services?active=eq.true&select=service,package,price`,
      { headers }
    );

    if (!servicesResponse.ok) {
      const errorText = await servicesResponse.text();
      console.error("Supabase services request failed:", servicesResponse.status, errorText);
      throw new Error(`無法取得服務資料。 Supabase HTTP ${servicesResponse.status}: ${errorText || "no response body"}`);
    }

    const services = await servicesResponse.json();
    const selected = services.find(item => {
      const expectedWithSymbol = `${item.service}｜${item.package} HKD $${item.price}`;
      const expectedWithoutSymbol = `${item.service}｜${item.package} HKD ${item.price}`;
      return service === expectedWithSymbol || service === expectedWithoutSymbol;
    });

    if (!selected) {
      return json(res, 400, { error: "服務套餐無效或已停用。" });
    }

    const boostSource = String(selected.service || "") + " " + String(selected.package || "");
    const boostType = /巔峰賽上分|PUBGM\s*PEAK|每\s*100\s*積分/i.test(boostSource)
      ? "peak"
      : /排位上分|PUBGM\s*RANK|每級段位差距/i.test(boostSource)
        ? "rank"
        : null;
    if (boostType && !/^\d{17,20}$/.test(customerDiscordId)) {
      return json(res, 400, { error: "PUBGM 代打訂單必須填寫正確的 Discord 使用者 ID（17–20 位數字）。" });
    }

    // PUBG Mobile 由打手在 Discord 私人訂單頻道報價；提交需求時不計價、不收款。
    const isPubgmBoostOrder = Boolean(boostType);
    let boostQuote = null;
    if (isPubgmBoostOrder) {
      const pricing = await getPubgmPricing(headers);
      try {
        boostQuote = calculatePubgmQuote(boostType, body.boost, pricing);
        if (boostType === "rank" && body.boost?.targetRank === "無敵戰神" &&
            !["達到戰神", "穩榜"].includes(String(body.boost?.targetMode || ""))) {
          return json(res, 400, { error: "目標為無敵戰神時，請選擇「達到戰神」或「穩榜」。" });
        }
      } catch (error) {
        return json(res, 400, { error: error.message || "代打需求資料無效。" });
      }
    }

    // 若客戶已登入，驗證 access token 並從資料庫取得真正可用的優惠。
    if (authHeader.startsWith("Bearer ")) {
      const userResponse = await fetch(
        `${SUPABASE_URL}/auth/v1/user`,
        { headers: { "apikey": SUPABASE_SERVICE_ROLE_KEY, "Authorization": authHeader } }
      );
      if (userResponse.ok) {
        const user = await userResponse.json();
        userId = user?.id || null;
      }
    }

    if (userId) {
      const profileResponse = await fetch(SUPABASE_URL + "/rest/v1/profiles?id=eq." + userId + "&select=id,email,display_name&limit=1", { headers });
      if (profileResponse.ok) accountProfile = (await profileResponse.json())?.[0] || null;
    }
    const customerName = userId ? String(accountProfile?.display_name || "").trim() : name;
    if (userId && !customerName) return json(res, 400, { error: "你的帳號尚未設定暱稱，請先完成帳號暱稱設定。" });

    const originalPrice = isPubgmBoostOrder ? 0 : Number(selected.price);
    let finalPrice = originalPrice;
    let accountDiscountAmount = 0;
    let couponDiscountAmount = 0;

    if (userId && !isPubgmBoostOrder) {
      const discountResponse = await fetch(
        `${SUPABASE_URL}/rest/v1/discounts?user_id=eq.${userId}&active=eq.true&select=id,type,value,expires_at,services&order=created_at.desc&limit=1`,
        { headers }
      );
      if (discountResponse.ok) {
        const discounts = await discountResponse.json();
        const discount = discounts?.[0];
        if (discount && (!discount.expires_at || new Date(discount.expires_at) > new Date()) &&
            (!Array.isArray(discount.services) || !discount.services.length || discount.services.includes(selected.service))) {
          const value = Math.max(0, Number(discount.value || 0));
          accountDiscountAmount = discount.type === "percent"
            ? Math.min(originalPrice, originalPrice * Math.min(value, 100) / 100)
            : Math.min(originalPrice, value);
        }
      }
    }

    if (couponCode && isPubgmBoostOrder) {
      return json(res, 400, { error: "代打報價確認前暫不適用優惠碼；請先與打手確認報價。" });
    }
    if (couponCode) {
      const couponResponse = await fetch(
        `${SUPABASE_URL}/rest/v1/coupons?code=eq.${encodeURIComponent(couponCode)}&active=eq.true&select=id,code,type,value,expires_at,max_uses,one_per_user,services&limit=1`,
        { headers }
      );
      if (!couponResponse.ok) throw new Error("無法驗證優惠碼。");
      const coupon = (await couponResponse.json())?.[0];
      if (!coupon) return json(res, 400, { error: "優惠碼不存在或已停用。" });
      if (coupon.expires_at && new Date(coupon.expires_at) <= new Date()) {
        return json(res, 400, { error: "優惠碼已過期。" });
      }
      if (Array.isArray(coupon.services) && coupon.services.length && !coupon.services.includes(selected.service)) {
        return json(res, 400, { error: "這個優惠碼不適用於目前選擇的服務。" });
      }

      const usageResponse = await fetch(
        `${SUPABASE_URL}/rest/v1/coupon_redemptions?coupon_id=eq.${coupon.id}&select=id,user_id`,
        { headers }
      );
      if (!usageResponse.ok) throw new Error("無法檢查優惠碼使用次數。");
      const usages = await usageResponse.json();

      if (coupon.max_uses > 0 && usages.length >= coupon.max_uses) {
        return json(res, 400, { error: "優惠碼已達使用上限。" });
      }
      if (coupon.one_per_user && userId && usages.some(row => row.user_id === userId)) {
        return json(res, 400, { error: "你已經使用過這個優惠碼。" });
      }

      const value = Math.max(0, Number(coupon.value || 0));
      couponDiscountAmount = coupon.type === "percent"
        ? Math.min(originalPrice, originalPrice * Math.min(value, 100) / 100)
        : Math.min(originalPrice, value);

      appliedCoupon = coupon;
    }

    // 專屬帳號優惠與優惠碼不疊加，取折扣較高者。
    if (couponDiscountAmount > accountDiscountAmount) {
      discountAmount = Math.round(couponDiscountAmount * 100) / 100;
      finalPrice = Math.max(0, Math.round((originalPrice - discountAmount) * 100) / 100);
    } else if (accountDiscountAmount > 0) {
      discountAmount = Math.round(accountDiscountAmount * 100) / 100;
      finalPrice = Math.max(0, Math.round((originalPrice - discountAmount) * 100) / 100);
    }

    const insertResponse = await fetch(
      `${SUPABASE_URL}/rest/v1/orders`,
      {
        method: "POST",
        headers: {
          ...headers,
          "Prefer": "return=representation"
        },
        body: JSON.stringify({
          service,
          package: boostQuote?.packageName || selected.package,
          order_type: isPubgmBoostOrder ? "pubgm_boost" : "standard",
          customer_discord_id: isPubgmBoostOrder ? customerDiscordId : null,
          price: finalPrice,
          original_price: originalPrice,
          discount_amount: discountAmount,
          user_id: userId,
          customer_name: customerName,
          contact_type: contactType,
          contact,
          details: boostQuote
            ? boostQuote.description +
              (boostType === "rank" && body.boost?.targetRank === "無敵戰神" ? "\n\n戰神目標方案：" + body.boost.targetMode : "") +
              (details ? "\n\n" + details : "")
            : details,
          google_drive: materials,
          material_path: materialPath || null,
          coupon_code: appliedCoupon?.code || null,
          status: "pending",
          payment_status: "unpaid"
        })
      }
    );

    if (!insertResponse.ok) {
      const errorText = await insertResponse.text();
      throw new Error(errorText || "訂單建立失敗。");
    }

    const rows = await insertResponse.json();
    const order = rows[0];

    if (appliedCoupon) {
      const redemptionResponse = await fetch(
        `${SUPABASE_URL}/rest/v1/coupon_redemptions`,
        {
          method: "POST",
          headers: {
            ...headers,
            "Prefer": "return=minimal"
          },
          body: JSON.stringify({
            coupon_id: appliedCoupon.id,
            order_id: order.id,
            user_id: userId,
            discount_amount: discountAmount
          })
        }
      );

      if (!redemptionResponse.ok) {
        const errorText = await redemptionResponse.text();
        console.error("Coupon redemption recording failed:", errorText);
      }
    }

    if (DISCORD_WEBHOOK_URL) {
      const discordPayload = {
        username: "能量工作室",
        embeds: [{
          title: "🆕 新委託",
          color: 0x8d6be8,
          fields: [
            { name: "訂單編號", value: order.order_number || "未設定", inline: true },
            { name: "服務", value: service, inline: true },
            { name: "價格", value: isPubgmBoostOrder ? "待打手報價" : `HKD ${finalPrice}` + (discountAmount > 0 ? `（原價 ${selected.price}，優惠 -${discountAmount}${appliedCoupon ? "｜" + appliedCoupon.code : ""}）` : ""), inline: true },
            ...(isPubgmBoostOrder ? [{ name: "客戶 Discord ID", value: customerDiscordId, inline: true }] : []),
            { name: "客戶", value: customerName, inline: true },
            { name: "Email", value: accountProfile?.email || "—", inline: true },
            { name: "聯絡方式", value: `${contactType} / ${contact}`, inline: true },
            { name: "付款", value: "尚未付款", inline: true },
            { name: "需求", value: details.slice(0, 1000) }
          ],
          timestamp: new Date().toISOString()
        }]
      };

      try {
        await fetch(DISCORD_WEBHOOK_URL, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(discordPayload)
        });
      } catch (discordError) {
        console.error("Discord notification failed:", discordError);
      }
    }

    if (process.env.ADMIN_PUSH_URL && process.env.ADMIN_PUSH_API_SECRET) {
      try {
        await fetch(process.env.ADMIN_PUSH_URL, {
          method: "POST",
          headers: { "Content-Type": "application/json", "x-admin-push-secret": process.env.ADMIN_PUSH_API_SECRET },
          body: JSON.stringify({ title: "🆕 TON618 Studio 新委託", body: "訂單 " + (order.order_number || "") + "｜" + service + "｜HKD " + finalPrice, tag: "new-order-" + (order.order_number || Date.now()) })
        });
      } catch (pushError) { console.error("Admin push notification failed:", pushError); }
    }

    return json(res, 200, {
      ok: true,
      order_number: order.order_number,
      price: order.price,
      order_type: isPubgmBoostOrder ? "pubgm_boost" : "standard",
      original_price: isPubgmBoostOrder ? null : selected.price,
      discount_amount: discountAmount,
      coupon_code: appliedCoupon?.code || null
    });
  } catch (error) {
    console.error(error);
    return json(res, 500, {
      error: "訂單提交失敗，請稍後再試。"
    });
  }
}
