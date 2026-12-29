const express = require("express");
const asyncHandler = require("../middlewares/asyncHandler");
const { authenticate } = require("../middlewares/authMiddleware");
const { validate, requireObjectBody } = require("../middlewares/validate");
const controller = require("../controllers/chatController");

const router = express.Router({ mergeParams: true });

router.use(authenticate);
router.get("/direct/conversations", asyncHandler(controller.getDirectConversations));
router.get("/:channel/messages", asyncHandler(controller.getMessages));
router.post("/:channel/messages", validate(requireObjectBody), asyncHandler(controller.sendMessage));

module.exports = router;
