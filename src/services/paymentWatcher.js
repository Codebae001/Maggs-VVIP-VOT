const config = require("../config");
const Order = require("../models/Order");
const { transactionStatus } = require("./megapay");
const { fulfillPaidOrder } = require("../payment/fulfillOrder");

function normalizeText(v) {
  return String(v || "").toLowerCase();
}

function inferOutcome(statusResp) {
  const success =
    statusResp?.success === true ||
    statusResp?.success === 200 ||
    statusResp?.success === "200" ||
    statusResp?.Success === true ||
    statusResp?.Success === 200 ||
    statusResp?.Success === "200";

  const text = normalizeText(
    statusResp?.ResponseDescription ||
      statusResp?.response_description ||
      statusResp?.message ||
      statusResp?.massage ||
      statusResp?.ResultDesc ||
      statusResp?.resultDesc ||
      statusResp?.status ||
      statusResp?.result ||
      ""
  );

  const code = statusResp?.ResponseCode ?? statusResp?.response_code ?? statusResp?.code;
  if (Number(code) === 0) return { outcome: "paid" };
  if (success && (text.includes("success") || text === "")) return { outcome: "paid" };

  if (text.includes("success") && !text.includes("unsuccess")) return { outcome: "paid" };
  if (text.includes("cancel")) return { outcome: "cancelled" };
  if (text.includes("timeout") || text.includes("timed out")) return { outcome: "failed" };
  if (text.includes("insufficient")) return { outcome: "failed" };
  if (text.includes("failed") || text.includes("error")) return { outcome: "failed" };

  return { outcome: "unknown" };
}

async function checkOneOrder(botTelegram, channelId, order) {
  const resp = await transactionStatus({
    apiKey: config.megapayApiKey,
    email: config.megapayEmail,
    transactionRequestId: order.transactionRequestId,
  });

  order.lastStatusCheckAt = new Date();
  order.lastStatusSnapshot = resp;
  await order.save();

  const { outcome } = inferOutcome(resp);
  if (outcome === "paid") {
    await fulfillPaidOrder(botTelegram, channelId, order);
    return;
  }

  // If we haven't gotten a clear answer after a short time, nudge the user.
  // This avoids the current silence problem.
  const ageMs = Date.now() - new Date(order.createdAt).getTime();
  if (!order.pendingNudgeAt && ageMs > 60_000) {
    order.pendingNudgeAt = new Date();
    await order.save();
    await botTelegram.sendMessage(
      order.telegramId,
      [
        "Still waiting for payment confirmation…",
        "",
        "If you completed the STK prompt, please give it a moment. If it stays pending for long, contact support: @" +
          config.supportUsername,
      ].join("\n")
    );
  }

  if ((outcome === "failed" || outcome === "cancelled") && !order.statusNotifiedAt) {
    order.status = outcome;
    order.statusNotifiedAt = new Date();
    await order.save();

    const reason =
      resp?.ResponseDescription ||
      resp?.response_description ||
      resp?.message ||
      resp?.massage ||
      "Payment was not completed.";

    await botTelegram.sendMessage(
      order.telegramId,
      [
        "Payment not completed.",
        "",
        `Reason: ${reason}`,
        "",
        "If you were charged but didn’t receive access, contact support: @" + config.supportUsername,
      ].join("\n")
    );
  }
}

/**
 * Polls MegaPay for pending orders so the user gets confirmation ASAP even if webhook fails.
 * @param {import('telegraf').Telegram} telegram
 * @param {string|number} channelId
 */
function startPaymentWatcher(telegram, channelId) {
  // Faster global polling so users get feedback quickly even if webhook is delayed.
  // (Per-order fast polling also runs right after STK push.)
  const intervalMs = 3_000;
  const maxAgeMs = 15 * 60_000;
  const minRecheckMs = 2_500;

  const tick = async () => {
    try {
      const now = Date.now();
      const cutoff = new Date(now - maxAgeMs);
      const due = await Order.find({
        status: "pending",
        transactionRequestId: { $ne: null },
        createdAt: { $gte: cutoff },
        $or: [
          { lastStatusCheckAt: null },
          { lastStatusCheckAt: { $lte: new Date(now - minRecheckMs) } },
        ],
      })
        .sort({ createdAt: -1 })
        .limit(10);

      for (const order of due) {
        await checkOneOrder(telegram, channelId, order);
      }
    } catch (e) {
      console.error("Payment watcher tick error:", e?.response?.data || e?.message || e);
    }
  };

  tick();
  return setInterval(tick, intervalMs);
}

module.exports = { startPaymentWatcher };

