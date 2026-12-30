const mongoose = require("mongoose");

const roomBookingSchema = new mongoose.Schema({
  event: { type: mongoose.Schema.Types.ObjectId, ref: "Event", required: true },
  startAt: { type: Date, required: true },
  endAt: { type: Date, required: true },
  eventCapacity: { type: Number, required: true, min: 1 },
}, { _id: false });

const roomSchema = new mongoose.Schema({
  name: { type: String, required: true, trim: true, maxlength: 120 },
  roomNumber: { type: String, required: true, trim: true, maxlength: 40, unique: true },
  building: { type: String, required: true, trim: true, maxlength: 120 },
  capacity: { type: Number, required: true, min: 1, max: 10000 },
  facilities: {
    type: [{ type: String, trim: true, maxlength: 80 }],
    default: [],
    validate: {
      validator: (facilities) => facilities.length <= 30,
      message: "A room can have at most 30 listed facilities.",
    },
  },
  isActive: { type: Boolean, default: true },
  bookings: { type: [roomBookingSchema], default: [] },
}, { timestamps: true });

roomSchema.index({ isActive: 1, capacity: 1 });
roomSchema.index({ "bookings.event": 1 });

module.exports = mongoose.model("Room", roomSchema);
