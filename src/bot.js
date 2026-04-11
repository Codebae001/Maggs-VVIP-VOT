const { Telegraf, Markup } = require("telegraf");
const crypto = require("crypto");
const path = require("path");
const config = require("./config");
const { PLANS } = require("./config");
const Order = require("./models/Order");
const Subscription = require("./models/Subscription");
const { initiateStk, transactionStatus } = require("./services/megapay");
const { setPending, takePending, clearPending } = require("./pendingPurchase");
const { fulfillPaidOrder } = require("./payment/fulfillOrder");
const { upsertBotUser } = require("./services/broadcastReminder");
const {
  isConfigured,
  getStatsUser,
  getStatsPass,
  getPending,
  startLogin,
  clearLogin,
  safeEqual,
  buildStatsHtml,
  MAX_ATTEMPTS,
  TTL_MS,
} = require("./services/adminStats");

const START_LABEL = "⭐ Start";
const STATUS_LABEL = "📋 My subscription";
const WAITING_LABEL = "⏳ Waiting for confirmation…";
const SUPPORT_LABEL = "💬 Support";
const SUPPORT_USERNAME = config.supportUsername || "PREMIUMVVIPADMIN";
const SUPPORT_MENTION = `@${SUPPORT_USERNAME}`;
const PAID_LABEL = "✅ I've Paid";

/** @type {Map<string, NodeJS.Timeout>} */
const fastPollers = new Map();

function mainReplyKeyboard() {
  return Markup.keyboard([[START_LABEL], [STATUS_LABEL], [PAID_LABEL], [SUPPORT_LABEL]]).resize();
}

function isPaidTap(text) {
  const t = (text || "").trim().toLowerCase();
  return (
    t === PAID_LABEL.toLowerCase() ||
    t === "i've paid" ||
    t === "ive paid" ||
    t === "paid"
  );
}

function isStartTap(text) {
  const t = (text || "").trim();
  if (t === START_LABEL) return true;
  return t.toLowerCase() === "start";
}

function isStatusTap(text) {
  const t = (text || "").trim().toLowerCase();
  return (
    t === STATUS_LABEL.toLowerCase() ||
    t === "my subscription" ||
    t === "subscription" ||
    t === "status"
  );
}

function isSupportTap(text) {
  const t = (text || "").trim().toLowerCase();
  return (
    t === SUPPORT_LABEL.toLowerCase() ||
    t === "support" ||
    t === "help"
  );
}

function normalizeMsisdn(raw) {
  let d = String(raw).replace(/\D/g, "");
  if (d.startsWith("0")) d = `254${d.slice(1)}`;
  // Local mobile without leading 0: 712345678 or 112345678 (Safaricom 07… / 01…)
  if (d.length === 9 && (d.startsWith("7") || d.startsWith("1"))) d = `254${d}`;
  return d;
}

/** Safaricom Kenya: classic 07… (2547XXXXXXXX) and newer 011x… (2541XXXXXXXX) — both work on M-Pesa */
function isValidKenyaMsisdn(d) {
  return /^254[71]\d{8}$/.test(d);
}

function planKeyboard() {
  return Markup.inlineKeyboard([
    [Markup.button.callback(`⚡ 1 Day — KES ${PLANS.oneday.amount}`, "plan:oneday")],
    [
      Markup.button.callback(`🗓 Weekly — KES ${PLANS.weekly.amount}`, "plan:weekly"),
      Markup.button.callback(`📅 Monthly — KES ${PLANS.monthly.amount}`, "plan:monthly"),
    ],
    [Markup.button.callback(`🗓️ Yearly — KES ${PLANS.yearly.amount}`, "plan:yearly")],
    [Markup.button.callback("✅ I've Paid", "pay:check")],
    [Markup.button.callback("💬 Support", "nav:support")],
  ]);
}

async function checkLatestPaymentAndRespond(ctx) {
  const tgId = ctx.from.id;
  const recentCutoff = new Date(Date.now() - 24 * 60 * 60_000);

  // Prefer a pending order with a transactionRequestId (best for status checks),
  // but fall back to the most recent order so users aren't blocked by restarts.
  let order = await Order.findOne({
    telegramId: tgId,
    status: "pending",
    transactionRequestId: { $ne: null },
    createdAt: { $gte: recentCutoff },
  }).sort({ createdAt: -1 });

  if (!order) {
    order = await Order.findOne({ telegramId: tgId, createdAt: { $gte: recentCutoff } }).sort({
      createdAt: -1,
    });
  }

  if (!order) {
    await ctx.reply(
      ["No recent payment found.", `Tap ${START_LABEL} to subscribe.`].join("\n"),
      mainReplyKeyboard()
    );
    return;
  }

  if (order.status === "paid") {
    await ctx.reply(
      [
        "Your last payment is already confirmed as PAID.",
        "",
        "If you didn't receive your invite link, use /status (it shows your latest link) or contact support.",
        "",
        `Support: ${SUPPORT_MENTION}`,
      ].join("\n"),
      mainReplyKeyboard()
    );
    return;
  }

  if (!order.transactionRequestId) {
    await ctx.reply(
      [
        "I found your last order, but it has no transaction ID to verify.",
        "",
        "Please start a new payment from the bot (⭐ Start → choose package → send phone number).",
        "",
        `Support: ${SUPPORT_MENTION}`,
      ].join("\n"),
      mainReplyKeyboard()
    );
    return;
  }

  await ctx.reply("Checking your payment status…", mainReplyKeyboard());

  let resp;
  try {
    resp = await transactionStatus({
      apiKey: config.megapayApiKey,
      email: config.megapayEmail,
      transactionRequestId: order.transactionRequestId,
    });
  } catch (e) {
    await ctx.reply(
      ["Could not reach MegaPay to confirm right now.", `Support: ${SUPPORT_MENTION}`].join("\n"),
      mainReplyKeyboard()
    );
    return;
  }

  const code = resp?.ResponseCode ?? resp?.response_code ?? resp?.code;
  const desc =
    resp?.ResponseDescription ||
    resp?.response_description ||
    resp?.ResultDesc ||
    resp?.resultDesc ||
    resp?.message ||
    resp?.massage ||
    "";
  const success =
    Number(code) === 0 ||
    resp?.success === true ||
    resp?.success === 200 ||
    resp?.success === "200" ||
    (String(desc).toLowerCase().includes("success") && !String(desc).toLowerCase().includes("unsuccess"));

  if (success) {
    await fulfillPaidOrder(ctx.telegram, config.channelId, order);
    return;
  }

  const text = String(desc || "Pending / not confirmed yet.");
  if (text.toLowerCase().includes("cancel")) order.status = "cancelled";
  else if (text.toLowerCase().includes("fail") || text.toLowerCase().includes("timeout")) order.status = "failed";
  await order.save();

  await ctx.reply(
    [
      "Not confirmed as paid yet.",
      desc ? `Status: ${desc}` : "Status: Pending",
      "",
      `Support: ${SUPPORT_MENTION}`,
    ].join("\n"),
    mainReplyKeyboard()
  );
}

async function fastPollStatusForOrder(ctx, transactionRequestId) {
  if (!transactionRequestId) return;
  if (fastPollers.has(transactionRequestId)) return;

  let attempts = 0;
  const maxAttempts = 10; // ~20s at 2s interval

  const tick = async () => {
    attempts += 1;
    try {
      const order = await Order.findOne({
        transactionRequestId: String(transactionRequestId),
      });
      if (!order) return;
      if (order.status === "paid" || order.status === "failed" || order.status === "cancelled") {
        return;
      }

      const resp = await transactionStatus({
        apiKey: config.megapayApiKey,
        email: config.megapayEmail,
        transactionRequestId: order.transactionRequestId,
      });

      const code = resp?.ResponseCode ?? resp?.response_code ?? resp?.code;
      const desc =
        resp?.ResponseDescription ||
        resp?.response_description ||
        resp?.ResultDesc ||
        resp?.resultDesc ||
        resp?.message ||
        resp?.massage ||
        "";
      const success =
        Number(code) === 0 ||
        resp?.success === true ||
        resp?.success === 200 ||
        resp?.success === "200" ||
        (String(desc).toLowerCase().includes("success") &&
          !String(desc).toLowerCase().includes("unsuccess"));

      order.lastStatusCheckAt = new Date();
      order.lastStatusSnapshot = resp;
      await order.save();

      if (success) {
        await fulfillPaidOrder(ctx.telegram, config.channelId, order);
        return;
      }

      const text = String(desc || "pending");
      if (text.toLowerCase().includes("cancel")) {
        order.status = "cancelled";
        order.statusNotifiedAt = new Date();
        await order.save();
        await ctx.telegram.sendMessage(
          order.telegramId,
          ["Payment cancelled.", desc ? `Reason: ${desc}` : "", `Support: ${SUPPORT_MENTION}`]
            .filter(Boolean)
            .join("\n")
        );
        return;
      }

      if (text.toLowerCase().includes("fail") || text.toLowerCase().includes("timeout")) {
        order.status = "failed";
        order.statusNotifiedAt = new Date();
        await order.save();
        await ctx.telegram.sendMessage(
          order.telegramId,
          ["Payment failed.", desc ? `Reason: ${desc}` : "", `Support: ${SUPPORT_MENTION}`]
            .filter(Boolean)
            .join("\n")
        );
        return;
      }
    } catch (e) {
      // ignore transient errors during fast poll window
    } finally {
      if (attempts >= maxAttempts) {
        return;
      }
      const t = setTimeout(tick, 2000);
      fastPollers.set(transactionRequestId, t);
    }
  };

  const t = setTimeout(tick, 1200);
  fastPollers.set(transactionRequestId, t);
}

async function sendWelcome(ctx) {
  const name = ctx.from?.first_name || "there";
  const bannerPath = path.join(__dirname, "..", "assets", "banner.png");
  await ctx.replyWithPhoto(
    { source: bannerPath },
    {
      caption: [
        `Welcome, ${name}.`,
        "",
        "Premium Channel Subscription Assistant Bot (18+).",
        "",
        "Choose a package, pay via M-Pesa, and you’ll receive a private one-time invite link.",
        "",
        `Need help? Tap ${SUPPORT_LABEL} or message ${SUPPORT_MENTION}.`,
      ].join("\n"),
      ...mainReplyKeyboard(),
    }
  );
  await ctx.reply("Select a package:", planKeyboard());
}

async function sendSupport(ctx) {
  await ctx.reply(
    [
      "<b>Support</b>",
      "",
      "For payment problems, missing invite links, or other help, contact our admin:",
      "",
      `<a href="https://t.me/${SUPPORT_USERNAME}">${SUPPORT_MENTION}</a>`,
      "",
      "Tap the username above to open a private chat.",
    ].join("\n"),
    { parse_mode: "HTML", ...mainReplyKeyboard() }
  );
}

async function sendSupportInline(ctx) {
  await ctx.reply(
    [
      "Support:",
      `Admin: ${SUPPORT_MENTION}`,
      `https://t.me/${SUPPORT_USERNAME}`,
    ].join("\n"),
    { disable_web_page_preview: true, ...mainReplyKeyboard() }
  );
}

async function sendSubscriptionStatus(ctx) {
  const tgId = ctx.from.id;
  const sub = await Subscription.findOne({ telegramId: tgId, active: true });
  if (!sub || sub.endAt <= new Date()) {
    await ctx.reply(
      [
        "You don’t have an active subscription.",
        `Tap ${START_LABEL} below to see plans and pay with M-Pesa.`,
      ].join("\n"),
      mainReplyKeyboard()
    );
    return;
  }
  await ctx.reply(
    [
      "Premium access is active.",
      `Plan: ${PLANS[sub.planKey]?.label || sub.planKey}`,
      `Until (UTC date): ${sub.endAt.toISOString().slice(0, 10)}`,
      sub.lastInviteLink ? `\nYour latest invite link:\n${sub.lastInviteLink}` : "",
    ].join("\n"),
    { ...mainReplyKeyboard(), disable_web_page_preview: true }
  );
}

/**
 * @param {import('telegraf').Telegraf} bot
 */
async function beginAdminStats(ctx) {
  if (ctx.chat?.type !== "private") {
    await ctx.reply("Admin stats are only available in private chat with the bot.");
    return;
  }
  if (!isConfigured()) {
    await ctx.reply("Admin stats are not enabled on this server.");
    return;
  }
  startLogin(ctx.from.id);
  await ctx.reply(
    [
      "🔐 <b>Admin stats</b>",
      "",
      "Send the <b>admin username</b> (one message).",
      "Next you’ll be asked for the password.",
      "",
      "Send /cancel to abort.",
    ].join("\n"),
    { parse_mode: "HTML" }
  );
}

function registerBotHandlers(bot) {
  bot.use(async (ctx, next) => {
    try {
      if (ctx.from?.id) await upsertBotUser(ctx.from);
    } catch (e) {
      console.error("upsertBotUser:", e?.message || e);
    }
    return next();
  });

  bot.use(async (ctx, next) => {
    if (ctx.chat?.type !== "private" || !ctx.message?.text || !ctx.from?.id) return next();
    const uid = ctx.from.id;
    const st = getPending(uid);
    if (!st) return next();
    const raw = ctx.message.text.trim();
    const lower = raw.toLowerCase();
    if (lower === "/stats" || lower === "stats") {
      startLogin(uid);
      await ctx.reply(
        "Session restarted. Send the <b>admin username</b> (one message).",
        { parse_mode: "HTML" }
      );
      return;
    }
    if (raw === "/cancel") {
      clearLogin(uid);
      await ctx.reply("Admin stats cancelled.");
      return;
    }
    if (raw.startsWith("/")) {
      await ctx.reply("Finish admin stats (username + password) or send /cancel first.");
      return;
    }
    const envUser = getStatsUser();
    const envPass = getStatsPass();
    if (st.step === "user") {
      st.username = raw;
      st.step = "pass";
      st.expires = Date.now() + TTL_MS;
      await ctx.reply("Send the <b>password</b> now (one message).", { parse_mode: "HTML" });
      return;
    }
    if (st.step === "pass") {
      const ok =
        envUser &&
        envPass &&
        safeEqual(String(st.username).trim(), String(envUser).trim()) &&
        safeEqual(String(raw).trim(), String(envPass).trim());
      if (!ok) {
        st.attempts += 1;
        if (st.attempts >= MAX_ATTEMPTS) {
          clearLogin(uid);
          await ctx.reply("Too many failed attempts. Try again later.");
          return;
        }
        await ctx.reply("Invalid credentials. Send the password again.");
        return;
      }
      clearLogin(uid);
      try {
        const parts = await buildStatsHtml();
        for (let i = 0; i < parts.length; i++) {
          await ctx.reply(parts[i], { parse_mode: "HTML" });
        }
      } catch (e) {
        console.error("buildStatsHtml:", e?.message || e);
        await ctx.reply("Could not load stats right now. Try again later.");
      }
      return;
    }
    return next();
  });

  bot.start(async (ctx) => {
    if (ctx.from?.id) clearLogin(ctx.from.id);
    await sendWelcome(ctx);
  });

  bot.command("status", async (ctx) => {
    await sendSubscriptionStatus(ctx);
  });

  bot.command("support", async (ctx) => {
    await sendSupport(ctx);
  });

  bot.command("stats", async (ctx) => {
    await beginAdminStats(ctx);
  });

  bot.hears(/^stats$/i, async (ctx) => {
    await beginAdminStats(ctx);
  });

  bot.command("lastpayment", async (ctx) => {
    const tgId = ctx.from.id;
    const order = await Order.findOne({ telegramId: tgId }).sort({ createdAt: -1 });
    if (!order) {
      await ctx.reply("No payments found yet. Tap ⭐ Start to subscribe.", mainReplyKeyboard());
      return;
    }
    await ctx.reply(
      [
        "Last payment record",
        `Status: ${order.status}`,
        `Plan: ${PLANS[order.planKey]?.label || order.planKey}`,
        `Amount: KES ${order.amount}`,
        `Phone: ${order.msisdn}`,
        `Reference: ${order.reference}`,
        order.transactionRequestId ? `Request ID: ${order.transactionRequestId}` : "",
        order.paidAt ? `Paid at: ${order.paidAt.toISOString()}` : "",
        "",
        `Support: ${SUPPORT_MENTION}`,
      ]
        .filter(Boolean)
        .join("\n"),
      mainReplyKeyboard()
    );
  });

  bot.action("nav:support", async (ctx) => {
    await ctx.answerCbQuery();
    await sendSupportInline(ctx);
  });

  bot.action("pay:check", async (ctx) => {
    await ctx.answerCbQuery();
    await checkLatestPaymentAndRespond(ctx);
  });

  bot.command("cancel", async (ctx) => {
    clearPending(ctx.from.id);
    clearLogin(ctx.from.id);
    await ctx.reply(
      [`Cancelled. Tap ${START_LABEL} when you want to subscribe again.`].join("\n"),
      mainReplyKeyboard()
    );
  });

  for (const key of Object.keys(PLANS)) {
    bot.action(`plan:${key}`, async (ctx) => {
      setPending(ctx.from.id, key);
      await ctx.answerCbQuery();
      await ctx.reply(
        [
          `${PLANS[key].label} — KES ${PLANS[key].amount}`,
          "",
          "Reply with your M-Pesa number (Safaricom), e.g. 0712345678, 0112345678, or 2547… / 2541…",
          "You’ll get an STK push to complete payment.",
          "",
          "Send /cancel to abort.",
        ].join("\n"),
        mainReplyKeyboard()
      );
    });
  }

  bot.on("text", async (ctx, next) => {
    const text = ctx.message.text || "";
    if (text.startsWith("/")) return next();

    if (isStartTap(text)) {
      clearPending(ctx.from.id);
      await sendWelcome(ctx);
      return;
    }

    if (isStatusTap(text)) {
      await sendSubscriptionStatus(ctx);
      return;
    }

    if (isSupportTap(text)) {
      await sendSupport(ctx);
      return;
    }

    if (isPaidTap(text)) {
      await checkLatestPaymentAndRespond(ctx);
      return;
    }

    const planKey = takePending(ctx.from.id);
    if (!planKey) return next();

    const msisdn = normalizeMsisdn(ctx.message.text);
    if (!isValidKenyaMsisdn(msisdn)) {
      setPending(ctx.from.id, planKey);
      await ctx.reply(
        "That does not look like a valid Safaricom number. Try again (07…, 01…, or 2547… / 2541…).",
        mainReplyKeyboard()
      );
      return;
    }

    const plan = PLANS[planKey];
    const reference = `PV_${ctx.from.id}_${Date.now()}_${crypto.randomBytes(3).toString("hex")}`;

    await Order.create({
      reference,
      telegramId: ctx.from.id,
      planKey,
      amount: plan.amount,
      msisdn,
    });

    let data;
    try {
      data = await initiateStk({
        apiKey: config.megapayApiKey,
        email: config.megapayEmail,
        amount: plan.amount,
        msisdn,
        reference,
      });
    } catch (e) {
      console.error("initiateStk error", e?.response?.data || e.message);
      setPending(ctx.from.id, planKey);
      await ctx.reply(
        [
          "Could not start M-Pesa payment. Please try again in a moment.",
          `If it keeps failing, tap ${SUPPORT_LABEL} or message ${SUPPORT_MENTION}.`,
        ].join("\n"),
        mainReplyKeyboard()
      );
      return;
    }

    const ok =
      data &&
      (data.success === "200" || data.success === 200 || data.success === true);
    const txId = data?.transaction_request_id || data?.transactionRequestId;

    if (!ok || !txId) {
      console.error("MegaPay unexpected response", data);
      setPending(ctx.from.id, planKey);
      await ctx.reply(
        [
          data?.massage ||
            data?.message ||
            "Payment request was not accepted. Check your number and try again.",
          `Need help? ${SUPPORT_MENTION}`,
        ].join("\n\n"),
        mainReplyKeyboard()
      );
      return;
    }

    await Order.findOneAndUpdate(
      { reference },
      { $set: { transactionRequestId: String(txId) } }
    );

    await ctx.reply(
      [
        "STK push sent. Approve the prompt on your phone.",
        `Amount: KES ${plan.amount}`,
        "",
        "As soon as payment is confirmed, you’ll receive your one-time private link automatically.",
        "",
        "If it delays, tap ✅ I've Paid to force an instant check.",
      ].join("\n"),
      mainReplyKeyboard()
    );

    // Start a fast status poll for quick feedback right after STK push.
    await fastPollStatusForOrder(ctx, String(txId));
  });
}

function createBot() {
  const bot = new Telegraf(config.botToken);
  registerBotHandlers(bot);
  return bot;
}

module.exports = { createBot, registerBotHandlers };
