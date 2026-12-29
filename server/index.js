require("dotenv").config({ path: require("path").join(__dirname, ".env") });

const http = require("http");
const mongoose = require("mongoose");
const { Server } = require("socket.io");
const app = require("./app");
const { attachChatSockets } = require("./services/chatSocket");
const { startEventReminderScheduler } = require("./services/eventReminderScheduler");

const port = Number(process.env.PORT) || 5000;
const mongoUri = process.env.MONGODB_URI || "mongodb://127.0.0.1:27017/college_events";

async function start() {
  if (!process.env.JWT_SECRET || process.env.JWT_SECRET.length < 32) {
    throw new Error("JWT_SECRET must be set to a secret of at least 32 characters.");
  }

  await mongoose.connect(mongoUri);
  const server = http.createServer(app);
  const io = new Server(server, {
    cors: {
      origin(origin, callback) {
        const allowedOrigins = (process.env.CLIENT_URL || "http://localhost:3000")
          .split(",")
          .map((item) => item.trim())
          .filter(Boolean);
        if (!origin || allowedOrigins.includes(origin)) return callback(null, true);
        return callback(new Error("Origin is not allowed by CORS."));
      },
    },
    maxHttpBufferSize: 64 * 1024,
  });
  app.set("io", io);
  attachChatSockets(io);
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, resolve);
  });
  const stopEventReminderScheduler = startEventReminderScheduler();
  console.log(`College events API listening on port ${port}`);

  let shuttingDown = false;
  const shutdown = async (signal) => {
    if (shuttingDown) return;
    shuttingDown = true;
    console.log(`${signal} received; shutting down.`);
    try {
      await stopEventReminderScheduler();
    } catch (error) {
      console.error("Event reminder scheduler shutdown failed:", error);
      process.exitCode = 1;
    }
    io.close(async () => {
      try {
        await mongoose.disconnect();
      } catch (error) {
        console.error("MongoDB shutdown failed:", error);
        process.exitCode = 1;
      }
    });
  };

  process.on("SIGINT", () => shutdown("SIGINT"));
  process.on("SIGTERM", () => shutdown("SIGTERM"));
}

start().catch(async (error) => {
  console.error("Server startup failed:", error.message);
  if (mongoose.connection.readyState !== 0) {
    try {
      await mongoose.disconnect();
    } catch (disconnectError) {
      console.error("MongoDB cleanup after startup failure failed:", disconnectError);
    }
  }
  process.exitCode = 1;
});
