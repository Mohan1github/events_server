const express = require("express");
const authRoutes = require("./authRoutes");
const eventRoutes = require("./eventRoutes");
const registrationRoutes = require("./registrationRoutes");
const adminRoutes = require("./adminRoutes");
const { authenticate, authorize } = require("../middlewares/authMiddleware");
const asyncHandler = require("../middlewares/asyncHandler");
const roomController = require("../controllers/roomController");

const router = express.Router();

router.use("/auth", authRoutes);
router.get("/rooms/availability", authenticate, authorize("organizer", "admin"),
  asyncHandler(roomController.getAvailability));
router.use("/events", eventRoutes);
router.use("/registrations", registrationRoutes);
router.use("/admin", adminRoutes);

module.exports = router;
