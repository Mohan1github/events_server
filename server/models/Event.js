const mongoose = require("mongoose");

const eventPhotoSchema = new mongoose.Schema({
  url: { type: String, required: true },
  publicId: { type: String },
  filename: { type: String },
  contentType: { type: String, enum: ["image/jpeg", "image/png", "image/webp"], required: true },
  size: { type: Number, required: true, min: 1, max: 5 * 1024 * 1024 },
}, { _id: false });

const eventMediaSchema = new mongoose.Schema({
  type: { type: String, enum: ["photo", "video"], required: true },
  url: { type: String, required: true },
  publicId: { type: String, required: true },
  contentType: {
    type: String,
    enum: ["image/jpeg", "image/png", "image/webp", "video/mp4", "video/webm", "video/quicktime"],
    required: true,
  },
  size: {
    type: Number,
    required: true,
    min: 1,
    max: 50 * 1024 * 1024,
    validate: {
      validator(size) {
        return this.type === "video" || size <= 5 * 1024 * 1024;
      },
      message: "Event photos must be 5 MB or smaller.",
    },
  },
  uploadedAt: { type: Date, default: Date.now },
});

const eventFaqSchema = new mongoose.Schema({
  question: { type: String, required: true, trim: true, maxlength: 200 },
  answer: { type: String, required: true, trim: true, maxlength: 1000 },
}, { _id: false });

const eventSchema = new mongoose.Schema({
  title: { type: String, required: true, trim: true, minlength: 3, maxlength: 150 },
  description: { type: String, required: true, trim: true, minlength: 10, maxlength: 5000 },
  category: { type: String, required: true, trim: true, maxlength: 80 },
  location: { type: String, required: true, trim: true, maxlength: 250 },
  startAt: { type: Date, required: true },
  endAt: { type: Date, required: true },
  registrationDeadline: { type: Date, required: true },
  capacity: { type: Number, required: true, min: 1, max: 100000 },
  registrationFeeAmount: {
    type: Number,
    default: 0,
    min: 0,
    validate: { validator: Number.isSafeInteger, message: "Registration fee must be an integer in the currency's smallest unit." },
  },
  registrationCurrency: {
    type: String,
    default: "inr",
    lowercase: true,
    trim: true,
    match: [/^[a-z]{3}$/, "Registration currency must be a three-letter currency code."],
  },
  faqs: {
    type: [eventFaqSchema],
    default: [],
    validate: {
      validator: (faqs) => faqs.length <= 30,
      message: "An event can have at most 30 FAQs.",
    },
  },
  registeredCount: { type: Number, default: 0, min: 0 },
  status: { type: String, enum: ["draft", "published", "cancelled"], default: "draft" },
  organizer: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
  room: { type: mongoose.Schema.Types.ObjectId, ref: "Room", default: null },
  photo: { type: eventPhotoSchema, default: null },
  media: {
    type: [eventMediaSchema],
    default: [],
    validate: {
      validator: (media) => media.length <= 100,
      message: "An event can have at most 100 post-event media files.",
    },
  },
}, { timestamps: true });

eventSchema.index({ status: 1, startAt: 1 });
eventSchema.index({ organizer: 1, startAt: -1 });

eventSchema.pre("validate", function validateSchedule() {
  if (this.startAt && this.endAt && this.endAt <= this.startAt) {
    this.invalidate("endAt", "Event end time must be after its start time.");
  }
  if (this.registrationDeadline && this.startAt && this.registrationDeadline > this.startAt) {
    this.invalidate("registrationDeadline", "Registration deadline must be at or before the event start.");
  }
});

module.exports = mongoose.model("Event", eventSchema);
