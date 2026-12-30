const mongoose = require("mongoose");
const bcrypt = require("bcryptjs");

const userSchema = new mongoose.Schema({
  name: { type: String, required: true, trim: true, minlength: 2, maxlength: 100 },
  email: {
    type: String,
    required: true,
    unique: true,
    lowercase: true,
    trim: true,
    maxlength: 254,
    match: [/^[^\s@]+@[^\s@]+\.[^\s@]+$/, "A valid email address is required."],
  },
  password: {
    type: String,
    required() {
      return !this.googleId;
    },
    minlength: 8,
    select: false,
  },
  googleId: { type: String, unique: true, sparse: true, select: false },
  role: { type: String, enum: ["student", "organizer", "admin"], default: "student" },
  department: { type: String, trim: true, maxlength: 100 },
  studentId: { type: String, trim: true, maxlength: 50 },
  tokenVersion: { type: Number, default: 0, select: false },
}, {
  timestamps: true,
  toJSON: {
    transform(document, result) {
      delete result.password;
      delete result.googleId;
      delete result.tokenVersion;
      delete result.__v;
      return result;
    },
  },
});

userSchema.pre("save", async function hashPassword() {
  if (!this.isModified("password")) return;
  this.password = await bcrypt.hash(this.password, 12);
});

userSchema.methods.comparePassword = function comparePassword(password) {
  if (typeof this.password !== "string") return false;
  return bcrypt.compare(password, this.password);
};

module.exports = mongoose.model("User", userSchema);
