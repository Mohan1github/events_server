const Event = require("../models/Event");
const Feedback = require("../models/Feedback");
const Registration = require("../models/Registration");

function fail(statusCode, message) {
  const error = new Error(message);
  error.statusCode = statusCode;
  return error;
}

async function getFeedbackEligibleEvent(eventId, studentId) {
  const event = await Event.findById(eventId);
  if (!event) throw fail(404, "Event not found.");
  if (event.status === "cancelled") {
    throw fail(409, "Feedback is not available for a cancelled event.");
  }
  if (event.endAt > new Date()) {
    throw fail(409, "Feedback can only be submitted after the event ends.");
  }

  const registration = await Registration.exists({
    event: event._id,
    student: studentId,
    $or: [{ status: "confirmed" }, { status: { $exists: false } }],
  });
  if (!registration) {
    throw fail(403, "Only users with a confirmed registration can submit event feedback.");
  }
  return event;
}

async function submitFeedback(req, res) {
  const { rating, comment = "" } = req.body;
  if (!Number.isInteger(rating) || rating < 1 || rating > 5) {
    throw fail(400, "rating must be a whole number from 1 to 5.");
  }
  if (typeof comment !== "string" || comment.trim().length > 2000) {
    throw fail(400, "comment must be a string of at most 2000 characters.");
  }

  const event = await getFeedbackEligibleEvent(req.params.eventId, req.user._id);
  let feedback;
  try {
    feedback = await Feedback.create({
      event: event._id,
      student: req.user._id,
      rating,
      comment: comment.trim(),
    });
  } catch (error) {
    if (error.code === 11000) {
      throw fail(409, "You have already submitted feedback for this event.");
    }
    throw error;
  }
  return res.status(201).json({ success: true, data: { feedback } });
}

async function listEventFeedback(req, res) {
  const event = await Event.findById(req.params.eventId);
  if (!event) throw fail(404, "Event not found.");
  if (req.user.role !== "admin" && !event.organizer.equals(req.user._id)) {
    throw fail(403, "You can only view feedback for your own events.");
  }

  const page = Number(req.query.page || 1);
  const limit = Number(req.query.limit || 20);
  if (!Number.isInteger(page) || page < 1 ||
      !Number.isInteger(limit) || limit < 1 || limit > 100) {
    throw fail(400, "Page must be positive and limit must be between 1 and 100.");
  }

  const filter = { event: event._id };
  const [feedback, total, aggregate] = await Promise.all([
    Feedback.find(filter)
      .populate("student", "name department")
      .sort({ createdAt: -1 })
      .skip((page - 1) * limit)
      .limit(limit),
    Feedback.countDocuments(filter),
    Feedback.aggregate([
      { $match: filter },
      { $group: { _id: null, averageRating: { $avg: "$rating" } } },
    ]),
  ]);
  const averageRating = aggregate.length
    ? Number(aggregate[0].averageRating.toFixed(2))
    : 0;
  return res.status(200).json({
    success: true,
    data: {
      feedback,
      summary: { count: total, averageRating },
      pagination: { page, limit, total, pages: Math.ceil(total / limit) },
    },
  });
}

module.exports = { submitFeedback, listEventFeedback };
