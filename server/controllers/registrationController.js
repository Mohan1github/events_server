const Event = require("../models/Event");
const Registration = require("../models/Registration");
const { createCheckoutSession, retrieveCheckoutSession, expireCheckoutSession } = require("../services/stripeService");
const { sendRegistrationConfirmation } = require("../services/emailService");
const { completeCheckoutSession, releasePendingRegistration } = require("../services/paymentService");

function fail(statusCode, message) {
  const error = new Error(message);
  error.statusCode = statusCode;
  return error;
}

async function registerForEvent(req, res) {
  const event = await Event.findOne({ _id: req.params.eventId, status: "published" });
  if (!event) throw fail(404, "Event is unavailable.");

  async function respondToExistingRegistration(registration) {
    if (registration.status === "confirmed") {
      if (registration.confirmationEmailStatus !== "sent") {
        await sendRegistrationConfirmation(registration._id);
      }
      return res.status(200).json({
        success: true,
        data: { registration, alreadyRegistered: true },
      });
    }

    if (!registration.checkoutSessionId) {
      if (registration.checkoutExpiresAt && registration.checkoutExpiresAt <= new Date()) {
        await releasePendingRegistration({ registrationId: registration._id });
        return null;
      }
      throw fail(409, "A checkout is already being prepared for this event.");
    }

    const session = await retrieveCheckoutSession(registration.checkoutSessionId);
    if (session.status === "open" && session.url) {
      return res.status(200).json({
        success: true,
        data: { registration, paymentRequired: true, checkoutUrl: session.url },
      });
    }
    if (session.status === "complete" && session.payment_status === "paid") {
      await completeCheckoutSession(session);
      const updated = await Registration.findById(registration._id);
      if (updated && updated.status === "confirmed") {
        return res.status(200).json({ success: true, data: { registration: updated } });
      }
    }
    if (session.status === "expired") {
      await releasePendingRegistration({
        registrationId: registration._id,
        sessionId: session.id,
      });
      return null;
    }
    throw fail(409, "The existing checkout is not complete. Finish payment or wait for it to expire.");
  }

  const existing = await Registration.findOne({
    event: event._id,
    student: req.user._id,
  }).select("+checkoutSessionId +confirmationEmailStatus");
  if (existing) {
    const response = await respondToExistingRegistration(existing);
    if (response) return response;
  }

  if (event.registrationDeadline <= new Date()) {
    throw fail(404, "Registration for this event has closed.");
  }

  const slot = await Event.findOneAndUpdate(
    {
      _id: event._id,
      status: "published",
      registrationDeadline: { $gt: new Date() },
      $expr: { $lt: ["$registeredCount", "$capacity"] },
    },
    { $inc: { registeredCount: 1 } },
    { new: true }
  );
  if (!slot) throw fail(409, "Event is full or registration has closed.");

  let registration;
  try {
    const amount = event.registrationFeeAmount || 0;
    const currency = event.registrationCurrency || "inr";
    if (!Number.isSafeInteger(amount) || amount < 0) {
      throw fail(500, "Event registration fee is invalid.");
    }
    registration = await Registration.create({
      event: event._id,
      student: req.user._id,
      status: amount > 0 ? "pending" : "confirmed",
      paymentStatus: amount > 0 ? "unpaid" : "not_required",
      paymentAmountMinor: amount,
      paymentCurrency: currency,
      checkoutExpiresAt: amount > 0 ? new Date(Date.now() + 30 * 60 * 1000) : null,
      eventReminderScheduledFor: new Date(event.startAt.getTime() - 24 * 60 * 60 * 1000),
    });
  } catch (error) {
    const rollback = await Event.updateOne(
      { _id: event._id, registeredCount: { $gt: 0 } },
      { $inc: { registeredCount: -1 } }
    );
    if (rollback.modifiedCount !== 1) {
      const rollbackError = new Error("Could not restore event capacity after registration failed.");
      rollbackError.statusCode = 500;
      throw rollbackError;
    }
    if (error.code === 11000) {
      const concurrentRegistration = await Registration.findOne({
        event: event._id,
        student: req.user._id,
      }).select("+checkoutSessionId +confirmationEmailStatus");
      if (concurrentRegistration) {
        const existingResponse = await respondToExistingRegistration(concurrentRegistration);
        if (existingResponse) return existingResponse;
      }
      throw fail(409, "Your previous checkout expired. Retry registration.");
    }
    throw error;
  }

  if (registration.status === "confirmed") {
    await sendRegistrationConfirmation(registration._id);
    await registration.populate("event", "title startAt endAt location");
    return res.status(201).json({ success: true, data: { registration } });
  }

  let session;
  try {
    session = await createCheckoutSession({ registration, event, user: req.user });
    const updated = await Registration.findOneAndUpdate(
      { _id: registration._id, status: "pending" },
      { $set: { checkoutSessionId: session.id } },
      { new: true }
    );
    if (!updated) throw fail(500, "Could not attach the Stripe session to the pending registration.");
    return res.status(201).json({
      success: true,
      data: { registration: updated, paymentRequired: true, checkoutUrl: session.url },
    });
  } catch (error) {
    if (session && session.id) {
      try {
        await expireCheckoutSession(session.id);
      } catch (cleanupError) {
        console.error("Could not expire checkout after registration setup failed:", cleanupError);
      }
    }
    try {
      await releasePendingRegistration({ registrationId: registration._id });
    } catch (cleanupError) {
      console.error("Could not release reserved event capacity after checkout setup failed:", cleanupError);
    }
    throw error;
  }
}

async function cancelRegistration(req, res) {
  const registration = await Registration.findOneAndDelete({
    _id: req.params.registrationId,
    student: req.user._id,
    paymentStatus: { $ne: "paid" },
    $or: [{ status: "confirmed" }, { status: { $exists: false } }],
  });
  if (!registration) {
    const pending = await Registration.exists({
      _id: req.params.registrationId,
      student: req.user._id,
      status: "pending",
    });
    if (pending) throw fail(409, "Registration is awaiting payment and cannot be cancelled yet.");
    const paid = await Registration.exists({
      _id: req.params.registrationId,
      student: req.user._id,
      status: "confirmed",
      paymentStatus: "paid",
    });
    if (paid) {
      throw fail(409, "Paid registrations cannot be cancelled automatically. Contact the event organizer.");
    }
    throw fail(404, "Registration not found.");
  }

  const capacityUpdate = await Event.updateOne(
    { _id: registration.event, registeredCount: { $gt: 0 } },
    { $inc: { registeredCount: -1 } }
  );
  if (capacityUpdate.modifiedCount !== 1) {
    throw fail(500, "Registration was removed but event capacity could not be updated.");
  }
  return res.status(200).json({ success: true, message: "Registration cancelled." });
}

async function listMyRegistrations(req, res) {
  const registrations = await Registration.find({ student: req.user._id })
    .populate("event", "title category startAt endAt location status")
    .sort({ createdAt: -1 });
  return res.status(200).json({ success: true, data: { registrations } });
}

async function listEventRegistrations(req, res) {
  const event = await Event.findById(req.params.eventId);
  if (!event) throw fail(404, "Event not found.");
  if (req.user.role !== "admin" && !event.organizer.equals(req.user._id)) {
    throw fail(403, "You can only view registrations for your own events.");
  }
  const registrations = await Registration.find({
    event: event._id,
    $or: [{ status: "confirmed" }, { status: { $exists: false } }],
  })
    .populate("student", "name email department studentId")
    .sort({ createdAt: 1 });
  return res.status(200).json({ success: true, data: { registrations } });
}

async function checkIn(req, res) {
  const registration = await Registration.findById(req.params.registrationId).populate("event");
  if (!registration) throw fail(404, "Registration not found.");
  if (registration.status !== "confirmed") throw fail(409, "Only paid or free confirmed registrations can be checked in.");
  if (req.user.role !== "admin" && !registration.event.organizer.equals(req.user._id)) {
    throw fail(403, "You can only check in attendees for your own events.");
  }
  if (registration.checkedInAt) throw fail(409, "Attendee has already checked in.");

  const updated = await Registration.findOneAndUpdate(
    {
      _id: registration._id,
      checkedInAt: null,
      $or: [{ status: "confirmed" }, { status: { $exists: false } }],
    },
    { $set: { checkedInAt: new Date() } },
    { new: true }
  ).populate("student", "name email studentId").populate("event", "title");
  if (!updated) throw fail(409, "Attendee has already checked in.");
  return res.status(200).json({ success: true, data: { registration: updated } });
}

module.exports = { registerForEvent, cancelRegistration, listMyRegistrations, listEventRegistrations, checkIn };
