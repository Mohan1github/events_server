const mongoose = require("mongoose");
const Event = require("../models/Event");
const Registration = require("../models/Registration");
const { sendRegistrationConfirmation } = require("./emailService");

function isObjectId(value) {
  return typeof value === "string" && /^[a-f\d]{24}$/i.test(value);
}

function paymentError(message) {
  const error = new Error(message);
  error.statusCode = 500;
  return error;
}

async function completeCheckoutSession(session) {
  if (!session || session.payment_status !== "paid") return null;
  const metadata = session.metadata || {};
  if (session.mode !== "payment" ||
      !isObjectId(metadata.registrationId) || !isObjectId(metadata.eventId) ||
      !isObjectId(metadata.studentId)) {
    throw paymentError(`Paid checkout session has invalid payment mode or registration metadata: ${session.id}`);
  }

  let registration = await Registration.findOne({
    _id: metadata.registrationId,
    event: metadata.eventId,
    student: metadata.studentId,
    checkoutSessionId: session.id,
  }).select("+checkoutSessionId");
  if (!registration) {
    registration = await Registration.findOneAndUpdate({
      _id: metadata.registrationId,
      event: metadata.eventId,
      student: metadata.studentId,
      status: "pending",
      $or: [{ checkoutSessionId: { $exists: false } }, { checkoutSessionId: null }],
    }, {
      $set: { checkoutSessionId: session.id },
    }, { new: true }).select("+checkoutSessionId");
  }
  if (!registration) {
    throw paymentError(`Paid checkout session does not match a pending registration: ${session.id}`);
  }
  if (registration.paymentAmountMinor !== session.amount_total ||
      registration.paymentCurrency !== String(session.currency).toLowerCase()) {
    throw paymentError(`Paid checkout amount does not match registration: ${registration.id}`);
  }

  let confirmed = registration;
  if (registration.status === "pending") {
    const paymentIntentId = typeof session.payment_intent === "string"
      ? session.payment_intent
      : session.payment_intent && session.payment_intent.id;
    const paymentUpdate = {
      status: "confirmed",
      paymentStatus: "paid",
      confirmedAt: new Date(),
      checkoutExpiresAt: null,
    };
    if (paymentIntentId) paymentUpdate.stripePaymentIntentId = paymentIntentId;
    confirmed = await Registration.findOneAndUpdate({
      _id: registration._id,
      status: "pending",
      checkoutSessionId: session.id,
    }, {
      $set: paymentUpdate,
    }, { new: true });
  }

  if (!confirmed) {
    confirmed = await Registration.findOne({
      _id: metadata.registrationId,
      checkoutSessionId: session.id,
      status: "confirmed",
    }).select("+checkoutSessionId");
  }
  if (!confirmed || confirmed.status !== "confirmed") return null;

  await sendRegistrationConfirmation(confirmed._id);
  return confirmed;
}

async function releasePendingRegistration({ registrationId, sessionId }) {
  const filter = { _id: registrationId, status: "pending" };
  if (sessionId) filter.checkoutSessionId = sessionId;
  const registration = await Registration.findOneAndDelete(filter);
  if (!registration) return false;

  const capacityUpdate = await Event.updateOne(
    { _id: registration.event, registeredCount: { $gt: 0 } },
    { $inc: { registeredCount: -1 } }
  );
  if (capacityUpdate.modifiedCount !== 1) {
    const error = new Error("Pending registration was removed but event capacity could not be released.");
    error.statusCode = 500;
    throw error;
  }
  return true;
}

async function expireCheckoutSession(session) {
  if (!session || !session.id) return false;
  const registration = await Registration.findOne({
    checkoutSessionId: session.id,
    status: "pending",
  }).select("+checkoutSessionId");
  if (!registration) return false;
  if (!mongoose.isValidObjectId(registration._id)) return false;
  return releasePendingRegistration({ registrationId: registration._id, sessionId: session.id });
}

module.exports = { completeCheckoutSession, expireCheckoutSession, releasePendingRegistration };
