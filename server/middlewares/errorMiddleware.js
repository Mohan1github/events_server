function notFound(req, res, next) {
  const error = new Error(`Route not found: ${req.method} ${req.originalUrl}`);
  error.statusCode = 404;
  next(error);
}

function errorHandler(error, req, res, next) {
  if (res.headersSent) {
    return next(error);
  }

  let statusCode = error.statusCode || 500;
  let message = error.message || "Internal server error.";

  if (error.name === "ValidationError") {
    statusCode = 400;
    message = Object.values(error.errors).map((item) => item.message).join(", ");
  } else if (error.name === "CastError") {
    statusCode = 400;
    message = "Invalid resource identifier.";
  } else if (error.code === 11000) {
    statusCode = 409;
    message = "A record with that value already exists.";
  } else if (error.name === "JsonWebTokenError" || error.name === "TokenExpiredError") {
    statusCode = 401;
    message = "Invalid or expired authentication token.";
  }

  if (statusCode >= 500) {
    console.error(error);
    if (process.env.NODE_ENV !== "development") {
      message = "Internal server error.";
    }
  }

  return res.status(statusCode).json({
    success: false,
    message,
    ...(process.env.NODE_ENV === "development" && statusCode >= 500 ? { stack: error.stack } : {}),
  });
}

module.exports = { notFound, errorHandler };
