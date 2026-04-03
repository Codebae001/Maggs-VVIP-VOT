const { PLANS, supportUsername } = require("../config");
const Order = require("../models/Order");
const Subscription = require("../models/Subscription");

/**
 * No mongoose multi-document transactions — they require a replica set.
 * Embedded MongoDB and typical standalone MongoDB reject sessions/transactions.
 *
 * @param {import('telegraf').Telegram} telegram
 * @param {string|number} channelId
 * @param {import('mongoose').Document & { _id: import('mongoose').Types.ObjectId, telegramId: number, planKey: string, amount: number, reference: string, status: string }} order
 */
async function fulfillPaidOrder(telegram, channelId, order) {
  const plan = PLANS[order.planKey];
  if (!plan) throw new Error(`Unknown plan: ${order.planKey}`);

  const now = new Date();

  const locked = await Order.findOneAndUpdate(
    { _id: order._id, status: "pending" },
    { $set: { status: "paid", paidAt: now } },
    { new: true }
  );

  if (!locked) {
    return { alreadyPaid: true };
  }

  let sub = await Subscription.findOne({ telegramId: locked.telegramId, active: true });

  const base = sub && sub.endAt > now ? sub.endAt.getTime() : now.getTime();
  const endAt = new Date(base + plan.days * 86400000);

  if (!sub) {
    sub = new Subscription({
      telegramId: locked.telegramId,
      planKey: locked.planKey,
      startAt: now,
      endAt,
      active: true,
      orderId: locked._id,
      expiredHandledAt: null,
    });
  } else {
    sub.planKey = locked.planKey;
    sub.endAt = endAt;
    sub.orderId = locked._id;
    sub.expiredHandledAt = null;
  }

  await sub.save();

  order.status = "paid";
  order.paidAt = now;

  let linkRes;
  try {
    linkRes = await telegram.createChatInviteLink(channelId, {
      name: `pv_${locked.reference}`.slice(0, 32),
      expire_date: Math.floor(sub.endAt.getTime() / 1000),
      member_limit: 1,
    });
  } catch (e) {
    const msg = e?.response?.description || e?.message || String(e);
    console.error("createChatInviteLink failed:", msg);
    await telegram.sendMessage(
      locked.telegramId,
      [
        "Payment received, but we could not generate your invite link automatically.",
        "",
        "This usually happens if the bot is not an admin in the channel or the channel ID is not set correctly.",
        "",
        `Support: @${supportUsername}`,
      ].join("\n")
    );
    throw e;
  }

  sub.lastInviteLink = linkRes.invite_link;
  await sub.save();

  const until = sub.endAt.toISOString().slice(0, 10);
  await telegram.sendMessage(
    locked.telegramId,
    [
      "Payment received — your Premium section access is active.",
      "",
      `Plan: ${plan.label} (KES ${plan.amount})`,
      `Valid until: ${until} (UTC date).`,
      "",
      "One-time private invite link (do not share):",
      linkRes.invite_link,
      "",
      "When your subscription ends, access is removed automatically. Renew anytime with ⭐ Start or /start.",
      "",
      `Support: @${supportUsername}`,
    ].join("\n"),
    { disable_web_page_preview: true }
  );

  return { alreadyPaid: false };
}

module.exports = { fulfillPaidOrder };
