// Register the Telegram webhook. This is what AUTO_SET_WEBHOOK was supposed to
// do in the Python service but never implemented.
//
//   TELEGRAM_BOT_TOKEN=... WEBHOOK_URL=https://goldbot-api.<sub>.workers.dev \
//   TELEGRAM_WEBHOOK_SECRET=... node scripts/set-webhook.mjs
//
// Run it once after deploying; Telegram keeps the registration afterwards.

const token = process.env.TELEGRAM_BOT_TOKEN;
const url = process.env.WEBHOOK_URL;
const secret = process.env.TELEGRAM_WEBHOOK_SECRET;

if (!token || !url || !secret) {
  console.error("Set TELEGRAM_BOT_TOKEN, WEBHOOK_URL and TELEGRAM_WEBHOOK_SECRET.");
  process.exit(1);
}

const endpoint = `${url.replace(/\/+$/, "")}/api/telegram/webhook`;
const response = await fetch(`https://api.telegram.org/bot${token}/setWebhook`, {
  method: "POST",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify({
    url: endpoint,
    secret_token: secret,
    allowed_updates: ["message", "callback_query", "my_chat_member"],
    drop_pending_updates: false,
  }),
});

const body = await response.json();
if (!body.ok) {
  console.error("setWebhook failed:", body.description ?? response.status);
  process.exit(1);
}
console.log("Webhook registered:", endpoint);

const info = await fetch(`https://api.telegram.org/bot${token}/getWebhookInfo`).then((r) => r.json());
console.log("getWebhookInfo:", JSON.stringify(info.result));
