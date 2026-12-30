const Event = require("../models/Event");
const Room = require("../models/Room");
const { reserveRoom, releaseEventRoom } = require("../services/roomBookingService");

function fail(statusCode, message) {
  const error = new Error(message);
  error.statusCode = statusCode;
  return error;
}

function parseDate(value, label) {
  if (typeof value !== "string" || !value.trim()) throw fail(400, `${label} is required.`);
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) throw fail(400, `${label} must be a valid date.`);
  return date;
}

function canManage(event, user) {
  return user.role === "admin" || event.organizer.equals(user._id);
}

function validateRoomInput(body, partial = false) {
  const fields = ["name", "roomNumber", "building", "capacity", "facilities", "isActive"];
  const unknownFields = Object.keys(body).filter((field) => !fields.includes(field));
  if (unknownFields.length) throw fail(400, `Unsupported room fields: ${unknownFields.join(", ")}.`);
  if (!partial && ["name", "roomNumber", "building", "capacity"].some((field) => body[field] === undefined)) {
    throw fail(400, "name, roomNumber, building, and capacity are required.");
  }
  if (body.facilities !== undefined &&
      (!Array.isArray(body.facilities) || body.facilities.length > 30 ||
       body.facilities.some((facility) => typeof facility !== "string" || !facility.trim()))) {
    throw fail(400, "facilities must be an array of up to 30 non-empty strings.");
  }
  if (body.capacity !== undefined && (!Number.isInteger(body.capacity) || body.capacity < 1 || body.capacity > 10000)) {
    throw fail(400, "capacity must be a whole number between 1 and 10000.");
  }
  if (body.isActive !== undefined && typeof body.isActive !== "boolean") {
    throw fail(400, "isActive must be a boolean.");
  }
}

async function getAvailability(req, res) {
  const startAt = parseDate(req.query.startAt, "startAt");
  const endAt = parseDate(req.query.endAt, "endAt");
  if (endAt <= startAt) throw fail(400, "endAt must be later than startAt.");

  const rooms = await Room.find({ isActive: true }).select("name roomNumber building capacity facilities bookings").lean();
  const bookedByRoom = new Map();
  const eventIds = new Set();
  for (const room of rooms) {
    const overlaps = room.bookings.filter((booking) => (
      booking.startAt < endAt && booking.endAt > startAt
    ));
    if (overlaps.length) {
      bookedByRoom.set(String(room._id), overlaps);
      overlaps.forEach((booking) => eventIds.add(String(booking.event)));
    }
  }

  const events = await Event.find({ _id: { $in: [...eventIds] } }).select("title").lean();
  const titlesById = new Map(events.map((event) => [String(event._id), event.title]));
  const availableRooms = [];
  const bookedRooms = [];
  for (const room of rooms) {
    const roomDetails = {
      id: room._id,
      name: room.name,
      roomNumber: room.roomNumber,
      building: room.building,
      capacity: room.capacity,
      facilities: room.facilities,
    };
    const conflicts = bookedByRoom.get(String(room._id));
    if (!conflicts) {
      availableRooms.push(roomDetails);
      continue;
    }
    bookedRooms.push({
      ...roomDetails,
      bookings: conflicts.map((booking) => ({
        eventId: booking.event,
        eventTitle: titlesById.get(String(booking.event)) || "Event",
        startAt: booking.startAt,
        endAt: booking.endAt,
      })),
    });
  }

  return res.status(200).json({
    success: true,
    data: { startAt, endAt, availableRooms, bookedRooms },
  });
}

async function assignRoom(req, res) {
  const event = await Event.findById(req.params.eventId);
  if (!event) throw fail(404, "Event not found.");
  if (!canManage(event, req.user)) throw fail(403, "You can only book rooms for your own events.");
  if (event.status === "cancelled") throw fail(409, "A room cannot be booked for a cancelled event.");
  if (event.startAt <= new Date()) throw fail(409, "A room can only be booked before the event starts.");
  const { roomId } = req.body;
  if (typeof roomId !== "string" || !/^[a-f\d]{24}$/i.test(roomId)) {
    throw fail(400, "roomId must be a valid room ID.");
  }

  const oldRoomId = event.room ? String(event.room) : null;
  const reservedRoom = await reserveRoom(roomId, event._id, event.startAt, event.endAt, event.capacity);
  if (!reservedRoom) {
    const roomExists = await Room.exists({ _id: roomId, isActive: true });
    if (!roomExists) throw fail(404, "Active room not found.");
    const room = await Room.findById(roomId).select("capacity");
    if (room && room.capacity < event.capacity) {
      throw fail(409, "Room capacity is lower than the event's registration capacity.");
    }
    throw fail(409, "Room is already booked for some or all of this event time.");
  }

  event.room = reservedRoom._id;
  try {
    await event.save();
  } catch (error) {
    if (oldRoomId !== roomId) {
      await releaseEventRoom(event._id, roomId);
    } else {
      await reserveRoom(oldRoomId, event._id, event.startAt, event.endAt, event.capacity);
    }
    throw error;
  }

  if (oldRoomId && oldRoomId !== roomId) await releaseEventRoom(event._id, oldRoomId);
  await event.populate("room", "name roomNumber building capacity facilities");
  return res.status(200).json({ success: true, data: { event } });
}

async function unassignRoom(req, res) {
  const event = await Event.findById(req.params.eventId);
  if (!event) throw fail(404, "Event not found.");
  if (!canManage(event, req.user)) throw fail(403, "You can only manage rooms for your own events.");
  if (!event.room) throw fail(404, "This event has no booked room.");

  const previousRoomId = String(event.room);
  event.room = null;
  await event.save();
  await releaseEventRoom(event._id, previousRoomId);
  return res.status(200).json({ success: true, message: "Room booking removed." });
}

async function listRooms(req, res) {
  const rooms = await Room.find().select("-bookings").sort({ building: 1, roomNumber: 1 });
  return res.status(200).json({ success: true, data: { rooms } });
}

async function createRoom(req, res) {
  validateRoomInput(req.body);
  const room = await Room.create(req.body);
  return res.status(201).json({ success: true, data: { room } });
}

async function updateRoom(req, res) {
  validateRoomInput(req.body, true);
  const room = await Room.findById(req.params.roomId);
  if (!room) throw fail(404, "Room not found.");
  const bookingConditions = [];
  if (req.body.capacity !== undefined) {
    bookingConditions.push({
      bookings: {
        $not: {
          $elemMatch: { eventCapacity: { $gt: req.body.capacity }, endAt: { $gt: new Date() } },
        },
      },
    });
  }
  if (req.body.isActive === false) {
    bookingConditions.push({
      bookings: { $not: { $elemMatch: { endAt: { $gt: new Date() } } } },
    });
  }
  const filter = { _id: room._id };
  if (bookingConditions.length) filter.$and = bookingConditions;
  const updatedRoom = await Room.findOneAndUpdate(filter, { $set: req.body }, {
    returnDocument: "after",
    runValidators: true,
  });
  if (!updatedRoom) {
    throw fail(409, "Room changes conflict with an existing booking or its capacity.");
  }
  return res.status(200).json({ success: true, data: { room: updatedRoom } });
}

async function deactivateRoom(req, res) {
  const room = await Room.findOneAndUpdate({
    _id: req.params.roomId,
    bookings: { $not: { $elemMatch: { endAt: { $gt: new Date() } } } },
  }, { $set: { isActive: false } }, { returnDocument: "after" });
  if (!room) {
    if (!await Room.exists({ _id: req.params.roomId })) throw fail(404, "Room not found.");
    throw fail(409, "A room with upcoming or ongoing event bookings cannot be deactivated.");
  }
  return res.status(200).json({ success: true, message: "Room deactivated." });
}

module.exports = {
  getAvailability,
  assignRoom,
  unassignRoom,
  listRooms,
  createRoom,
  updateRoom,
  deactivateRoom,
};
