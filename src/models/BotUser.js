const mongoose = require("mongoose");

const BotUserSchema = new mongoose.Schema(
  {
    telegramId: { type: Number, required: true, unique: true, index: true },
    username: { type: String, default: null },
    firstName: { type: String, default: null },
  },
  { timestamps: true }
);

module.exports = mongoose.models.BotUser || mongoose.model("BotUser", BotUserSchema);
