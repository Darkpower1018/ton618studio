function getPayPalApiBaseUrl() {
  const mode = (process.env.PAYPAL_MODE || "live").toLowerCase();

  // Preview must never send test orders to the real PayPal environment.
  if (process.env.VERCEL_ENV === "preview" && mode !== "sandbox") {
    throw new Error("Preview deployment requires PAYPAL_MODE=sandbox.");
  }
  if (process.env.VERCEL_ENV === "production" && mode === "sandbox") {
    throw new Error("Production deployment cannot use PayPal Sandbox.");
  }

  return mode === "sandbox"
    ? "https://api-m.sandbox.paypal.com"
    : "https://api-m.paypal.com";
}

const DISCORD_WEBHOOK_URL = process.env.DISCORD_WEBHOOK_URL;

async function getPayPalAccessToken() {
  const credentials = Buffer.from(
    `${process.env.PAYPAL_CLIENT_ID}:${process.env.PAYPAL_CLIENT_SECRET}`
  ).toString("base64");

  const response = await fetch(`${getPayPalApiBaseUrl()}/v1/oauth2/token`, {
    method: "POST",
    headers: {
      "Authorization": `Basic ${credentials}`,
      "Content-Type": "application/x-www-form-urlencoded"
    },
    body: "grant_type=client_credentials"
  });

  if (!response.ok) {
    const errorText = await response.text();
    throw new Error(`PayPal 認證失敗：${response.status} ${errorText}`);
  }

  const data = await response.json();
  return data.access_token;
}

async function supabaseRequest(path, options = {}) {
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  return fetch(`${process.env.SUPABASE_URL}${path}`, {
    ...options,
    headers: {
      "apikey": key,
      "Authorization": `Bearer ${key}`,
      ...(options.headers || {})
    }
  });
}

export default async function handler(req, res) {
  if (req.method !== "POST") {
    res.setHeader("Allow", "POST");
    return res.status(405).json({ error: "Method not allowed" });
  }

  if (
    !process.env.PAYPAL_CLIENT_ID ||
    !process.env.PAYPAL_CLIENT_SECRET ||
    !process.env.SUPABASE_URL ||
    !process.env.SUPABASE_SERVICE_ROLE_KEY
  ) {
    return res.status(500).json({ error: "付款功能尚未完成伺服器設定。" });
  }

  try {
    const { order_number, paypal_order_id } = req.body || {};

    if (!order_number || !paypal_order_id) {
      return res.status(400).json({ error: "缺少付款資料。" });
    }

    const orderResponse = await supabaseRequest(
      `/rest/v1/orders?order_number=eq.${encodeURIComponent(order_number)}&select=order_number,payment_status,stripe_session_id,service,package,price,customer_name,contact_type,contact`
    );

    if (!orderResponse.ok) {
      const errorText = await orderResponse.text();
      throw new Error(`無法取得訂單：${orderResponse.status} ${errorText}`);
    }

    const rows = await orderResponse.json();
    const order = rows[0];

    if (!order) return res.status(404).json({ error: "找不到訂單。" });
    if (order.payment_status === "paid") {
    return res.status(200).json({ paid: true });
    }
    if (order.stripe_session_id !== paypal_order_id) {
      return res.status(400).json({ error: "付款資料與訂單不符。" });
    }

    const accessToken = await getPayPalAccessToken();
    const captureResponse = await fetch(
      `${getPayPalApiBaseUrl()}/v2/checkout/orders/${encodeURIComponent(paypal_order_id)}/capture`,
      {
        method: "POST",
        headers: {
          "Authorization": `Bearer ${accessToken}`,
          "Content-Type": "application/json"
        }
      }
    );

    const captureData = await captureResponse.json();

    if (!captureResponse.ok) {
      console.error("PayPal capture failed:", captureResponse.status, captureData);
      return res.status(400).json({ error: "PayPal 付款確認失敗，請稍後再試。" });
    }

    if (captureData.status !== "COMPLETED") {
      return res.status(400).json({ error: "PayPal 尚未完成付款。" });
    }

    const capture = captureData.purchase_units?.[0]?.payments?.captures?.[0];

    const updateResponse = await supabaseRequest(
      `/rest/v1/orders?order_number=eq.${encodeURIComponent(order_number)}`,
      {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          payment_status: "paid",
          payment_provider: "paypal",
          paypal_capture_id: capture?.id || null,
          paid_at: capture?.create_time || new Date().toISOString(),
          stripe_session_id: paypal_order_id
        })
      }
    );

    if (!updateResponse.ok) {
      const errorText = await updateResponse.text();
      throw new Error(`付款已完成，但更新訂單失敗：${updateResponse.status} ${errorText}`);
    }

      if (DISCORD_WEBHOOK_URL) {
      const discordPayload = {
        username: "能量工作室",
        embeds: [{
          title: "💰 付款成功",
          color: 0x58c77b,
          fields: [
            { name: "訂單編號", value: order.order_number || "未設定", inline: true },
            { name: "服務", value: order.service || "未設定", inline: true },
            { name: "套餐", value: order.package || "未設定", inline: true },
            { name: "價格", value: `HKD ${order.price}`, inline: true },
            { name: "客戶", value: order.customer_name || "未設定", inline: true },
            { name: "聯絡方式", value: `${order.contact_type || ""} / ${order.contact || ""}`, inline: true },
            { name: "付款狀態", value: "✓ 已付款", inline: true }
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
        console.error("Discord payment notification failed:", discordError);
      }
    }

    if (process.env.ADMIN_PUSH_URL && process.env.ADMIN_PUSH_API_SECRET) {
      try {
        await fetch(process.env.ADMIN_PUSH_URL, {
          method: "POST",
          headers: { "Content-Type": "application/json", "x-admin-push-secret": process.env.ADMIN_PUSH_API_SECRET },
          body: JSON.stringify({ title: "💰 TON618 Studio 付款成功", body: "訂單 " + order.order_number + "｜HKD " + order.price + " 已付款", tag: "paid-" + order.order_number })
        });
      } catch (pushError) { console.error("Admin payment push failed:", pushError); }
    }

    return res.status(200).json({ paid: true });
  } catch (error) {
    console.error(error);
    return res.status(500).json({ error: "確認 PayPal 付款失敗。" });
  }
}
