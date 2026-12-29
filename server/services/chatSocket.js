const jwt = require("jsonwebtoken");
const { getAuthenticatedUser } = require("../middlewares/authMiddleware");
const { getChatContext, createMessage } = require("./chatService");

function extractToken(socket) {
  const authToken = socket.handshake.auth && socket.handshake.auth.token;
  if (typeof authToken === "string" && authToken.trim()) return authToken.trim();

  const authorization = socket.handshake.headers.authorization;
  if (typeof authorization === "string" && authorization.startsWith("Bearer ")) {
    return authorization.slice(7).trim();
  }
  return null;
}

function fail(statusCode, message) {
  const error = new Error(message);
  error.statusCode = statusCode;
  return error;
}

function sendResult(socket, acknowledge, eventName, result) {
  if (typeof acknowledge === "function") return acknowledge(result);
  return socket.emit(result.success ? eventName : "chat:error", result);
}

function attachChatSockets(io) {
  io.use(async (socket, next) => {
    try {
      const token = extractToken(socket);
      if (!token) throw new Error("Authentication is required.");
      const user = await getAuthenticatedUser(token);
      const payload = jwt.decode(token);
      socket.data.authToken = token;
      socket.data.user = user;
      socket.data.tokenExpiresAt = payload && payload.exp ? payload.exp * 1000 : null;
      return next();
    } catch (error) {
      return next(new Error("Authentication failed. Provide a valid bearer token."));
    }
  });

  io.on("connection", (socket) => {
    const userRoom = `user:${socket.data.user.id}`;
    socket.data.joinedChatRooms = new Set();
    socket.data.messageTimestamps = [];
    socket.join(userRoom);

    const expiresAt = socket.data.tokenExpiresAt;
    const expiryTimer = expiresAt
      ? setTimeout(() => socket.disconnect(true), Math.max(0, expiresAt - Date.now()))
      : null;
    if (expiryTimer) expiryTimer.unref();
    socket.on("disconnect", () => {
      if (expiryTimer) clearTimeout(expiryTimer);
    });

    async function refreshUser() {
      try {
        socket.data.user = await getAuthenticatedUser(socket.data.authToken);
        return socket.data.user;
      } catch (error) {
        socket.disconnect(true);
        throw error;
      }
    }

    function ensureRoomCapacity(room) {
      if (!socket.data.joinedChatRooms.has(room) && socket.data.joinedChatRooms.size >= 50) {
        throw fail(429, "A connection can join up to 50 event chat rooms.");
      }
    }

    function checkMessageRate() {
      const now = Date.now();
      socket.data.messageTimestamps = socket.data.messageTimestamps.filter((time) => now - time < 60000);
      if (socket.data.messageTimestamps.length >= 30) {
        throw fail(429, "Chat message limit reached. Try again in a minute.");
      }
      socket.data.messageTimestamps.push(now);
    }

    socket.on("chat:join", async (payload, acknowledge) => {
      try {
        if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
          throw fail(400, "Chat join payload must be an object.");
        }
        const user = await refreshUser();
        const context = await getChatContext({
          eventId: payload.eventId,
          channel: payload.channel,
          participantId: payload.participantId,
          user,
        });
        ensureRoomCapacity(context.room);
        await socket.join(context.room);
        socket.data.joinedChatRooms.add(context.room);
        return sendResult(socket, acknowledge, "chat:joined", {
          success: true,
          data: { eventId: context.event.id, channel: context.channel, room: context.room },
        });
      } catch (error) {
        if (!error.statusCode || error.statusCode >= 500) console.error("Chat room join failed:", error);
        return sendResult(socket, acknowledge, "chat:joined", {
          success: false,
          message: error.statusCode && error.statusCode < 500 ? error.message : "Could not join chat room.",
        });
      }
    });

    socket.on("chat:send", async (payload, acknowledge) => {
      try {
        if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
          throw fail(400, "Chat message payload must be an object.");
        }
        checkMessageRate();
        const user = await refreshUser();
        const context = await getChatContext({
          eventId: payload.eventId,
          channel: payload.channel,
          participantId: payload.participantId,
          user,
        });
        ensureRoomCapacity(context.room);
        const { message, room } = await createMessage({
          eventId: payload.eventId,
          channel: payload.channel,
          participantId: payload.participantId,
          text: payload.text,
          user,
          context,
        });
        await socket.join(room);
        socket.data.joinedChatRooms.add(room);
        const messageData = message.toObject();
        io.to(room).emit("chat:message", messageData);
        return sendResult(socket, acknowledge, "chat:sent", { success: true, data: { message: messageData } });
      } catch (error) {
        if (!error.statusCode || error.statusCode >= 500) console.error("Chat message send failed:", error);
        return sendResult(socket, acknowledge, "chat:sent", {
          success: false,
          message: error.statusCode && error.statusCode < 500 ? error.message : "Could not send chat message.",
        });
      }
    });
  });
}

function disconnectUserSockets(io, userId) {
  if (io) io.in(`user:${userId}`).disconnectSockets(true);
}

module.exports = { attachChatSockets, disconnectUserSockets };
