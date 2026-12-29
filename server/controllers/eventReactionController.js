const Event = require("../models/Event");
const EventReaction = require("../models/EventReaction");

function fail(statusCode, message) {
  const error = new Error(message);
  error.statusCode = statusCode;
  return error;
}

async function getVisibleEvent(eventId, user) {
  const event = await Event.findById(eventId);
  if (!event) throw fail(404, "Event not found.");
  const canView = event.status === "published" || (user && (
    user.role === "admin" || event.organizer.equals(user._id)
  ));
  if (!canView) throw fail(404, "Event not found.");
  return event;
}

async function getReactionState(eventId, userId) {
  const [groups, current] = await Promise.all([
    EventReaction.aggregate([
      { $match: { event: eventId } },
      { $group: { _id: "$reaction", count: { $sum: 1 } } },
    ]),
    userId ? EventReaction.findOne({ event: eventId, user: userId }) : null,
  ]);
  const counts = { likes: 0, dislikes: 0 };
  for (const group of groups) {
    if (group._id === "like") counts.likes = group.count;
    if (group._id === "dislike") counts.dislikes = group.count;
  }
  return { ...counts, userReaction: current ? current.reaction : null };
}

async function getEventReactions(req, res) {
  const event = await getVisibleEvent(req.params.eventId, req.user);
  const reactions = await getReactionState(event._id, req.user && req.user._id);
  return res.status(200).json({
    success: true,
    data: { eventId: event.id, ...reactions },
  });
}

async function setEventReaction(req, res) {
  const { reaction } = req.body;
  if (!["like", "dislike"].includes(reaction)) {
    throw fail(400, "reaction must be either 'like' or 'dislike'.");
  }
  const event = await getVisibleEvent(req.params.eventId, req.user);
  const filter = { event: event._id, user: req.user._id };
  try {
    await EventReaction.findOneAndUpdate(
      filter,
      { $set: { reaction } },
      { new: true, upsert: true, runValidators: true, setDefaultsOnInsert: true }
    );
  } catch (error) {
    if (error.code !== 11000) throw error;
    await EventReaction.findOneAndUpdate(
      filter,
      { $set: { reaction } },
      { new: true, runValidators: true }
    );
  }
  const reactions = await getReactionState(event._id, req.user._id);
  return res.status(200).json({
    success: true,
    data: { eventId: event.id, ...reactions },
  });
}

async function removeEventReaction(req, res) {
  const event = await getVisibleEvent(req.params.eventId, req.user);
  await EventReaction.findOneAndDelete({ event: event._id, user: req.user._id });
  const reactions = await getReactionState(event._id, req.user._id);
  return res.status(200).json({
    success: true,
    data: { eventId: event.id, ...reactions },
  });
}

module.exports = { getEventReactions, setEventReaction, removeEventReaction };
