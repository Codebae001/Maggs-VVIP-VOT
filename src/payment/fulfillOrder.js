const mongoose = require("mongoose");
const { PLANS, supportUsername } = require("../config");
const Order = require("../models/Order");
const Subscription = require("../models/Subscription");

/**
 * @param {import('telegraf').Telegram} telegram
 * @param {string|number} channelId
 * @param {import('mongoose').Document & { _id: mongoose.Types.ObjectId, telegramId: number, planKey: string, amount: number, reference: string, status: string }} order
 */
async function fulfillPaidOrder(telegram, channelId, order) {
  const plan = PLANS[order.planKey];
  if (!plan) throw new Error(`Unknown plan: ${order.planKey}`);

  const now = new Date();
  const session = await mongoose.startSession();
  /** @type {import('mongoose').Document | null} */
  let subDoc = null;

  try {
    await session.withTransaction(async () => {
      const locked = await Order.findOne({ _id: order._id, status: "pending" }).session(session);
      if (!locked) return;

      locked.status = "paid";
      locked.paidAt = now;
      await locked.save({ session });

      let sub = await Subscription.findOne({ telegramId: locked.telegramId, active: true }).session(
        session
      );

      const base =
        sub && sub.endAt > now ? sub.endAt.getTime() : now.getTime();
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

      await sub.save({ session });
      subDoc = sub;
      order.status = "paid";
      order.paidAt = now;
    });
  } finally {
    await session.endSession();
  }

  if (!subDoc) {
    return { alreadyPaid: true };
  }

  let linkRes;
  try {
    linkRes = await telegram.createChatInviteLink(channelId, {
      name: `pv_${order.reference}`.slice(0, 32),
      expire_date: Math.floor(subDoc.endAt.getTime() / 1000),
      member_limit: 1,
    });
  } catch (e) {
    const msg = e?.response?.description || e?.message || String(e);
    console.error("createChatInviteLink failed:", msg);
    await telegram.sendMessage(
      order.telegramId,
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

  subDoc.lastInviteLink = linkRes.invite_link;
  await subDoc.save();

  const until = subDoc.endAt.toISOString().slice(0, 10);
  await telegram.sendMessage(
    order.telegramId,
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
