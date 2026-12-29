const mongoose = require("mongoose");

const registrationSchema = new mongoose.Schema({
  event: { type: mongoose.Schema.Types.ObjectId, ref: "Event", required: true },
  student: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
  checkedInAt: { type: Date, default: null },
  status: { type: String, enum: ["pending", "confirmed"], default: "confirmed" },
  paymentStatus: { type: String, enum: ["unpaid", "paid", "not_required"], default: "not_required" },
  paymentAmountMinor: { type: Number, min: 0, default: 0 },
  paymentCurrency: { type: String, lowercase: true, default: "inr" },
  checkoutSessionId: { type: String, select: false },
  stripePaymentIntentId: { type: String, select: false },
  checkoutExpiresAt: { type: Date, default: null },
  confirmedAt: { type: Date, default: null },
  confirmationEmailStatus: { type: String, enum: ["pending", "sending", "sent"], default: "pending", select: false },
  confirmationEmailLockUntil: { type: Date, select: false },
  confirmationEmailSentAt: { type: Date, select: false },
  eventReminderStatus: {
    type: String,
    enum: ["scheduled", "sending", "sent", "cancelled", "failed"],
    default: "scheduled",
    select: false,
  },
  eventReminderScheduledFor: { type: Date, select: false },
  eventReminderLockUntil: { type: Date, select: false },
  eventReminderAttempts: { type: Number, min: 0, default: 0, select: false },
  eventReminderSentAt: { type: Date, select: false },
}, { timestamps: true });

registrationSchema.index({ event: 1, student: 1 }, { unique: true });
registrationSchema.index({ student: 1, createdAt: -1 });
registrationSchema.index({ checkoutSessionId: 1 }, { unique: true, sparse: true });
registrationSchema.index({ eventReminderStatus: 1, eventReminderScheduledFor: 1 });

module.exports = mongoose.model("Registration", registrationSchema);
