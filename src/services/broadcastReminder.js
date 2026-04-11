const BotUser = require("../models/BotUser");
const config = require("../config");

/** Main promo channel + bot deep link (daily audience reminder) */
const REMINDER_CHANNEL_URL = "https://t.me/TiktokGossipClubNew";
const REMINDER_BOT_START_URL = "https://t.me/Premiumvvip01bot?start=start";

function buildReminderHtml() {
  return [
    "Welcome To <b>PREMIUM VVIP</b> home of <i>Celebrity Leaks</i> if interested click <a href=\"" +
      REMINDER_BOT_START_URL +
      "\">/start</a> and be part of the vip channel.",
    "",
    "Join our new main channel 👇",
    "",
    `<a href="${REMINDER_CHANNEL_URL}">${REMINDER_CHANNEL_URL}</a>`,
    `<a href="${REMINDER_CHANNEL_URL}">${REMINDER_CHANNEL_URL}</a>`,
    `<a href="${REMINDER_BOT_START_URL}">${REMINDER_BOT_START_URL}</a>`,
  ].join("\n");
}

async function upsertBotUser(from) {
  if (!from?.id) return;
  await BotUser.findOneAndUpdate(
    { telegramId: from.id },
    {
      $set: {
        username: from.username || null,
        firstName: from.first_name || null,
      },
    },
    { upsert: true }
  );
}

/**
 * @param {import('telegraf').Telegram} telegram
 */
async function sendReminderToAll(telegram) {
  const text = buildReminderHtml();
  const users = await BotUser.find({}).select("telegramId").lean();
  let ok = 0;
  let fail = 0;
  for (const u of users) {
    try {
      await telegram.sendMessage(u.telegramId, text, {
        parse_mode: "HTML",
        disable_web_page_preview: true,
      });
      ok += 1;
    } catch (e) {
      fail += 1;
      const code = e?.response?.error_code;
      if (code !== 403 && code !== 400) {
        console.warn("Reminder send failed:", u.telegramId, e?.response?.description || e.message);
      }
    }
    await new Promise((r) => setTimeout(r, 45));
  }
  console.log(`Broadcast reminder: sent ${ok}, failed ${fail}, total ${users.length}`);
}

/**
 * @param {import('telegraf').Telegram} telegram
 */
function startBroadcastReminderJob(telegram) {
  const ms = config.broadcastIntervalDays * 24 * 60 * 60 * 1000;
  const tick = () => {
    sendReminderToAll(telegram).catch((e) => console.error("Broadcast reminder error:", e));
  };
  console.log(`Audience reminders every ${config.broadcastIntervalDays} day(s)`);
  const id = setInterval(tick, ms);
  return id;
}

module.exports = {
  buildReminderHtml,
  upsertBotUser,
  sendReminderToAll,
  startBroadcastReminderJob,
};
