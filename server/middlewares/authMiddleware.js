const jwt = require("jsonwebtoken");
const User = require("../models/User");
const asyncHandler = require("./asyncHandler");

async function getAuthenticatedUser(token) {
  const payload = jwt.verify(token, process.env.JWT_SECRET);
  if (!payload.sub) {
    const error = new Error("Authentication token is invalid.");
    error.statusCode = 401;
    throw error;
  }
  const user = await User.findById(payload.sub).select("+tokenVersion");
  if (!user || user.tokenVersion !== payload.tokenVersion) {
    const error = new Error("Authentication token is no longer valid.");
    error.statusCode = 401;
    throw error;
  }
  return user;
}

const optionalAuthenticate = asyncHandler(async (req, res, next) => {
  const authorization = req.get("authorization");
  if (!authorization) return next();
  if (!authorization.startsWith("Bearer ")) {
    const error = new Error("Invalid authorization header.");
    error.statusCode = 401;
    throw error;
  }

  req.user = await getAuthenticatedUser(authorization.slice(7).trim());
  next();
});

const authenticate = asyncHandler(async (req, res, next) => {
  const authorization = req.get("authorization");
  if (!authorization || !authorization.startsWith("Bearer ")) {
    const error = new Error("Authentication is required.");
    error.statusCode = 401;
    throw error;
  }

  const token = authorization.slice(7).trim();
  if (!token) {
    const error = new Error("Authentication is required.");
    error.statusCode = 401;
    throw error;
  }

  req.user = await getAuthenticatedUser(token);
  next();
});

function authorize(...roles) {
  return (req, res, next) => {
    if (!req.user || !roles.includes(req.user.role)) {
      return res.status(403).json({ success: false, message: "You do not have permission to perform this action." });
    }
    return next();
  };
}

module.exports = { authenticate, optionalAuthenticate, authorize, getAuthenticatedUser };
