const assert = require("node:assert/strict");
const { test } = require("node:test");
const Event = require("../models/Event");
const Registration = require("../models/Registration");
const { cancelRegistration } = require("../controllers/registrationController");
const { updateEvent } = require("../controllers/eventController");

function mockModelMethod(t, model, method, implementation) {
  const original = model[method];
  model[method] = implementation;
  t.after(() => {
    model[method] = original;
  });
}

test("does not delete a paid registration without processing a refund", async (t) => {
  let capacityChanged = false;
  mockModelMethod(t, Registration, "findOneAndDelete", async (filter) => {
    assert.equal(filter.paymentStatus.$ne, "paid");
    return null;
  });
  mockModelMethod(t, Registration, "exists", async (filter) =>
    filter.paymentStatus === "paid"
  );
  mockModelMethod(t, Event, "updateOne", async () => {
    capacityChanged = true;
    return { modifiedCount: 1 };
  });

  await assert.rejects(
    cancelRegistration({
      params: { registrationId: "507f1f77bcf86cd799439011" },
      user: { _id: "507f1f77bcf86cd799439013" },
    }, {}),
    (error) => error.statusCode === 409 && /Contact the event organizer/.test(error.message)
  );
  assert.equal(capacityChanged, false);
});

test("does not cancel an event while paid checkouts are pending", async (t) => {
  let eventSaved = false;
  const event = {
    _id: "507f1f77bcf86cd799439012",
    organizer: { equals: (userId) => userId === "507f1f77bcf86cd799439013" },
    status: "published",
    registeredCount: 1,
    capacity: 100,
    save: async () => {
      eventSaved = true;
    },
  };
  mockModelMethod(t, Event, "findById", async () => event);
  mockModelMethod(t, Registration, "exists", async () => true);

  await assert.rejects(
    updateEvent({
      params: { eventId: event._id },
      body: { status: "cancelled" },
      user: { _id: "507f1f77bcf86cd799439013", role: "organizer" },
    }, {}),
    (error) => error.statusCode === 409 && /pending Stripe checkouts/.test(error.message)
  );
  assert.equal(eventSaved, false);
});
