const express = require("express");
const asyncHandler = require("../middlewares/asyncHandler");
const { authenticate, authorize } = require("../middlewares/authMiddleware");
const controller = require("../controllers/registrationController");

const router = express.Router();

router.use(authenticate);
router.get("/mine", asyncHandler(controller.listMyRegistrations));
router.post("/events/:eventId", authorize("student"), asyncHandler(controller.registerForEvent));
router.get("/events/:eventId", authorize("organizer", "admin"), asyncHandler(controller.listEventRegistrations));
router.delete("/:registrationId", authorize("student"), asyncHandler(controller.cancelRegistration));
router.patch("/:registrationId/check-in", authorize("organizer", "admin"), asyncHandler(controller.checkIn));

module.exports = router;
