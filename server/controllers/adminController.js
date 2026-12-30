const User = require("../models/User");
const Event = require("../models/Event");
const Registration = require("../models/Registration");
const WebsiteTraffic = require("../models/WebsiteTraffic");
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
  const now = new Date();
  const startOfWindow = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() - 29));
  const startDate = startOfWindow.toISOString().slice(0, 10);
  const [
    users,
    students,
    organizers,
    admins,
    events,
    draftEvents,
    publishedEvents,
    cancelledEvents,
    completedEvents,
    registrations,
    totalTraffic,
    recentTraffic,
  ] = await Promise.all([
    User.countDocuments(),
    User.countDocuments({ role: "student" }),
    User.countDocuments({ role: "organizer" }),
    User.countDocuments({ role: "admin" }),
    Event.countDocuments(),
    Event.countDocuments({ status: "draft" }),
    Event.countDocuments({ status: "published" }),
    Event.countDocuments({ status: "cancelled" }),
    Event.countDocuments({ status: "published", endAt: { $lte: now } }),
    Registration.countDocuments({
      $or: [{ status: "confirmed" }, { status: { $exists: false } }],
    }),
    WebsiteTraffic.aggregate([
      { $group: { _id: null, requests: { $sum: "$requests" } } },
    ]),
    WebsiteTraffic.find({ date: { $gte: startDate } }).select("date requests -_id").sort({ date: 1 }).lean(),
  ]);

  const trafficByDate = new Map(recentTraffic.map((entry) => [entry.date, entry.requests]));
  const dailyTraffic = [];
  for (let day = 0; day < 30; day += 1) {
    const date = new Date(startOfWindow);
    date.setUTCDate(date.getUTCDate() + day);
    const dateKey = date.toISOString().slice(0, 10);
    dailyTraffic.push({ date: dateKey, requests: trafficByDate.get(dateKey) || 0 });
  }
  const totalRequests = totalTraffic[0] ? totalTraffic[0].requests : 0;
  const last30DaysRequests = dailyTraffic.reduce((sum, day) => sum + day.requests, 0);

  return res.status(200).json({
    success: true,
    data: {
      users,
      usersByRole: { students, organizers, admins },
      events,
      eventsByStatus: { draft: draftEvents, published: publishedEvents, cancelled: cancelledEvents },
      completedEvents,
      registrations,
      traffic: { totalRequests, last30DaysRequests, daily: dailyTraffic },
    },
  });
}

module.exports = { listUsers, updateUserRole, getDashboard };
