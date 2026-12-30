const assert = require("node:assert/strict");
const { test } = require("node:test");
const Event = require("../models/Event");
const Room = require("../models/Room");
const roomController = require("../controllers/roomController");
const roomBookingService = require("../services/roomBookingService");

function mockModelMethod(t, model, method, implementation) {
  const original = model[method];
  model[method] = implementation;
  t.after(() => {
    model[method] = original;
  });
}

function makeResponse() {
  return {
    statusCode: null,
    body: null,
    status(statusCode) {
      this.statusCode = statusCode;
      return this;
    },
    json(body) {
      this.body = body;
      return this;
    },
  };
}

const eventId = "507f1f77bcf86cd799439012";
const roomId = "507f1f77bcf86cd799439013";
const ownerId = "507f1f77bcf86cd799439014";
const organizer = { _id: ownerId, role: "organizer" };

function makeEvent(overrides = {}) {
  return {
    _id: eventId,
    id: eventId,
    organizer: { equals: (userId) => userId === ownerId },
    room: null,
    status: "draft",
    startAt: new Date(Date.now() + 60 * 60 * 1000),
    endAt: new Date(Date.now() + 2 * 60 * 60 * 1000),
    capacity: 25,
    save: async () => {},
    populate: async () => {},
    ...overrides,
  };
}

test("reserves a room atomically only when capacity is sufficient and time does not overlap", async (t) => {
  let captured;
  mockModelMethod(t, Room, "findOneAndUpdate", async (...args) => {
    captured = args;
    return { _id: roomId };
  });
  const startAt = new Date("2026-12-31T10:00:00.000Z");
  const endAt = new Date("2026-12-31T11:00:00.000Z");

  await roomBookingService.reserveRoom(roomId, eventId, startAt, endAt, 20);

  assert.equal(captured[0]._id, roomId);
  assert.equal(captured[0].isActive, true);
  assert.deepEqual(captured[0].capacity, { $gte: 20 });
  assert.equal(captured[0].bookings.$not.$elemMatch.startAt.$lt, endAt);
  assert.equal(captured[0].bookings.$not.$elemMatch.endAt.$gt, startAt);
  assert.deepEqual(captured[1][0].$set.bookings.$concatArrays[1], [
    { event: eventId, startAt, endAt, eventCapacity: 20 },
  ]);
  assert.deepEqual(captured[1][0].$set.bookings.$concatArrays[0].$filter.cond, {
    $ne: ["$$booking.event", eventId],
  });
  assert.equal(captured[2].returnDocument, "after");
});

test("returns available and booked rooms for a requested time interval", async (t) => {
  const startAt = new Date("2026-12-31T10:00:00.000Z");
  const endAt = new Date("2026-12-31T12:00:00.000Z");
  const otherEventId = "507f1f77bcf86cd799439015";
  mockModelMethod(t, Room, "find", () => ({
    select() {
      return {
        lean: async () => [
          {
            _id: roomId,
            name: "Lecture Hall",
            roomNumber: "LH-1",
            building: "Main",
            capacity: 100,
            facilities: ["Projector"],
            bookings: [{ event: otherEventId, startAt: new Date("2026-12-31T11:00:00.000Z"), endAt }],
          },
          {
            _id: "507f1f77bcf86cd799439016",
            name: "Seminar Room",
            roomNumber: "SR-2",
            building: "North",
            capacity: 30,
            facilities: [],
            bookings: [],
          },
        ],
      };
    },
  }));
  mockModelMethod(t, Event, "find", (filter) => ({
    select() {
      return {
        lean: async () => {
          assert.deepEqual(filter._id.$in, [otherEventId]);
          return [{ _id: otherEventId, title: "Guest Lecture" }];
        },
      };
    },
  }));
  const response = makeResponse();

  await roomController.getAvailability({
    query: { startAt: startAt.toISOString(), endAt: endAt.toISOString() },
  }, response);

  assert.equal(response.statusCode, 200);
  assert.equal(response.body.data.availableRooms.length, 1);
  assert.equal(response.body.data.availableRooms[0].roomNumber, "SR-2");
  assert.equal(response.body.data.bookedRooms.length, 1);
  assert.equal(response.body.data.bookedRooms[0].bookings[0].eventTitle, "Guest Lecture");
});

test("assigns an available room to its organizer's event and persists the relation", async (t) => {
  const event = makeEvent();
  mockModelMethod(t, Event, "findById", async () => event);
  let reservation;
  mockModelMethod(t, Room, "findOneAndUpdate", async (filter, update, options) => {
    reservation = { filter, update, options };
    return { _id: roomId };
  });
  let saveCalls = 0;
  event.save = async () => { saveCalls += 1; };
  let populatedPath;
  event.populate = async (path) => { populatedPath = path; };
  const response = makeResponse();

  await roomController.assignRoom({
    params: { eventId },
    body: { roomId },
    user: organizer,
  }, response);

  assert.equal(reservation.filter._id, roomId);
  assert.deepEqual(reservation.update[0].$set.bookings.$concatArrays[1][0], {
    event: eventId,
    startAt: event.startAt,
    endAt: event.endAt,
    eventCapacity: event.capacity,
  });
  assert.deepEqual(reservation.filter.capacity, { $gte: event.capacity });
  assert.equal(String(event.room), roomId);
  assert.equal(saveCalls, 1);
  assert.equal(populatedPath, "room");
  assert.equal(response.statusCode, 200);
});

test("rejects a room booking requested by a different organizer", async (t) => {
  const event = makeEvent();
  mockModelMethod(t, Event, "findById", async () => event);
  let reservationAttempted = false;
  mockModelMethod(t, Room, "findOneAndUpdate", async () => {
    reservationAttempted = true;
    return { _id: roomId };
  });

  await assert.rejects(
    roomController.assignRoom({
      params: { eventId },
      body: { roomId },
      user: { _id: "507f1f77bcf86cd799439017", role: "organizer" },
    }, makeResponse()),
    (error) => error.statusCode === 403
  );
  assert.equal(reservationAttempted, false);
});
