const mongoose = require("mongoose");
const path = require("path");
const fs = require("fs");
const config = require("./config");
const { createBot } = require("./bot");
const { createServer } = require("./server");
const { startSubscriptionExpiryJob } = require("./services/subscriptionExpiry");
const { startPaymentWatcher } = require("./services/paymentWatcher");
const { startBroadcastReminderJob } = require("./services/broadcastReminder");

async function main() {
  /** @type {import('mongodb-memory-server').MongoMemoryServer | null} */
  let memoryServer = null;
  let mongoUri = config.mongodbUri;
  if (config.useEmbeddedMongo) {
    const { MongoMemoryServer } = require("mongodb-memory-server");
    const dbDir = path.join(__dirname, "..", "data", "mongo");
    fs.mkdirSync(dbDir, { recursive: true });
    // Persist embedded Mongo data across restarts so orders don't disappear.
    memoryServer = await MongoMemoryServer.create({ instance: { dbPath: dbDir } });
    mongoUri = memoryServer.getUri();
    console.log("Embedded MongoDB:", mongoUri);
  }
  await mongoose.connect(mongoUri, { serverSelectionTimeoutMS: 15_000 });

  const bot = createBot();
  const app = createServer(bot);

  app.listen(config.port, () => {
    const hook =
      config.webhookPublicUrl &&
      `${config.webhookPublicUrl.replace(/\/$/, "")}${config.megapayWebhookPath}`;
    console.log(`HTTP listening on ${config.port} (MegaPay path: ${config.megapayWebhookPath})`);
    if (hook) console.log(`Configure MegaPay callback URL to: ${hook}`);
  });

  startSubscriptionExpiryJob(bot.telegram, config.channelId, 60_000);
  startPaymentWatcher(bot.telegram, config.channelId);

  await bot.launch();
  console.log("Telegram bot running (long polling)");

  startBroadcastReminderJob(bot.telegram);

  const shutdown = async (signal) => {
    console.log(`${signal} received, shutting down…`);
    bot.stop(signal);
    await mongoose.disconnect();
    if (memoryServer) await memoryServer.stop();
    process.exit(0);
  };

  process.once("SIGINT", () => shutdown("SIGINT"));
  process.once("SIGTERM", () => shutdown("SIGTERM"));
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
