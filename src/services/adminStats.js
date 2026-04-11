const crypto = require("crypto");
const Order = require("../models/Order");
const BotUser = require("../models/BotUser");
const { PLANS } = require("../config");

const TTL_MS = 5 * 60 * 1000;
const MAX_ATTEMPTS = 3;

/** Default admin stats login (override with ADMIN_STATS_USER / ADMIN_STATS_PASS). Set ADMIN_STATS_DISABLE=1 to turn off. */
const DEFAULT_STATS_USER = "vvipadmin";
const DEFAULT_STATS_PASS = "vvipadmin";

function isStatsDisabled() {
  return String(process.env.ADMIN_STATS_DISABLE || "").trim() === "1";
}

function getStatsUser() {
  if (isStatsDisabled()) return "";
  const v = process.env.ADMIN_STATS_USER;
  if (v != null && String(v).trim() !== "") return String(v).trim();
  return DEFAULT_STATS_USER;
}

function getStatsPass() {
  if (isStatsDisabled()) return "";
  const v = process.env.ADMIN_STATS_PASS;
  if (v != null && String(v).trim() !== "") return String(v).trim();
  return DEFAULT_STATS_PASS;
}

/** @type {Map<number, { step: 'user' | 'pass'; username?: string; expires: number; attempts: number }>} */
const pending = new Map();

/** @param {string[]} lines */
function packPreLines(lines, maxInner = 3500) {
  const blocks = [];
  let buf = [];
  let len = 0;
  for (const line of lines) {
    const add = line.length + (buf.length ? 1 : 0);
    if (len + add > maxInner && buf.length) {
      blocks.push(`<pre>${buf.join("\n")}</pre>`);
      buf = [line];
      len = line.length;
    } else {
      buf.push(line);
      len += add;
    }
  }
  if (buf.length) blocks.push(`<pre>${buf.join("\n")}</pre>`);
  return blocks;
}

function isConfigured() {
  if (isStatsDisabled()) return false;
  const u = getStatsUser();
  const p = getStatsPass();
  return Boolean(u && p);
}

function getPending(uid) {
  const row = pending.get(uid);
  if (!row) return null;
  if (Date.now() > row.expires) {
    pending.delete(uid);
    return null;
  }
  return row;
}

function startLogin(uid) {
  pending.set(uid, {
    step: "user",
    expires: Date.now() + TTL_MS,
    attempts: 0,
  });
}

function clearLogin(uid) {
  pending.delete(uid);
}

function safeEqual(a, b) {
  const x = Buffer.from(String(a), "utf8");
  const y = Buffer.from(String(b), "utf8");
  if (x.length !== y.length) return false;
  return crypto.timingSafeEqual(x, y);
}

function escapeHtml(s) {
  return String(s)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

/** @returns {Promise<string[]>} One or more HTML messages, each Telegram-safe */
async function buildStatsHtml() {
  const paid = await Order.find({ status: "paid" }).sort({ paidAt: -1 }).lean();
  const pendingCount = await Order.countDocuments({ status: "pending" });
  const failedish = await Order.countDocuments({
    status: { $in: ["failed", "cancelled"] },
  });

  let totalKes = 0;
  const byPlan = { oneday: 0, weekly: 0, monthly: 0, yearly: 0 };
  for (const o of paid) {
    totalKes += Number(o.amount) || 0;
    if (byPlan[o.planKey] !== undefined) byPlan[o.planKey] += 1;
  }

  const ids = [...new Set(paid.map((o) => o.telegramId))];
  const users = await BotUser.find({ telegramId: { $in: ids } }).lean();
  const umap = Object.fromEntries(users.map((u) => [u.telegramId, u]));

  const head = [];
  head.push("<b>📊 PREMIUM VVIP — Admin stats</b>");
  head.push("");
  head.push("<b>Summary</b>");
  head.push(`• Paid orders: <b>${paid.length}</b>`);
  head.push(`• Total revenue (KES): <b>${totalKes}</b>`);
  head.push(`• Pending STK orders: <b>${pendingCount}</b>`);
  head.push(`• Failed/cancelled: <b>${failedish}</b>`);
  head.push("");
  head.push(
    `<b>By plan</b> — 1 Day: ${byPlan.oneday} · Weekly: ${byPlan.weekly} · Monthly: ${byPlan.monthly} · Yearly: ${byPlan.yearly}`
  );
  head.push("");
  head.push("<b>Recent paid (up to 40)</b>");
  head.push("");
  head.push("<i>Delete these messages after reading. Rotate ADMIN_STATS_PASS if shared.</i>");

  const rowLines = [];
  const slice = paid.slice(0, 40);
  for (let i = 0; i < slice.length; i++) {
    const o = slice[i];
    const bu = umap[o.telegramId];
    const un = bu?.username ? `@${bu.username}` : "—";
    const paidAt = o.paidAt ? new Date(o.paidAt).toISOString().replace("T", " ").slice(0, 19) : "—";
    const plan = PLANS[o.planKey]?.label || o.planKey;
    const row = [
      `${i + 1}. ${paidAt} UTC`,
      `TG:${o.telegramId} ${un}`,
      `${plan} KES${o.amount}`,
      `ref:${o.reference}`,
      `phone:${o.msisdn}`,
    ].join(" | ");
    rowLines.push(escapeHtml(row));
  }

  const preBlocks = rowLines.length ? packPreLines(rowLines) : ["<pre>(no paid orders yet)</pre>"];
  const messages = [head.join("\n"), ...preBlocks];
  return messages;
}

module.exports = {
  isConfigured,
  getStatsUser,
  getStatsPass,
  getPending,
  startLogin,
  clearLogin,
  safeEqual,
  buildStatsHtml,
  pending,
  MAX_ATTEMPTS,
  TTL_MS,
};
