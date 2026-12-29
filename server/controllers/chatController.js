const { createMessage, listMessages, listDirectConversations } = require("../services/chatService");

function getIo(req) {
  return req.app.get("io");
}

async function getMessages(req, res) {
  const result = await listMessages({
    eventId: req.params.eventId,
    channel: req.params.channel,
    user: req.user,
    participantId: req.query.participantId,
    before: req.query.before,
    limit: req.query.limit,
  });
  return res.status(200).json({ success: true, data: result });
}

async function sendMessage(req, res) {
  const { message, room } = await createMessage({
    eventId: req.params.eventId,
    channel: req.params.channel,
    user: req.user,
    participantId: req.body.participantId,
    text: req.body.text,
  });
  const result = message.toObject();
  const io = getIo(req);
  if (io) io.to(room).emit("chat:message", result);
  return res.status(201).json({ success: true, data: { message: result } });
}

async function getDirectConversations(req, res) {
  const conversations = await listDirectConversations({
    eventId: req.params.eventId,
    user: req.user,
  });
  return res.status(200).json({ success: true, data: { conversations } });
}

module.exports = { getMessages, sendMessage, getDirectConversations };
