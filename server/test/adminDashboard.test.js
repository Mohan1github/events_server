const assert = require("node:assert/strict");
const { test } = require("node:test");
const User = require("../models/User");
const Event = require("../models/Event");
const Registration = require("../models/Registration");
const WebsiteTraffic = require("../models/WebsiteTraffic");
const adminController = require("../controllers/adminController");
const websiteTraffic = require("../middlewares/websiteTraffic");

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

test("returns user roles, event statuses, completed events, registrations, and daily traffic", async (t) => {
  const userCounts = {
    all: 12,
    student: 8,
    organizer: 3,
    admin: 1,
  };
  const eventCounts = {
    all: 7,
    draft: 2,
    published: 4,
    cancelled: 1,
  };
  mockModelMethod(t, User, "countDocuments", async (filter = {}) => (
    filter.role ? userCounts[filter.role] : userCounts.all
  ));
  mockModelMethod(t, Event, "countDocuments", async (filter = {}) => {
    if (filter.endAt) {
      assert.equal(filter.status, "published");
      assert.ok(filter.endAt.$lte instanceof Date);
      return 2;
    }
    return filter.status ? eventCounts[filter.status] : eventCounts.all;
  });
  mockModelMethod(t, Registration, "countDocuments", async (filter) => {
    assert.ok(filter.$or);
    return 5;
  });
  mockModelMethod(t, WebsiteTraffic, "aggregate", async () => [{ requests: 40 }]);
  mockModelMethod(t, WebsiteTraffic, "find", (filter) => {
    assert.match(filter.date.$gte, /^\d{4}-\d{2}-\d{2}$/);
    return {
      select() { return this; },
      sort() { return this; },
      lean: async () => [
        { date: new Date().toISOString().slice(0, 10), requests: 7 },
      ],
    };
  });

  const response = makeResponse();
  await adminController.getDashboard({}, response);

  assert.equal(response.statusCode, 200);
  assert.deepEqual(response.body.data.usersByRole, { students: 8, organizers: 3, admins: 1 });
  assert.equal(response.body.data.events, 7);
  assert.deepEqual(response.body.data.eventsByStatus, { draft: 2, published: 4, cancelled: 1 });
  assert.equal(response.body.data.completedEvents, 2);
  assert.equal(response.body.data.registrations, 5);
  assert.equal(response.body.data.traffic.totalRequests, 40);
  assert.equal(response.body.data.traffic.last30DaysRequests, 7);
  assert.equal(response.body.data.traffic.daily.length, 30);
  assert.equal(response.body.data.traffic.daily[29].requests, 7);
});

test("records an API request after its response finishes", async (t) => {
  let finishHandler;
  let update;
  const originalReadyState = WebsiteTraffic.db.readyState;
  WebsiteTraffic.db.readyState = 1;
  t.after(() => {
    WebsiteTraffic.db.readyState = originalReadyState;
  });
  mockModelMethod(t, WebsiteTraffic, "updateOne", async (...args) => {
    update = args;
  });
  let nextCalled = false;

  websiteTraffic(
    { method: "GET", originalUrl: "/api/events?page=1" },
    { once: (event, handler) => { finishHandler = event === "finish" ? handler : null; } },
    () => { nextCalled = true; }
  );
  assert.equal(nextCalled, true);
  assert.equal(typeof finishHandler, "function");
  finishHandler();
  await new Promise((resolve) => setImmediate(resolve));

  assert.equal(update[0].date, new Date().toISOString().slice(0, 10));
  assert.deepEqual(update[1].$inc, { requests: 1 });
  assert.equal(update[2].upsert, true);
});

test("does not count admin or payment-webhook requests", () => {
  for (const originalUrl of [
    "/api/admin/dashboard",
    "/api/admin?x=1",
    "/api/payments/webhook",
  ]) {
    let finishListenerRegistered = false;
    let nextCalled = false;
    websiteTraffic(
      { method: "GET", originalUrl },
      { once: () => { finishListenerRegistered = true; } },
      () => { nextCalled = true; }
    );
    assert.equal(nextCalled, true);
    assert.equal(finishListenerRegistered, false);
  }
});
