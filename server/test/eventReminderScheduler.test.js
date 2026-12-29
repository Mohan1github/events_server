const assert = require("node:assert/strict");
const { test } = require("node:test");
const Event = require("../models/Event");
const Registration = require("../models/Registration");
const emailService = require("../services/emailService");

let sendReminder = async () => {};
emailService.sendEventReminder = (...args) => sendReminder(...args);
const { processDueReminders } = require("../services/eventReminderScheduler");

function query(value) {
  return {
    select() { return this; },
    populate() { return this; },
    then(resolve, reject) {
      return Promise.resolve(value).then(resolve, reject);
    },
  };
}

function mockModelMethod(t, model, method, implementation) {
  const original = model[method];
  model[method] = implementation;
  t.after(() => {
    model[method] = original;
  });
}

function makeReminder(now, eventOverrides) {
  return {
    _id: "507f1f77bcf86cd799439011",
    eventReminderLockUntil: new Date(now.getTime() + 10 * 60 * 1000),
    eventReminderAttempts: 1,
    event: {
      status: "published",
      startAt: new Date(now.getTime() + 23 * 60 * 60 * 1000),
      title: "Campus Showcase",
      ...eventOverrides,
    },
    student: { name: "Student", email: "student@example.edu" },
  };
}

function setupSchedulerModels(t, events, claimedReminder) {
  const updates = [];
  let claimCount = 0;
  mockModelMethod(t, Event, "find", () => ({
    select: async () => events,
  }));
  mockModelMethod(t, Registration, "updateMany", async (_filter, update) => {
    updates.push(update);
    return { modifiedCount: 0 };
  });
  mockModelMethod(t, Registration, "findOneAndUpdate", () => {
    claimCount += 1;
    return query(claimCount === 1 ? claimedReminder : null);
  });
  mockModelMethod(t, Registration, "updateOne", async (_filter, update) => {
    updates.push(update);
    return { modifiedCount: 1 };
  });
  return updates;
}

test("sends a due reminder and records it as sent", async (t) => {
  const now = new Date("2030-01-01T10:00:00Z");
  const event = {
    _id: "507f1f77bcf86cd799439012",
    startAt: new Date(now.getTime() + 23 * 60 * 60 * 1000),
  };
  const reminder = makeReminder(now);
  const updates = setupSchedulerModels(t, [event], reminder);
  let delivered;
  sendReminder = async (registration) => {
    delivered = registration;
  };

  await processDueReminders(now);

  assert.equal(delivered, reminder);
  const backfill = updates.find((update) =>
    update.$set && update.$set.eventReminderScheduledFor
  );
  assert.equal(
    backfill.$set.eventReminderScheduledFor.getTime(),
    event.startAt.getTime() - 24 * 60 * 60 * 1000
  );
  assert.ok(updates.some((update) => update.$set && update.$set.eventReminderStatus === "sent"));
});

test("retries failed reminder delivery", async (t) => {
  const now = new Date("2030-01-01T10:00:00Z");
  const previousConsoleError = console.error;
  console.error = () => {};
  t.after(() => { console.error = previousConsoleError; });

  const reminder = makeReminder(now);
  const updates = setupSchedulerModels(t, [], reminder);
  sendReminder = async () => {
    throw new Error("Temporary SMTP failure.");
  };
  await processDueReminders(now);
  const retryUpdate = updates.find((update) =>
    update.$set &&
    update.$set.eventReminderStatus === "scheduled" &&
    update.$set.eventReminderScheduledFor
  );
  assert.ok(retryUpdate);
  assert.equal(retryUpdate.$set.eventReminderScheduledFor.getTime(), now.getTime() + 60 * 1000);
});

test("skips reminders for cancelled events", async (t) => {
  const now = new Date("2030-01-01T10:00:00Z");
  const cancelledReminder = makeReminder(now, { status: "cancelled" });
  const cancelledUpdates = setupSchedulerModels(t, [], cancelledReminder);
  sendReminder = async () => {
    throw new Error("Cancelled event reminders must not be sent.");
  };
  await processDueReminders(now);
  assert.ok(cancelledUpdates.some((update) =>
    update.$set && update.$set.eventReminderStatus === "cancelled"
  ));
});
