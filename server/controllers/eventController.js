const Event = require("../models/Event");
const Registration = require("../models/Registration");
const User = require("../models/User");
const { reserveRoom, releaseEventRoom } = require("../services/roomBookingService");
const { removePhotoAsset, removeEventMediaAsset } = require("../services/eventPhotoStorage");

function fail(statusCode, message) {
  const error = new Error(message);
  error.statusCode = statusCode;
  return error;
}

function canManage(event, user) {
  return user.role === "admin" || event.organizer.equals(user._id);
}

async function listEvents(req, res) {
  const { search, category, from, to, page = "1", limit = "20" } = req.query;
  const pageNumber = Number(page);
  const pageSize = Number(limit);
  if (!Number.isInteger(pageNumber) || pageNumber < 1 ||
      !Number.isInteger(pageSize) || pageSize < 1 || pageSize > 100) {
    throw fail(400, "Page must be positive and limit must be between 1 and 100.");
  }

  const filter = { status: "published" };
  if (typeof category === "string" && category.trim()) filter.category = category.trim();
  if (typeof search === "string" && search.trim()) {
    const escaped = search.trim().replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    filter.$or = [
      { title: { $regex: escaped, $options: "i" } },
      { description: { $regex: escaped, $options: "i" } },
      { category: { $regex: escaped, $options: "i" } },
    ];
  }
  if (from || to) {
    filter.startAt = {};
    if (from) {
      const date = new Date(from);
      if (Number.isNaN(date.getTime())) throw fail(400, "Invalid 'from' date.");
      filter.startAt.$gte = date;
    }
    if (to) {
      const date = new Date(to);
      if (Number.isNaN(date.getTime())) throw fail(400, "Invalid 'to' date.");
      filter.startAt.$lte = date;
    }
  }

  const [events, total] = await Promise.all([
    Event.find(filter).populate("organizer", "name department")
      .populate("room", "name roomNumber building capacity facilities")
      .sort({ startAt: 1 }).skip((pageNumber - 1) * pageSize).limit(pageSize),
    Event.countDocuments(filter),
  ]);
  return res.status(200).json({
    success: true,
    data: { events, pagination: { page: pageNumber, limit: pageSize, total, pages: Math.ceil(total / pageSize) } },
  });
}

async function getEvent(req, res) {
  const event = await Event.findById(req.params.eventId)
    .populate("organizer", "name department")
    .populate("room", "name roomNumber building capacity facilities");
  if (!event) throw fail(404, "Event not found.");
  const isOwner = req.user && (req.user.role === "admin" || event.organizer.id === req.user.id);
  if (event.status !== "published" && !isOwner) throw fail(404, "Event not found.");
  return res.status(200).json({ success: true, data: { event } });
}

async function listManagedEvents(req, res) {
  const filter = req.user.role === "admin" ? {} : { organizer: req.user._id };
  const events = await Event.find(filter)
    .populate("room", "name roomNumber building capacity facilities")
    .sort({ createdAt: -1 });
  return res.status(200).json({ success: true, data: { events } });
}

async function createEvent(req, res) {
  const startAt = new Date(req.body.startAt);
  if (Number.isNaN(startAt.getTime()) || startAt <= new Date()) {
    throw fail(400, "Event start time must be a valid future date.");
  }
  let organizerId = req.user._id;
  if (Object.prototype.hasOwnProperty.call(req.body, "organizerId")) {
    if (req.user.role !== "admin") {
      throw fail(403, "Only admins can assign an event to another organizer.");
    }
    if (typeof req.body.organizerId !== "string" || !/^[a-f\d]{24}$/i.test(req.body.organizerId)) {
      throw fail(400, "organizerId must be a valid user ID.");
    }
    const organizer = await User.findById(req.body.organizerId);
    if (!organizer || !["organizer", "admin"].includes(organizer.role)) {
      throw fail(400, "The assigned event owner must have an organizer or admin role.");
    }
    organizerId = organizer._id;
  }
  const eventData = { ...req.body };
  delete eventData.organizerId;
  delete eventData.media;
  delete eventData.room;
  const event = await Event.create({
    ...eventData,
    startAt,
    status: "draft",
    organizer: organizerId,
  });
  return res.status(201).json({ success: true, data: { event } });
}


async function updateEvent(req, res) {
  const event = await Event.findById(req.params.eventId);
  if (!event) throw fail(404, "Event not found.");
  if (!canManage(event, req.user)) throw fail(403, "You can only manage your own events.");
  if (req.body.status === "cancelled" && event.status !== "cancelled") {
    const pendingPayment = await Registration.exists({ event: event._id, status: "pending" });
    if (pendingPayment) {
      throw fail(409, "Wait for pending Stripe checkouts to complete or expire before cancelling this event.");
    }
  }

  const previous = {
    startAt: event.startAt,
    endAt: event.endAt,
    capacity: event.capacity,
    status: event.status,
    roomId: event.room ? String(event.room) : null,
  };
  const allowedFields = [
    "title", "description", "category", "location", "startAt", "endAt",
    "registrationDeadline", "capacity", "registrationFeeAmount", "registrationCurrency", "faqs", "status",
  ];
  for (const field of allowedFields) {
    if (Object.prototype.hasOwnProperty.call(req.body, field)) event[field] = req.body[field];
  }
  if (req.body.status === "published") {
    const now = new Date();
    if (event.startAt <= now) throw fail(400, "An event must start in the future before it can be published.");
    if (event.registrationDeadline <= now) throw fail(400, "Registration deadline must be in the future before publishing.");
  }
  if (event.registeredCount > event.capacity) {
    throw fail(409, "Capacity cannot be lower than the current registration count.");
  }
  await event.validate();
  const hasRoom = Boolean(previous.roomId);
  const shouldReserveRoom = hasRoom && event.status !== "cancelled";
  if (shouldReserveRoom &&
      (event.startAt.getTime() !== previous.startAt.getTime() ||
       event.endAt.getTime() !== previous.endAt.getTime() ||
       event.capacity !== previous.capacity ||
       previous.status === "cancelled")) {
    const room = await reserveRoom(previous.roomId, event._id, event.startAt, event.endAt, event.capacity);
    if (!room) {
      throw fail(409, "The event changes conflict with the room schedule or exceed the room capacity.");
    }
  }
  try {
    await event.save();
  } catch (error) {
    if (shouldReserveRoom &&
        (event.startAt.getTime() !== previous.startAt.getTime() ||
         event.endAt.getTime() !== previous.endAt.getTime() ||
         event.capacity !== previous.capacity ||
         previous.status === "cancelled")) {
      await reserveRoom(previous.roomId, event._id, previous.startAt, previous.endAt, previous.capacity);
    }
    throw error;
  }
  if (hasRoom && event.status === "cancelled" && previous.status !== "cancelled") {
    await releaseEventRoom(event._id, previous.roomId);
  }
  return res.status(200).json({ success: true, data: { event } });
}

async function deleteEvent(req, res) {
  const event = await Event.findById(req.params.eventId);
  if (!event) throw fail(404, "Event not found.");
  if (!canManage(event, req.user)) throw fail(403, "You can only manage your own events.");
  if (event.registeredCount > 0 || await Registration.exists({ event: event._id })) {
    throw fail(409, "Events with registrations cannot be deleted. Cancel the event instead.");
  }
  const deletedEvent = await Event.findOneAndDelete({ _id: event._id, registeredCount: 0 });
  if (!deletedEvent) {
    throw fail(409, "Event changed while being deleted. Refresh and try again.");
  }
  if (deletedEvent.room) await releaseEventRoom(deletedEvent._id, String(deletedEvent.room));
  let cleanupFailed = false;
  try {
    await removePhotoAsset(deletedEvent.photo);
  } catch (error) {
    console.error("Could not remove deleted event photo from storage:", error);
    cleanupFailed = true;
  }
  for (const media of deletedEvent.media || []) {
    try {
      await removeEventMediaAsset(media);
    } catch (error) {
      console.error("Could not remove deleted event media from storage:", error);
      cleanupFailed = true;
    }
  }
  return res.status(200).json({
    success: true,
    message: "Event deleted.",
    ...(cleanupFailed ? { warning: "Event was deleted, but one or more stored media assets could not be removed." } : {}),
  });
}

module.exports = { listEvents, getEvent, listManagedEvents, createEvent, updateEvent, deleteEvent };
