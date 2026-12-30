const express = require("express");
const asyncHandler = require("../middlewares/asyncHandler");
const { authenticate, authorize } = require("../middlewares/authMiddleware");
const { validate, requireFields, requireObjectBody } = require("../middlewares/validate");
const controller = require("../controllers/adminController");
const eventController = require("../controllers/eventController");
const registrationController = require("../controllers/registrationController");
const photoController = require("../controllers/eventPhotoController");
const mediaController = require("../controllers/eventMediaController");
const uploadEventPhoto = require("../middlewares/eventPhotoUpload");
const uploadPostEventMedia = require("../middlewares/postEventMediaUpload");
const roomController = require("../controllers/roomController");

const router = express.Router();
router.use(authenticate, authorize("admin"));

router.get("/dashboard", asyncHandler(controller.getDashboard));
router.get("/rooms", asyncHandler(roomController.listRooms));
router.post("/rooms", validate(requireObjectBody), asyncHandler(roomController.createRoom));
router.patch("/rooms/:roomId", validate(requireObjectBody), asyncHandler(roomController.updateRoom));
router.delete("/rooms/:roomId", asyncHandler(roomController.deactivateRoom));
router.get("/users", asyncHandler(controller.listUsers));
router.patch("/users/:userId/role", validate(requireObjectBody), asyncHandler(controller.updateUserRole));
router.get("/events", asyncHandler(eventController.listManagedEvents));
router.post("/events",
  validate(requireFields(["title", "description", "category", "location", "startAt", "endAt", "registrationDeadline", "capacity"])),
  asyncHandler(eventController.createEvent));
router.get("/events/:eventId", asyncHandler(eventController.getEvent));
router.patch("/events/:eventId", validate(requireObjectBody), asyncHandler(eventController.updateEvent));
router.delete("/events/:eventId", asyncHandler(eventController.deleteEvent));
router.post("/events/:eventId/photo",
  asyncHandler(photoController.loadManagedEvent), uploadEventPhoto, asyncHandler(photoController.uploadPhoto));
router.delete("/events/:eventId/photo",
  asyncHandler(photoController.loadManagedEvent), asyncHandler(photoController.deletePhoto));
router.post("/events/:eventId/media",
  asyncHandler(mediaController.loadManagedEndedEvent), uploadPostEventMedia, asyncHandler(mediaController.uploadMedia));
router.delete("/events/:eventId/media/:mediaId",
  asyncHandler(mediaController.loadManagedEndedEvent), asyncHandler(mediaController.deleteMedia));
router.get("/events/:eventId/registrations", asyncHandler(registrationController.listEventRegistrations));

module.exports = router;
