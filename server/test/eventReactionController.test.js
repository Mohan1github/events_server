const assert = require("node:assert/strict");
const { test } = require("node:test");
const Event = require("../models/Event");
const EventReaction = require("../models/EventReaction");
const {
  getEventReactions,
  removeEventReaction,
  setEventReaction,
} = require("../controllers/eventReactionController");

function mockModelMethod(t, model, method, implementation) {
  const original = model[method];
  model[method] = implementation;
  t.after(() => {
    model[method] = original;
  });
}

function makeEvent(overrides) {
  return {
    id: "507f1f77bcf86cd799439012",
    _id: "507f1f77bcf86cd799439012",
    status: "published",
    organizer: { equals: (userId) => userId === "507f1f77bcf86cd799439014" },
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

function mockVisibleEvent(t, event) {
  mockModelMethod(t, Event, "findById", async () => event);
}

test("returns public like/dislike counts and the signed-in user's reaction", async (t) => {
  const event = makeEvent();
  mockVisibleEvent(t, event);
  mockModelMethod(t, EventReaction, "aggregate", async () => [
    { _id: "like", count: 7 },
    { _id: "dislike", count: 2 },
  ]);
  mockModelMethod(t, EventReaction, "findOne", async () => ({ reaction: "like" }));
  const response = makeResponse();

  await getEventReactions({
    params: { eventId: event.id },
    user: { _id: "507f1f77bcf86cd799439013", role: "student" },
  }, response);

  assert.equal(response.statusCode, 200);
  assert.deepEqual(response.body.data, {
    eventId: event.id,
    likes: 7,
    dislikes: 2,
    userReaction: "like",
  });
});

test("sets or switches one reaction per user and reports updated counts", async (t) => {
  const event = makeEvent();
  let updateCalls = 0;
  mockVisibleEvent(t, event);
  mockModelMethod(t, EventReaction, "findOneAndUpdate", async (filter, update, options) => {
    updateCalls += 1;
    assert.equal(filter.event, event._id);
    assert.equal(filter.user, "507f1f77bcf86cd799439013");
    assert.equal(update.$set.reaction, "dislike");
    assert.equal(options.upsert, true);
    return { reaction: "dislike" };
  });
  mockModelMethod(t, EventReaction, "aggregate", async () => [
    { _id: "like", count: 6 },
    { _id: "dislike", count: 3 },
  ]);
  mockModelMethod(t, EventReaction, "findOne", async () => ({ reaction: "dislike" }));
  const response = makeResponse();

  await setEventReaction({
    params: { eventId: event.id },
    body: { reaction: "dislike" },
    user: { _id: "507f1f77bcf86cd799439013", role: "student" },
  }, response);

  assert.equal(updateCalls, 1);
  assert.equal(response.body.data.dislikes, 3);
  assert.equal(response.body.data.userReaction, "dislike");
});

test("recovers a concurrent first-reaction insert conflict", async (t) => {
  const event = makeEvent();
  let updateCalls = 0;
  mockVisibleEvent(t, event);
  mockModelMethod(t, EventReaction, "findOneAndUpdate", async () => {
    updateCalls += 1;
    if (updateCalls === 1) {
      const error = new Error("Duplicate reaction.");
      error.code = 11000;
      throw error;
    }
    return { reaction: "like" };
  });
  mockModelMethod(t, EventReaction, "aggregate", async () => [{ _id: "like", count: 1 }]);
  mockModelMethod(t, EventReaction, "findOne", async () => ({ reaction: "like" }));

  await setEventReaction({
    params: { eventId: event.id },
    body: { reaction: "like" },
    user: { _id: "507f1f77bcf86cd799439013", role: "student" },
  }, makeResponse());

  assert.equal(updateCalls, 2);
});

test("removes the current user's reaction", async (t) => {
  const event = makeEvent();
  let deleteFilter;
  mockVisibleEvent(t, event);
  mockModelMethod(t, EventReaction, "findOneAndDelete", async (filter) => {
    deleteFilter = filter;
    return null;
  });
  mockModelMethod(t, EventReaction, "aggregate", async () => []);
  mockModelMethod(t, EventReaction, "findOne", async () => null);
  const response = makeResponse();

  await removeEventReaction({
    params: { eventId: event.id },
    user: { _id: "507f1f77bcf86cd799439013", role: "student" },
  }, response);

  assert.equal(deleteFilter.event, event._id);
  assert.equal(deleteFilter.user, "507f1f77bcf86cd799439013");
  assert.equal(response.body.data.userReaction, null);
});

test("does not reveal reactions for an unpublished event to the public", async (t) => {
  mockVisibleEvent(t, makeEvent({ status: "draft" }));

  await assert.rejects(
    getEventReactions({ params: { eventId: "507f1f77bcf86cd799439012" } }, makeResponse()),
    (error) => error.statusCode === 404
  );
});
