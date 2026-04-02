const express = require("express");
const config = require("./config");
const { handleMegaPayWebhook } = require("./payment/megapayWebhook");

/**
 * @param {import('telegraf').Telegraf} bot
 */
function createServer(bot) {
  const app = express();
  app.use(express.json({ limit: "64kb" }));
  app.use(express.urlencoded({ extended: true, limit: "64kb" }));

  app.get("/health", (_req, res) => {
    res.json({ ok: true });
  });

  app.post(config.megapayWebhookPath, (req, res) => {
    handleMegaPayWebhook(req, res, bot.telegram, config.channelId).catch((e) => {
      console.error("Webhook handler crash:", e);
      res.status(200).send("ok");
    });
  });

  return app;
}

module.exports = { createServer };
