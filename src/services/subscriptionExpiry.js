const Subscription = require("../models/Subscription");

/**
 * @param {import('telegraf').Telegram} telegram
 * @param {string|number} channelId
 */
async function runSubscriptionExpirySweep(telegram, channelId) {
  const now = new Date();
  const due = await Subscription.find({
    active: true,
    endAt: { $lte: now },
    expiredHandledAt: null,
  }).limit(100);

  for (const sub of due) {
    try {
      await telegram.banChatMember(channelId, sub.telegramId);
    } catch (e) {
      // User may have left, or bot lacks rights — still mark handled to avoid tight loops
      const msg = e?.response?.description || e?.message || String(e);
      console.error(`banChatMember failed for ${sub.telegramId}:`, msg);
    }
    sub.active = false;
    sub.expiredHandledAt = new Date();
    await sub.save();
  }

  return due.length;
}

function startSubscriptionExpiryJob(telegram, channelId, intervalMs = 60_000) {
  const tick = async () => {
    try {
      const n = await runSubscriptionExpirySweep(telegram, channelId);
      if (n) console.log(`Subscription expiry: processed ${n} subscription(s).`);
    } catch (e) {
      console.error("Subscription expiry sweep error:", e);
    }
  };
  tick();
  return setInterval(tick, intervalMs);
}

module.exports = { runSubscriptionExpirySweep, startSubscriptionExpiryJob };
