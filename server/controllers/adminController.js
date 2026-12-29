const User = require("../models/User");
const Event = require("../models/Event");
const Registration = require("../models/Registration");
const { disconnectUserSockets } = require("../services/chatSocket");

function fail(statusCode, message) {
  const error = new Error(message);
  error.statusCode = statusCode;
  return error;
}

async function listUsers(req, res) {
  const { role, search } = req.query;
  const filter = {};
  if (role) {
    if (!["student", "organizer", "admin"].includes(role)) throw fail(400, "Invalid user role filter.");
    filter.role = role;
  }
  if (typeof search === "string" && search.trim()) {
    const escaped = search.trim().replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    filter.$or = [
      { name: { $regex: escaped, $options: "i" } },
      { email: { $regex: escaped, $options: "i" } },
    ];
  }
  const users = await User.find(filter).sort({ createdAt: -1 }).limit(200);
  return res.status(200).json({ success: true, data: { users } });
}

async function updateUserRole(req, res) {
  const { role } = req.body;
  if (!["student", "organizer"].includes(role)) {
    throw fail(400, "Role must be student or organizer. Admin roles can only be bootstrapped directly.");
  }
  if (req.params.userId === req.user.id) {
    throw fail(400, "You cannot change your own role.");
  }
  const user = await User.findByIdAndUpdate(
    req.params.userId,
    { $set: { role }, $inc: { tokenVersion: 1 } },
    { new: true, runValidators: true }
  );
  if (!user) throw fail(404, "User not found.");
  disconnectUserSockets(req.app.get("io"), user.id);
  return res.status(200).json({ success: true, data: { user } });
}

async function getDashboard(req, res) {
  const [users, events, registrations] = await Promise.all([
    User.countDocuments(),
    Event.countDocuments(),
    Registration.countDocuments({
      $or: [{ status: "confirmed" }, { status: { $exists: false } }],
    }),
  ]);
  return res.status(200).json({ success: true, data: { users, events, registrations } });
}

module.exports = { listUsers, updateUserRole, getDashboard };
