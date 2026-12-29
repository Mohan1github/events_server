const assert = require("node:assert/strict");
const { test } = require("node:test");
const Event = require("../models/Event");
const Feedback = require("../models/Feedback");
const Registration = require("../models/Registration");
const { listEventFeedback, submitFeedback } = require("../controllers/feedbackController");

function mockModelMethod(t, model, method, implementation) {
  const original = model[method];
  model[method] = implementation;
  t.after(() => {
    model[method] = original;
  });
}

function makeEvent(overrides) {
  return {
    _id: "507f1f77bcf86cd799439012",
    organizer: {
      equals: (userId) => userId === "507f1f77bcf86cd799439014",
    },
    endAt: new Date(Date.now() - 60 * 60 * 1000),
    status: "published",
    ...overrides,
  };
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

function makeRequest(overrides) {
  return {
    params: { eventId: "507f1f77bcf86cd799439012" },
    query: {},
    body: { rating: 5, comment: "  Excellent event!  " },
    user: { _id: "507f1f77bcf86cd799439013", role: "student" },
    ...overrides,
  };
}

test("accepts one feedback from a confirmed registrant after the event ends", async (t) => {
  const event = makeEvent();
  const feedback = { rating: 5, comment: "Excellent event!" };
  let created;
  mockModelMethod(t, Event, "findById", async () => event);
  mockModelMethod(t, Registration, "exists", async (filter) => {
    assert.equal(filter.event, event._id);
    assert.equal(filter.student, "507f1f77bcf86cd799439013");
    return { _id: "registration-id" };
  });
  mockModelMethod(t, Feedback, "create", async (value) => {
    created = value;
    return feedback;
  });
  const response = makeResponse();

  await submitFeedback(makeRequest(), response);

  assert.equal(response.statusCode, 201);
  assert.equal(created.rating, 5);
  assert.equal(created.comment, "Excellent event!");
  assert.equal(created.event, event._id);
  assert.equal(response.body.data.feedback, feedback);
});

test("rejects feedback before event end or without a confirmed registration", async (t) => {
  let event = makeEvent({ endAt: new Date(Date.now() + 60 * 60 * 1000) });
  mockModelMethod(t, Event, "findById", async () => event);
  mockModelMethod(t, Registration, "exists", async () => null);

  await assert.rejects(
    submitFeedback(makeRequest(), makeResponse()),
    (error) => error.statusCode === 409
  );
  event = makeEvent();
  await assert.rejects(
    submitFeedback(makeRequest(), makeResponse()),
    (error) => error.statusCode === 403
  );
});

test("validates rating and comment before checking event eligibility", async (t) => {
  let eventLookups = 0;
  mockModelMethod(t, Event, "findById", async () => {
    eventLookups += 1;
    return makeEvent();
  });

  await assert.rejects(
    submitFeedback(makeRequest({ body: { rating: 6 } }), makeResponse()),
    (error) => error.statusCode === 400
  );
  await assert.rejects(
    submitFeedback(makeRequest({ body: { rating: 4, comment: "x".repeat(2001) } }), makeResponse()),
    (error) => error.statusCode === 400
  );
  assert.equal(eventLookups, 0);
});

test("returns a conflict when the user has already submitted event feedback", async (t) => {
  mockModelMethod(t, Event, "findById", async () => makeEvent());
  mockModelMethod(t, Registration, "exists", async () => ({ _id: "registration-id" }));
  mockModelMethod(t, Feedback, "create", async () => {
    const error = new Error("Unique index violation.");
    error.code = 11000;
    throw error;
  });

  await assert.rejects(
    submitFeedback(makeRequest(), makeResponse()),
    (error) => error.statusCode === 409 && /already submitted/.test(error.message)
  );
});

test("allows event organizers to view paginated feedback and rating summary", async (t) => {
  const event = makeEvent();
  const feedback = [{ rating: 4, comment: "Nice" }];
  mockModelMethod(t, Event, "findById", async () => event);
  mockModelMethod(t, Feedback, "find", () => ({
    populate() { return this; },
    sort() { return this; },
    skip() { return this; },
    limit: async () => feedback,
  }));
  mockModelMethod(t, Feedback, "countDocuments", async () => 1);
  mockModelMethod(t, Feedback, "aggregate", async () => [{ averageRating: 4.25 }]);
  const response = makeResponse();

  await listEventFeedback({
    params: { eventId: event._id },
    query: { page: "1", limit: "10" },
    user: { _id: "507f1f77bcf86cd799439014", role: "organizer" },
  }, response);

  assert.equal(response.statusCode, 200);
  assert.equal(response.body.data.summary.averageRating, 4.25);
  assert.equal(response.body.data.pagination.total, 1);
  assert.deepEqual(response.body.data.feedback, feedback);
});
