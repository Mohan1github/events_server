const Event = require("../models/Event");
const Registration = require("../models/Registration");
const { sendEventReminder } = require("./emailService");

const REMINDER_LEAD_TIME_MS = 24 * 60 * 60 * 1000;
const POLL_INTERVAL_MS = 10 * 1000;
const BATCH_SIZE = 25;
const MAX_ATTEMPTS = 5;
const LOCK_DURATION_MS = 10 * 60 * 1000;
const RETRY_DELAYS_MS = [60 * 1000, 5 * 60 * 1000, 15 * 60 * 1000, 60 * 60 * 1000];

function confirmedRegistrationFilter() {
  return { $or: [{ status: "confirmed" }, { status: { $exists: false } }] };
}

async function scheduleUpcomingRegistrations(now) {
  const horizon = new Date(now.getTime() + REMINDER_LEAD_TIME_MS);
  const events = await Event.find({
    status: "published",
    startAt: { $gt: now, $lte: horizon },
  }).select("_id startAt");

  for (const event of events) {
    const scheduledFor = new Date(event.startAt.getTime() - REMINDER_LEAD_TIME_MS);
    await Registration.updateMany({
      event: event._id,
      $and: [
        confirmedRegistrationFilter(),
        { $or: [{ eventReminderStatus: "scheduled" }, { eventReminderStatus: { $exists: false } }] },
        { $or: [{ eventReminderAttempts: 0 }, { eventReminderAttempts: { $exists: false } }] },
        { eventReminderScheduledFor: { $ne: scheduledFor } },
      ],
    }, {
      $set: {
        eventReminderStatus: "scheduled",
        eventReminderScheduledFor: scheduledFor,
      },
    });
  }
}

async function markExhaustedClaims(now) {
  await Registration.updateMany({
    eventReminderStatus: "sending",
    eventReminderLockUntil: { $lte: now },
    eventReminderAttempts: { $gte: MAX_ATTEMPTS },
  }, {
    $set: { eventReminderStatus: "failed" },
    $unset: { eventReminderLockUntil: 1 },
  });
}

async function claimNextReminder(now) {
  const lockUntil = new Date(now.getTime() + LOCK_DURATION_MS);
  const dueAttempts = {
    eventReminderStatus: "scheduled",
    eventReminderScheduledFor: { $lte: now },
    $or: [
      { eventReminderAttempts: { $lt: MAX_ATTEMPTS } },
      { eventReminderAttempts: { $exists: false } },
    ],
  };
  const staleClaim = {
    eventReminderStatus: "sending",
    eventReminderLockUntil: { $lte: now },
    eventReminderAttempts: { $lt: MAX_ATTEMPTS },
  };
  return Registration.findOneAndUpdate({
    $and: [
      confirmedRegistrationFilter(),
      {
        $or: [
          dueAttempts,
          { eventReminderStatus: { $exists: false }, eventReminderScheduledFor: { $lte: now } },
          staleClaim,
        ],
      },
    ],
  }, {
    $set: {
      eventReminderStatus: "sending",
      eventReminderLockUntil: lockUntil,
    },
    $inc: { eventReminderAttempts: 1 },
  }, {
    new: true,
    sort: { eventReminderScheduledFor: 1 },
  })
    .select("+eventReminderStatus +eventReminderScheduledFor +eventReminderLockUntil +eventReminderAttempts")
    .populate("event")
    .populate("student", "name email");
}

async function updateClaimedReminder(reminder, lockUntil, update) {
  const result = await Registration.updateOne({
    _id: reminder._id,
    eventReminderStatus: "sending",
    eventReminderLockUntil: lockUntil,
  }, update);
  if (result.modifiedCount !== 1) {
    throw new Error("Could not update the claimed event reminder.");
  }
}

async function processReminder(reminder, now) {
  const lockUntil = reminder.eventReminderLockUntil;
  const event = reminder.event;
  if (!event || !reminder.student || event.status !== "published" || event.startAt <= now) {
    await updateClaimedReminder(reminder, lockUntil, {
      $set: { eventReminderStatus: "cancelled" },
      $unset: { eventReminderLockUntil: 1 },
    });
    return;
  }

  const scheduledFor = new Date(event.startAt.getTime() - REMINDER_LEAD_TIME_MS);
  if (scheduledFor > now) {
    await updateClaimedReminder(reminder, lockUntil, {
      $set: {
        eventReminderStatus: "scheduled",
        eventReminderScheduledFor: scheduledFor,
        eventReminderAttempts: 0,
      },
      $unset: { eventReminderLockUntil: 1 },
    });
    return;
  }

  try {
    await sendEventReminder(reminder);
  } catch (error) {
    const attempts = reminder.eventReminderAttempts || 1;
    const retryDelay = RETRY_DELAYS_MS[Math.min(attempts - 1, RETRY_DELAYS_MS.length - 1)];
    await updateClaimedReminder(reminder, lockUntil, {
      $set: {
        eventReminderStatus: attempts >= MAX_ATTEMPTS ? "failed" : "scheduled",
        eventReminderScheduledFor: new Date(now.getTime() + retryDelay),
      },
      $unset: { eventReminderLockUntil: 1 },
    });
    console.error(`Event reminder attempt ${attempts} failed for registration ${reminder._id}:`, error);
    return;
  }

  await updateClaimedReminder(reminder, lockUntil, {
    $set: {
      eventReminderStatus: "sent",
      eventReminderSentAt: new Date(),
    },
    $unset: { eventReminderLockUntil: 1 },
  });
}

async function processDueReminders(now = new Date()) {
  await scheduleUpcomingRegistrations(now);
  await markExhaustedClaims(now);

  for (let count = 0; count < BATCH_SIZE; count += 1) {
    const reminder = await claimNextReminder(now);
    if (!reminder) break;
    try {
      await processReminder(reminder, now);
    } catch (error) {
      console.error(`Could not process event reminder for registration ${reminder._id}:`, error);
    }
  }
}

function startEventReminderScheduler() {
  let activeRun = null;
  const run = () => {
    if (!activeRun) {
      activeRun = processDueReminders()
        .catch((error) => console.error("Event reminder scheduler failed:", error))
        .finally(() => { activeRun = null; });
    }
    return activeRun;
  };

  const interval = setInterval(() => { void run(); }, POLL_INTERVAL_MS);
  interval.unref();
  void run();

  return async function stopEventReminderScheduler() {
    clearInterval(interval);
    if (activeRun) await activeRun;
  };
}

module.exports = { processDueReminders, startEventReminderScheduler };
