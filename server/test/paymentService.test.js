const assert = require("node:assert/strict");
const { test } = require("node:test");
const Event = require("../models/Event");
const Registration = require("../models/Registration");
const emailService = require("../services/emailService");

const emailCalls = [];
emailService.sendRegistrationConfirmation = async (registrationId) => {
  emailCalls.push(registrationId);
};
const { completeCheckoutSession, expireCheckoutSession } = require("../services/paymentService");

function query(value) {
  return {
    select: () => Promise.resolve(value),
    then: (resolve, reject) => Promise.resolve(value).then(resolve, reject),
  };
}

function mockModelMethod(t, model, method, implementation) {
  const original = model[method];
  model[method] = implementation;
  t.after(() => {
    model[method] = original;
  });
}

function makeRegistration(overrides) {
  return {
    _id: "507f1f77bcf86cd799439011",
    id: "507f1f77bcf86cd799439011",
    event: "507f1f77bcf86cd799439012",
    student: "507f1f77bcf86cd799439013",
    status: "pending",
    paymentAmountMinor: 1500,
    paymentCurrency: "inr",
    checkoutSessionId: "cs_test_registration",
    ...overrides,
  };
}

function makeSession(overrides) {
  return {
    id: "cs_test_registration",
    mode: "payment",
    payment_status: "paid",
    amount_total: 1500,
    currency: "inr",
    payment_intent: "pi_test_registration",
    metadata: {
      registrationId: "507f1f77bcf86cd799439011",
      eventId: "507f1f77bcf86cd799439012",
      studentId: "507f1f77bcf86cd799439013",
    },
    ...overrides,
  };
}

test("confirms verified checkout payments and recovers a session-save race", async (t) => {
  emailCalls.length = 0;
  let registration = makeRegistration();
  const updates = [];

  mockModelMethod(t, Registration, "findOne", () => query(registration));
  mockModelMethod(t, Registration, "findOneAndUpdate", (filter, update) => {
    updates.push({ filter, update });
    registration = { ...registration, ...update.$set };
    return query(registration);
  });

  const confirmed = await completeCheckoutSession(makeSession());
  assert.equal(confirmed.status, "confirmed");
  assert.equal(confirmed.paymentStatus, "paid");
  assert.ok(confirmed.confirmedAt instanceof Date);
  assert.equal(confirmed.stripePaymentIntentId, "pi_test_registration");
  assert.deepEqual(emailCalls, [registration._id]);

  registration = makeRegistration({ checkoutSessionId: undefined });
  let lookupCount = 0;
  mockModelMethod(t, Registration, "findOne", () => {
    lookupCount += 1;
    return query(lookupCount === 1 ? null : registration);
  });
  const recovered = await completeCheckoutSession(makeSession());
  assert.equal(recovered.status, "confirmed");
  assert.equal(registration.checkoutSessionId, "cs_test_registration");
  assert.equal(updates.length, 3);
});

test("rejects a paid checkout whose amount does not match the registration", async (t) => {
  emailCalls.length = 0;
  const registration = makeRegistration();
  mockModelMethod(t, Registration, "findOne", () => query(registration));
  mockModelMethod(t, Registration, "findOneAndUpdate", () => {
    throw new Error("A mismatched checkout must not be confirmed.");
  });

  await assert.rejects(
    completeCheckoutSession(makeSession({ amount_total: 1501 })),
    (error) => error.statusCode === 500 && /amount does not match/.test(error.message)
  );
  assert.equal(emailCalls.length, 0);
});

test("releases capacity once for an expired pending checkout", async (t) => {
  const registration = makeRegistration();
  let deleted = false;
  let capacityReleased = 0;

  mockModelMethod(t, Registration, "findOne", () => query(registration));
  mockModelMethod(t, Registration, "findOneAndDelete", async (filter) => {
    assert.equal(filter.checkoutSessionId, registration.checkoutSessionId);
    if (deleted) return null;
    deleted = true;
    return registration;
  });
  mockModelMethod(t, Event, "updateOne", async () => {
    capacityReleased += 1;
    return { modifiedCount: 1 };
  });

  assert.equal(await expireCheckoutSession({ id: registration.checkoutSessionId }), true);
  assert.equal(await expireCheckoutSession({ id: registration.checkoutSessionId }), false);
  assert.equal(capacityReleased, 1);
});
