const Room = require("../models/Room");

async function reserveRoom(roomId, eventId, startAt, endAt, requiredCapacity) {
  const filter = {
    _id: roomId,
    isActive: true,
    bookings: {
      $not: {
        $elemMatch: {
          event: { $ne: eventId },
          startAt: { $lt: endAt },
          endAt: { $gt: startAt },
        },
      },
    },
  };
  if (requiredCapacity !== undefined) filter.capacity = { $gte: requiredCapacity };

  return Room.findOneAndUpdate(filter, [{
    $set: {
      bookings: {
        $concatArrays: [
          {
            $filter: {
              input: { $ifNull: ["$bookings", []] },
              as: "booking",
              cond: { $ne: ["$$booking.event", eventId] },
            },
          },
          [{ event: eventId, startAt, endAt, eventCapacity: requiredCapacity }],
        ],
      },
    },
  }], { returnDocument: "after" });
}

async function releaseEventRoom(eventId, roomId) {
  const filter = roomId ? { _id: roomId } : {};
  await Room.updateMany(filter, { $pull: { bookings: { event: eventId } } });
}

module.exports = { reserveRoom, releaseEventRoom };
