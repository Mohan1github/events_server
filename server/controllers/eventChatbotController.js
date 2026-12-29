const Event = require("../models/Event");
const { generateEventAnswer } = require("../services/eventChatbotService");

function fail(statusCode, message) {
  const error = new Error(message);
  error.statusCode = statusCode;
  return error;
}

async function answerQuestion(req, res) {
  const question = req.body.question;
  if (typeof question !== "string" || !question.trim() || question.trim().length > 500) {
    throw fail(400, "question must be a non-empty string of at most 500 characters.");
  }

  const event = await Event.findById(req.params.eventId).populate("organizer", "name department");
  if (!event) throw fail(404, "Event not found.");
  const isOwner = req.user && (
    req.user.role === "admin" ||
    String(event.organizer?._id || event.organizer) === String(req.user._id)
  );
  if (event.status !== "published" && !isOwner) throw fail(404, "Event not found.");

  const answer = await generateEventAnswer(event, question.trim());
  return res.status(200).json({
    success: true,
    data: { eventId: event.id, question: question.trim(), answer, source: "llm" },
  });
}

module.exports = { answerQuestion };
