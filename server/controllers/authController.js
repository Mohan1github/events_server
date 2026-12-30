const crypto = require("crypto");
const jwt = require("jsonwebtoken");
const User = require("../models/User");
const PasswordResetOtp = require("../models/PasswordResetOtp");
const emailService = require("../services/emailService");
const googleOAuthService = require("../services/googleOAuthService");
const { disconnectUserSockets } = require("../services/chatSocket");

const OTP_LIFETIME_MS = 10 * 60 * 1000;
const MAX_OTP_ATTEMPTS = 5;

function createToken(user) {
  return jwt.sign(
    { tokenVersion: user.tokenVersion || 0 },
    process.env.JWT_SECRET,
    { subject: user.id, expiresIn: process.env.JWT_EXPIRES_IN || "7d" }
  );
}

function fail(statusCode, message) {
  const error = new Error(message);
  error.statusCode = statusCode;
  return error;
}

function hashResetOtp(userId, otp) {
  if (!process.env.JWT_SECRET || process.env.JWT_SECRET.length < 32) {
    throw fail(503, "Password reset is not configured.");
  }
  return crypto.createHmac("sha256", process.env.JWT_SECRET)
    .update(`${userId}:${otp}`)
    .digest("hex");
}

function isSameHash(left, right) {
  if (typeof left !== "string" || typeof right !== "string") return false;
  const leftBuffer = Buffer.from(left, "hex");
  const rightBuffer = Buffer.from(right, "hex");
  return leftBuffer.length === rightBuffer.length &&
    leftBuffer.length > 0 &&
    crypto.timingSafeEqual(leftBuffer, rightBuffer);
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

async function requestPasswordReset(req, res) {
  const { email } = req.body;
  if (typeof email !== "string" || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) {
    throw fail(400, "A valid email address is required.");
  }

  const normalizedEmail = email.trim().toLowerCase();
  const user = await User.findOne({ email: normalizedEmail });
  if (user) {
    const otp = String(crypto.randomInt(100000, 1000000));
    const codeHash = hashResetOtp(user._id, otp);
    const challengeUpdate = {
      $set: {
        codeHash,
        attempts: 0,
        expiresAt: new Date(Date.now() + OTP_LIFETIME_MS),
        usedAt: null,
      },
    };
    try {
      await PasswordResetOtp.findOneAndUpdate({ user: user._id }, challengeUpdate, {
        upsert: true,
        returnDocument: "after",
        setDefaultsOnInsert: true,
      });
    } catch (error) {
      if (error.code !== 11000) throw error;
      await PasswordResetOtp.findOneAndUpdate({ user: user._id }, challengeUpdate);
    }

    try {
      await emailService.sendPasswordResetOtp({ email: user.email, name: user.name, otp });
    } catch (error) {
      try {
        await PasswordResetOtp.deleteOne({ user: user._id, codeHash });
      } catch (cleanupError) {
        console.error("Could not remove an unsent password reset code:", cleanupError);
      }
      throw error;
    }
  }

  return res.status(202).json({
    success: true,
    message: "If an account exists for that email, a password reset code has been sent.",
  });
}

async function resetPasswordWithOtp(req, res) {
  const { email, otp, newPassword } = req.body;
  if (typeof email !== "string" || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim()) ||
      typeof otp !== "string" || !/^\d{6}$/.test(otp) ||
      typeof newPassword !== "string" || newPassword.length < 8 || newPassword.length > 128) {
    throw fail(400, "A valid email, six-digit code, and new password of 8 to 128 characters are required.");
  }

  const user = await User.findOne({ email: email.trim().toLowerCase() });
  if (!user) throw fail(400, "Password reset code is invalid or expired.");
  const now = new Date();
  const challenge = await PasswordResetOtp.findOneAndUpdate({
    user: user._id,
    expiresAt: { $gt: now },
    usedAt: null,
    attempts: { $lt: MAX_OTP_ATTEMPTS },
  }, {
    $inc: { attempts: 1 },
  }, { returnDocument: "after" }).select("+codeHash");
  if (!challenge || !isSameHash(challenge.codeHash, hashResetOtp(user._id, otp))) {
    throw fail(400, "Password reset code is invalid or expired.");
  }

  const consumed = await PasswordResetOtp.findOneAndUpdate({
    _id: challenge._id,
    user: user._id,
    codeHash: challenge.codeHash,
    expiresAt: { $gt: new Date() },
    usedAt: null,
  }, {
    $set: { usedAt: new Date() },
  }, { returnDocument: "after" });
  if (!consumed) throw fail(400, "Password reset code is invalid or expired.");

  const account = await User.findById(user._id).select("+password +tokenVersion");
  if (!account) throw fail(400, "Password reset code is invalid or expired.");
  account.password = newPassword;
  account.tokenVersion += 1;
  await account.save();
  disconnectUserSockets(req.app.get("io"), account.id);
  return res.status(200).json({
    success: true,
    message: "Password reset successfully. Sign in with your new password.",
  });
}

async function googleLogin(req, res) {
  const { credential } = req.body;
  if (typeof credential !== "string" || credential.length < 20 || credential.length > 10000) {
    throw fail(400, "A valid Google sign-in credential is required.");
  }
  const googleProfile = await googleOAuthService.verifyGoogleCredential(credential);
  let user = await User.findOne({ googleId: googleProfile.googleId }).select("+googleId +tokenVersion");

  if (!user) {
    user = await User.findOne({ email: googleProfile.email }).select("+googleId +tokenVersion");
    if (user && user.googleId && user.googleId !== googleProfile.googleId) {
      throw fail(409, "This email address is linked to a different Google account.");
    }
    if (user) {
      user.googleId = googleProfile.googleId;
      await user.save();
    } else {
      try {
        user = await User.create({
          name: googleProfile.name.length >= 2 ? googleProfile.name : "Google User",
          email: googleProfile.email,
          googleId: googleProfile.googleId,
        });
      } catch (error) {
        if (error.code !== 11000) throw error;
        user = await User.findOne({ googleId: googleProfile.googleId }).select("+googleId +tokenVersion");
        if (!user) throw error;
      }
    }
  }

  return res.status(200).json({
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

module.exports = {
  register,
  login,
  getProfile,
  updatePassword,
  requestPasswordReset,
  resetPasswordWithOtp,
  googleLogin,
};
