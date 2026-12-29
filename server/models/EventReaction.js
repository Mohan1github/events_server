const mongoose = require("mongoose");

const eventReactionSchema = new mongoose.Schema({
  event: { type: mongoose.Schema.Types.ObjectId, ref: "Event", required: true },
  user: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
  reaction: { type: String, enum: ["like", "dislike"], required: true },
}, { timestamps: true });

eventReactionSchema.index({ event: 1, user: 1 }, { unique: true });
eventReactionSchema.index({ event: 1, reaction: 1 });

module.exports = mongoose.model("EventReaction", eventReactionSchema);
