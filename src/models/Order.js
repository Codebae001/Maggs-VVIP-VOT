const mongoose = require("mongoose");

const OrderSchema = new mongoose.Schema(
  {
    reference: { type: String, required: true, unique: true, index: true },
    telegramId: { type: Number, required: true, index: true },
    planKey: { type: String, required: true },
    amount: { type: Number, required: true },
    msisdn: { type: String, required: true },
    transactionRequestId: { type: String, default: null, index: true },
    status: {
      type: String,
      enum: ["pending", "paid", "failed", "cancelled"],
      default: "pending",
      index: true,
    },
    megapayTransactionId: { type: String, default: null },
    paidAt: { type: Date, default: null },
    lastStatusCheckAt: { type: Date, default: null, index: true },
    statusNotifiedAt: { type: Date, default: null },
    pendingNudgeAt: { type: Date, default: null },
    lastStatusSnapshot: { type: mongoose.Schema.Types.Mixed, default: null },
  },
  { timestamps: true }
);

module.exports = mongoose.models.Order || mongoose.model("Order", OrderSchema);
