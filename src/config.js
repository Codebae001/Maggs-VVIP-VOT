require("dotenv").config();

const PLANS = {
  oneday: { key: "oneday", label: "1 Day", amount: 299, days: 1 },
  weekly: { key: "weekly", label: "Weekly", amount: 99, days: 7 },
  monthly: { key: "monthly", label: "Monthly", amount: 349, days: 30 },
  yearly: { key: "yearly", label: "Yearly", amount: 999, days: 365 },
};

function requireEnv(name) {
  const v = process.env[name];
  if (!v) throw new Error(`Missing required env: ${name}`);
  return v;
}

function assertNotPlaceholder(name, value) {
  const placeholders = [
    "REPLACE_ME",
    "REPLACE_WITH",
    "yourdomain.com",
    "example.com",
  ];
  const bad = placeholders.some((p) => String(value).includes(p));
  if (bad) throw new Error(`Invalid env ${name}: placeholder value detected`);
  return value;
}

const useEmbeddedMongo = process.env.EMBEDDED_MONGO === "1";
const supportUsername = process.env.SUPPORT_USERNAME || "futuretrader0097";
const isProd = process.env.NODE_ENV === "production";

const channelId = requireEnv("CHANNEL_ID");
const webhookPublicUrl = process.env.WEBHOOK_PUBLIC_URL || "";
if (isProd) {
  assertNotPlaceholder("CHANNEL_ID", channelId);
  assertNotPlaceholder("WEBHOOK_PUBLIC_URL", webhookPublicUrl);
  if (!/^https:\/\//.test(webhookPublicUrl)) {
    throw new Error("WEBHOOK_PUBLIC_URL must be HTTPS in production");
  }
}

module.exports = {
  PLANS,
  botToken: requireEnv("BOT_TOKEN"),
  megapayApiKey: requireEnv("MEGAPAY_API_KEY"),
  megapayEmail: requireEnv("MEGAPAY_EMAIL"),
  webhookPublicUrl,
  useEmbeddedMongo,
  mongodbUri: useEmbeddedMongo ? null : requireEnv("MONGODB_URI"),
  channelId,
  supportUsername,
  port: Number(process.env.PORT || 3000),
  megapayWebhookPath: process.env.MEGAPAY_WEBHOOK_PATH || "/webhook/megapay",
  /** Days between audience reminder broadcasts (default 1 = daily) */
  broadcastIntervalDays: Math.max(1, Number(process.env.BROADCAST_INTERVAL_DAYS || 1)),
  /** Bot username for reminder CTA (no @) */
  reminderBotUsername: process.env.REMINDER_BOT_USERNAME || "Premiumvvip01bot",
};
