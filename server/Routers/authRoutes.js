const express = require("express");
const { rateLimit } = require("express-rate-limit");
const asyncHandler = require("../middlewares/asyncHandler");
const { authenticate } = require("../middlewares/authMiddleware");
const { validate, requireFields, requireObjectBody } = require("../middlewares/validate");
const controller = require("../controllers/authController");
const { disconnectUserSockets } = require("../services/chatSocket");

const router = express.Router();
const loginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 10,
  standardHeaders: "draft-7",
  legacyHeaders: false,
  message: { success: false, message: "Too many sign-in attempts. Try again later." },
});

router.post("/register", validate(requireFields(["name", "email", "password"])), asyncHandler(controller.register));
router.post("/login", loginLimiter, validate(requireFields(["email", "password"])), asyncHandler(controller.login));
router.get("/me", authenticate, asyncHandler(controller.getProfile));
router.patch("/password", authenticate, validate(requireObjectBody), asyncHandler(controller.updatePassword));
router.post("/logout", authenticate, asyncHandler(async (req, res) => {
  await req.user.updateOne({ $inc: { tokenVersion: 1 } });
  disconnectUserSockets(req.app.get("io"), req.user.id);
  return res.status(200).json({ success: true, message: "All active sessions have been signed out." });
}));

module.exports = router;
