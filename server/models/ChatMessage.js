const mongoose = require("mongoose");

const chatMessageSchema = new mongoose.Schema({
  event: { type: mongoose.Schema.Types.ObjectId, ref: "Event", required: true },
  channel: { type: String, enum: ["group", "direct"], required: true },
  sender: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
  recipient: { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null },
  text: { type: String, required: true, trim: true, minlength: 1, maxlength: 2000 },
}, { timestamps: true });

chatMessageSchema.index({ event: 1, channel: 1, createdAt: -1 });
chatMessageSchema.index({ event: 1, channel: 1, sender: 1, recipient: 1, createdAt: -1 });
chatMessageSchema.index({ event: 1, channel: 1, recipient: 1, sender: 1, createdAt: -1 });

module.exports = mongoose.model("ChatMessage", chatMessageSchema);
