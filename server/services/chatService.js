const mongoose = require("mongoose");
const Event = require("../models/Event");
const User = require("../models/User");
const ChatMessage = require("../models/ChatMessage");

function fail(statusCode, message) {
  const error = new Error(message);
  error.statusCode = statusCode;
  return error;
}

async function getChatContext({ eventId, channel, user, participantId }) {
  if (typeof eventId !== "string" || !/^[a-f\d]{24}$/i.test(eventId)) {
    throw fail(400, "Invalid event identifier.");
  }
  if (!["group", "direct"].includes(channel)) throw fail(400, "Chat channel must be group or direct.");

  const event = await Event.findById(eventId);
  if (!event) throw fail(404, "Event not found.");

  const isOrganizer = event.organizer.equals(user._id);
  if (event.status !== "published" && !isOrganizer && user.role !== "admin") {
    throw fail(404, "Event not found.");
  }

  if (channel === "group") {
    return {
      event,
      channel,
      room: `event:${event.id}:group`,
      filter: { event: event._id, channel: "group" },
      recipient: null,
    };
  }

  let chatUserId;
  if (isOrganizer) {
    if (typeof participantId !== "string" || !/^[a-f\d]{24}$/i.test(participantId)) {
      throw fail(400, "The organizer must provide a valid participantId for a private chat.");
    }
    if (event.organizer.equals(participantId)) {
      throw fail(400, "An organizer cannot start a private chat with themselves.");
    }
    const participant = await User.findById(participantId).select("_id");
    if (!participant) throw fail(404, "Chat participant not found.");
    chatUserId = participant._id;
  } else {
    if (participantId && (typeof participantId !== "string" || !user._id.equals(participantId))) {
      throw fail(403, "You can only access your own private chat with this event organizer.");
    }
    chatUserId = user._id;
  }

  return {
    event,
    channel,
    participantId: chatUserId,
    room: `event:${event.id}:direct:${chatUserId}`,
    filter: {
      event: event._id,
      channel: "direct",
      $or: [
        { sender: chatUserId, recipient: event.organizer },
        { sender: event.organizer, recipient: chatUserId },
      ],
    },
    recipient: isOrganizer ? chatUserId : event.organizer,
  };
}

function validateMessageText(text) {
  if (typeof text !== "string" || !text.trim() || text.trim().length > 2000) {
    throw fail(400, "Message text must contain 1 to 2000 characters.");
  }
  return text.trim();
}

async function createMessage({ eventId, channel, user, participantId, text, context: existingContext }) {
  const context = existingContext || await getChatContext({ eventId, channel, user, participantId });
  const message = await ChatMessage.create({
    event: context.event._id,
    channel,
    sender: user._id,
    recipient: context.recipient,
    text: validateMessageText(text),
  });
  await message.populate("sender", "name role");
  return { message, room: context.room };
}

async function listMessages({ eventId, channel, user, participantId, before, limit = 50 }) {
  const context = await getChatContext({ eventId, channel, user, participantId });
  const pageSize = Number(limit);
  if (!Number.isInteger(pageSize) || pageSize < 1 || pageSize > 100) {
    throw fail(400, "Message limit must be between 1 and 100.");
  }

  const filter = { ...context.filter };
  if (before) {
    if (typeof before !== "string" || !/^[a-f\d]{24}$/i.test(before)) {
      throw fail(400, "Invalid message cursor.");
    }
    filter._id = { $lt: new mongoose.Types.ObjectId(before) };
  }

  const results = await ChatMessage.find(filter)
    .populate("sender", "name role")
    .sort({ _id: -1 })
    .limit(pageSize + 1);
  const hasMore = results.length > pageSize;
  const messages = results.slice(0, pageSize).reverse();
  return {
    messages,
    nextCursor: hasMore && messages.length ? messages[0]._id : null,
    hasMore,
  };
}

async function listDirectConversations({ eventId, user }) {
  if (typeof eventId !== "string" || !/^[a-f\d]{24}$/i.test(eventId)) {
    throw fail(400, "Invalid event identifier.");
  }
  const event = await Event.findById(eventId);
  if (!event) throw fail(404, "Event not found.");
  if (!event.organizer.equals(user._id)) {
    throw fail(403, "Only the event organizer can view its private chat inbox.");
  }

  const conversations = await ChatMessage.aggregate([
    { $match: { event: event._id, channel: "direct" } },
    {
      $project: {
        participant: {
          $cond: [
            { $eq: ["$sender", event.organizer] },
            "$recipient",
            "$sender",
          ],
        },
        text: 1,
        createdAt: 1,
        sender: 1,
      },
    },
    { $sort: { createdAt: -1, _id: -1 } },
    {
      $group: {
        _id: "$participant",
        lastMessage: {
          $first: { text: "$text", createdAt: "$createdAt", sender: "$sender" },
        },
      },
    },
    { $sort: { "lastMessage.createdAt": -1 } },
    { $limit: 100 },
  ]);
  const users = await User.find({ _id: { $in: conversations.map((item) => item._id) } })
    .select("name role department");
  const usersById = new Map(users.map((item) => [item.id, item]));
  return conversations
    .map((item) => ({
      participant: usersById.get(String(item._id)),
      lastMessage: item.lastMessage,
    }))
    .filter((item) => item.participant);
}

module.exports = {
  getChatContext,
  createMessage,
  listMessages,
  listDirectConversations,
  validateMessageText,
};
