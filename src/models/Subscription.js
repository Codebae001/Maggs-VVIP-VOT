const mongoose = require("mongoose");

const SubscriptionSchema = new mongoose.Schema(
  {
    telegramId: { type: Number, required: true, index: true },
    planKey: { type: String, required: true },
    startAt: { type: Date, required: true },
    endAt: { type: Date, required: true, index: true },
    active: { type: Boolean, default: true, index: true },
    orderId: { type: mongoose.Schema.Types.ObjectId, ref: "Order", default: null },
    lastInviteLink: { type: String, default: null },
    expiredHandledAt: { type: Date, default: null },
  },
  { timestamps: true }
);

SubscriptionSchema.index({ telegramId: 1, active: 1 });

module.exports =
  mongoose.models.Subscription || mongoose.model("Subscription", SubscriptionSchema);
