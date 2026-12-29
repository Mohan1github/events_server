const jwt = require("jsonwebtoken");
const User = require("../models/User");
const { disconnectUserSockets } = require("../services/chatSocket");

function createToken(user) {
  return jwt.sign(
    { tokenVersion: user.tokenVersion || 0 },
    process.env.JWT_SECRET,
    { subject: user.id, expiresIn: process.env.JWT_EXPIRES_IN || "7d" }
  );
}

async function register(req, res) {
  const { name, email, password, department, studentId } = req.body;
  if (typeof email !== "string" || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    const error = new Error("A valid email address is required.");
    error.statusCode = 400;
    throw error;
  }
  if (typeof password !== "string" || password.length < 8 || password.length > 128) {
    const error = new Error("Password must be between 8 and 128 characters.");
    error.statusCode = 400;
    throw error;
  }

  const user = await User.create({ name, email, password, department, studentId });
  return res.status(201).json({
    success: true,
    data: { user, token: createToken(user) },
  });
}

async function login(req, res) {
  const { email, password } = req.body;
  if (typeof email !== "string" || typeof password !== "string") {
    const error = new Error("Email and password are required.");
    error.statusCode = 400;
    throw error;
  }

  const user = await User.findOne({ email: email.toLowerCase().trim() })
    .select("+password +tokenVersion");
  if (!user || !(await user.comparePassword(password))) {
    const error = new Error("Invalid email or password.");
    error.statusCode = 401;
    throw error;
  }

  return res.status(200).json({
    success: true,
    data: { user, token: createToken(user) },
  });
}

async function getProfile(req, res) {
  return res.status(200).json({ success: true, data: { user: req.user } });
}

async function updatePassword(req, res) {
  const { currentPassword, newPassword } = req.body;
  if (typeof currentPassword !== "string" || typeof newPassword !== "string" ||
      newPassword.length < 8 || newPassword.length > 128) {
    const error = new Error("A current password and a new password of 8 to 128 characters are required.");
    error.statusCode = 400;
    throw error;
  }

  const user = await User.findById(req.user.id).select("+password +tokenVersion");
  if (!user || !(await user.comparePassword(currentPassword))) {
    const error = new Error("Current password is incorrect.");
    error.statusCode = 401;
    throw error;
  }

  user.password = newPassword;
  user.tokenVersion += 1;
  await user.save();
  disconnectUserSockets(req.app.get("io"), user.id);
  return res.status(200).json({
    success: true,
    message: "Password updated. Sign in again with your new password.",
  });
}

module.exports = { register, login, getProfile, updatePassword };
