const Order = require("../models/Order");
const { fulfillPaidOrder } = require("./fulfillOrder");

function resolvePayload(body) {
  if (!body || typeof body !== "object") return null;
  if (body.ResponseCode !== undefined) return body;
  if (body.data && typeof body.data === "object") return body.data;
  if (body.payload && typeof body.payload === "object") return body.payload;
  return body;
}

/**
 * @param {import('express').Request} req
 * @param {import('express').Response} res
 * @param {import('telegraf').Telegram} telegram
 * @param {string|number} channelId
 */
async function handleMegaPayWebhook(req, res, telegram, channelId) {
  console.log("MegaPay webhook hit", {
    ip: req.ip,
    path: req.path,
    hasBody: !!req.body,
  });
  const payload = resolvePayload(req.body);
  if (!payload) {
    res.status(200).send("ok");
    return;
  }

  if (Number(payload.ResponseCode) !== 0) {
    res.status(200).send("ok");
    return;
  }

  const txId =
    payload.TransactionID ||
    payload.TransactionId ||
    payload.transaction_id ||
    payload.CheckoutRequestID ||
    payload.CheckoutRequestId ||
    payload.MerchantRequestID ||
    payload.MerchantRequestId;
  const ref =
    payload.TransactionReference != null
      ? String(payload.TransactionReference)
      : payload.reference != null
        ? String(payload.reference)
        : null;
  const msisdnRaw = payload.Msisdn || payload.msisdn || payload.phone;
  const msisdn = msisdnRaw != null ? String(msisdnRaw).replace(/\D/g, "") : null;
  const amount = Number(payload.TransactionAmount ?? payload.Amount ?? payload.amount);

  let order = null;
  if (txId) {
    order = await Order.findOne({ transactionRequestId: String(txId) });
  }
  if (!order && ref) {
    order = await Order.findOne({ reference: ref });
  }
  if (!order && msisdn && Number.isFinite(amount)) {
    order = await Order.findOne({
      msisdn,
      amount,
      status: "pending",
      createdAt: { $gte: new Date(Date.now() - 48 * 3600000) },
    }).sort({ createdAt: -1 });
  }

  if (!order) {
    console.warn("MegaPay webhook: no matching order", {
      txId,
      ref,
      msisdn,
      amount,
      payloadKeys: Object.keys(payload || {}),
    });
    res.status(200).send("ok");
    return;
  }

  try {
    console.log("MegaPay webhook matched order", {
      orderId: String(order._id),
      telegramId: order.telegramId,
      reference: order.reference,
      status: order.status,
    });
    await fulfillPaidOrder(telegram, channelId, order);
  } catch (e) {
    console.error("fulfillPaidOrder error:", e);
  }

  res.status(200).send("ok");
}

module.exports = { handleMegaPayWebhook };
