const assert = require("node:assert/strict");
const { test } = require("node:test");
const Event = require("../models/Event");
const Registration = require("../models/Registration");
const stripeService = require("../services/stripeService");
const emailService = require("../services/emailService");

const originalCreateCheckoutSession = stripeService.createCheckoutSession;
const originalSendRegistrationConfirmation = emailService.sendRegistrationConfirmation;
const checkoutCalls = [];
const emailCalls = [];
stripeService.createCheckoutSession = async ({ registration, event, user }) => {
  checkoutCalls.push({ registration, event, user });
  return { id: "cs_test_registration", url: "https://checkout.stripe.test/session" };
};
emailService.sendRegistrationConfirmation = async (registrationId) => {
  emailCalls.push(registrationId);
};
const { registerForEvent } = require("../controllers/registrationController");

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

test("confirms free registrations but leaves paid registrations pending", async (t) => {
  checkoutCalls.length = 0;
  emailCalls.length = 0;
  let feeAmount = 0;
  const event = {
    _id: "507f1f77bcf86cd799439012",
    id: "507f1f77bcf86cd799439012",
    title: "Campus Showcase",
    description: "A college event.",
    startAt: new Date(Date.now() + 48 * 60 * 60 * 1000),
    endAt: new Date(Date.now() + 49 * 60 * 60 * 1000),
    registrationDeadline: new Date(Date.now() + 60 * 60 * 1000),
    registrationFeeAmount: 0,
    registrationCurrency: "inr",
  };
  let registrationInput;
  const registration = {
    _id: "507f1f77bcf86cd799439011",
    id: "507f1f77bcf86cd799439011",
    async populate() {
      return this;
    },
  };

  mockModelMethod(t, Event, "findOne", async () => {
    event.registrationFeeAmount = feeAmount;
    return event;
  });
  mockModelMethod(t, Event, "findOneAndUpdate", async () => event);
  mockModelMethod(t, Registration, "findOne", () => ({
    select: async () => null,
  }));
  mockModelMethod(t, Registration, "create", async (input) => {
    registrationInput = input;
    registration.status = input.status;
    return registration;
  });
  mockModelMethod(t, Registration, "findOneAndUpdate", async (_filter, update) => ({
    ...registration,
    ...update.$set,
  }));

  const req = {
    params: { eventId: event.id },
    user: {
      _id: "507f1f77bcf86cd799439013",
      id: "507f1f77bcf86cd799439013",
      email: "student@example.edu",
    },
  };

  const freeResponse = makeResponse();
  await registerForEvent(req, freeResponse);
  assert.equal(freeResponse.statusCode, 201);
  assert.equal(registrationInput.status, "confirmed");
  assert.equal(registrationInput.paymentStatus, "not_required");
  assert.equal(
    registrationInput.eventReminderScheduledFor.getTime(),
    event.startAt.getTime() - 24 * 60 * 60 * 1000
  );
  assert.equal(emailCalls.length, 1);
  assert.equal(checkoutCalls.length, 0);

  feeAmount = 1500;
  const paidResponse = makeResponse();
  await registerForEvent(req, paidResponse);
  assert.equal(paidResponse.statusCode, 201);
  assert.equal(registrationInput.status, "pending");
  assert.equal(registrationInput.paymentStatus, "unpaid");
  assert.equal(paidResponse.body.data.paymentRequired, true);
  assert.equal(paidResponse.body.data.checkoutUrl, "https://checkout.stripe.test/session");
  assert.equal(emailCalls.length, 1);
  assert.equal(checkoutCalls.length, 1);

  t.after(() => {
    stripeService.createCheckoutSession = originalCreateCheckoutSession;
    emailService.sendRegistrationConfirmation = originalSendRegistrationConfirmation;
  });
});
