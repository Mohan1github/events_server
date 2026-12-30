const express = require("express");
const cors = require("cors");
const helmet = require("helmet");
const { rateLimit } = require("express-rate-limit");
const routes = require("./Routers");
const { notFound, errorHandler } = require("./middlewares/errorMiddleware");
const { uploadDirectory } = require("./services/eventPhotoStorage");
const paymentController = require("./controllers/paymentController");
const asyncHandler = require("./middlewares/asyncHandler");
const websiteTraffic = require("./middlewares/websiteTraffic");

const app = express();
const allowedOrigins = (process.env.CLIENT_URL || "http://localhost:3000")
  .split(",")
  .map((origin) => origin.trim())
  .filter(Boolean);

app.disable("x-powered-by");
app.use(helmet());
app.use(cors({
  origin(origin, callback) {
    if (!origin || allowedOrigins.includes(origin)) {
      return callback(null, true);
    }
    const error = new Error("Origin is not allowed by CORS.");
    error.statusCode = 403;
    return callback(error);
  },
}));
app.use("/api", rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 300,
  standardHeaders: "draft-7",
  legacyHeaders: false,
}));
app.post("/api/payments/webhook", express.raw({ type: "application/json", limit: "1mb" }),
  asyncHandler(paymentController.webhook));
app.use(express.json({ limit: "100kb" }));
app.use(express.urlencoded({ extended: false, limit: "100kb" }));
app.use("/api", websiteTraffic);
app.use("/uploads/events", express.static(uploadDirectory, {
  dotfiles: "deny",
  fallthrough: false,
  index: false,
  setHeaders(res) {
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Cache-Control", "public, max-age=86400");
  },
}));
app.get("/system/health-checking", (req, res) => {
  res.status(200).json({ success: true, message: "System is live!" });
});
app.use("/api", routes);
app.use(notFound);
app.use(errorHandler);

module.exports = app;
