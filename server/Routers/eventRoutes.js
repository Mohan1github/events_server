const express = require("express");
const { rateLimit } = require("express-rate-limit");
const asyncHandler = require("../middlewares/asyncHandler");
const { authenticate, authorize, optionalAuthenticate } = require("../middlewares/authMiddleware");
const { validate, requireFields, requireObjectBody } = require("../middlewares/validate");
const controller = require("../controllers/eventController");
const photoController = require("../controllers/eventPhotoController");
const mediaController = require("../controllers/eventMediaController");
const eventChatbotController = require("../controllers/eventChatbotController");
const feedbackController = require("../controllers/feedbackController");
const eventReactionController = require("../controllers/eventReactionController");
const roomController = require("../controllers/roomController");
const uploadEventPhoto = require("../middlewares/eventPhotoUpload");
const uploadPostEventMedia = require("../middlewares/postEventMediaUpload");
const chatRoutes = require("./chatRoutes");

const router = express.Router();
const chatbotRateLimit = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 30,
  standardHeaders: "draft-7",
  legacyHeaders: false,
  message: { success: false, message: "Too many chatbot questions. Try again later." },
});

router.get("/", asyncHandler(controller.listEvents));
router.get("/mine", authenticate, authorize("organizer", "admin"), asyncHandler(controller.listManagedEvents));
router.post("/", authenticate, authorize("organizer", "admin"),
  validate(requireFields(["title", "description", "category", "location", "startAt", "endAt", "registrationDeadline", "capacity"])),
  asyncHandler(controller.createEvent));
router.post("/:eventId/room", authenticate, authorize("organizer", "admin"),
  validate(requireObjectBody), asyncHandler(roomController.assignRoom));
router.delete("/:eventId/room", authenticate, authorize("organizer", "admin"),
  asyncHandler(roomController.unassignRoom));
router.post("/:eventId/photo", authenticate, authorize("organizer", "admin"),
  asyncHandler(photoController.loadManagedEvent), uploadEventPhoto, asyncHandler(photoController.uploadPhoto));
router.delete("/:eventId/photo", authenticate, authorize("organizer", "admin"),
  asyncHandler(photoController.loadManagedEvent), asyncHandler(photoController.deletePhoto));
router.post("/:eventId/media", authenticate, authorize("organizer", "admin"),
  asyncHandler(mediaController.loadManagedEndedEvent), uploadPostEventMedia, asyncHandler(mediaController.uploadMedia));
router.delete("/:eventId/media/:mediaId", authenticate, authorize("organizer", "admin"),
  asyncHandler(mediaController.loadManagedEndedEvent), asyncHandler(mediaController.deleteMedia));
router.post("/:eventId/chatbot", chatbotRateLimit, optionalAuthenticate, validate(requireObjectBody),
  asyncHandler(eventChatbotController.answerQuestion));
router.post("/:eventId/feedback", authenticate, authorize("student"), validate(requireObjectBody),
  asyncHandler(feedbackController.submitFeedback));
router.get("/:eventId/feedback", authenticate, authorize("organizer", "admin"),
  asyncHandler(feedbackController.listEventFeedback));
router.get("/:eventId/reactions", optionalAuthenticate, asyncHandler(eventReactionController.getEventReactions));
router.put("/:eventId/reaction", authenticate, validate(requireObjectBody),
  asyncHandler(eventReactionController.setEventReaction));
router.delete("/:eventId/reaction", authenticate, asyncHandler(eventReactionController.removeEventReaction));
router.use("/:eventId/chat", chatRoutes);
router.get("/:eventId", optionalAuthenticate, asyncHandler(controller.getEvent));
router.patch("/:eventId", authenticate, authorize("organizer", "admin"),
  validate(requireObjectBody), asyncHandler(controller.updateEvent));
router.delete("/:eventId", authenticate, authorize("organizer", "admin"), asyncHandler(controller.deleteEvent));

module.exports = router;
