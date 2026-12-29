const assert = require("node:assert/strict");
const http = require("node:http");
const { test } = require("node:test");
const Event = require("../models/Event");
const { answerQuestion } = require("../controllers/eventChatbotController");
const { generateEventAnswer } = require("../services/eventChatbotService");

function makeEvent(overrides) {
  return {
    id: "507f1f77bcf86cd799439012",
    _id: "507f1f77bcf86cd799439012",
    title: "Campus Showcase",
    description: "The event includes networking activities and refreshments.",
    category: "Technology",
    location: "Hall A",
    startAt: new Date("2030-01-10T10:00:00Z"),
    endAt: new Date("2030-01-10T16:00:00Z"),
    registrationDeadline: new Date("2030-01-08T23:59:00Z"),
    registrationFeeAmount: 1500,
    registrationCurrency: "inr",
    capacity: 100,
    registeredCount: 72,
    status: "published",
    organizer: { _id: "507f1f77bcf86cd799439013", name: "Event Organizer" },
    faqs: [{
      question: "Will vegetarian food be available?",
      answer: "Vegetarian meals will be served.",
    }],
    ...overrides,
  };
}

function mockGroq(t, content = "A grounded event answer.") {
  const previousApiKey = process.env.GROQ_API_KEY;
  const previousModel = process.env.GROQ_CHATBOT_MODEL;
  const originalFetch = global.fetch;
  process.env.GROQ_API_KEY = "test-groq-key";
  process.env.GROQ_CHATBOT_MODEL = "test-model";
  let capturedRequest;
  global.fetch = async (url, options) => {
    capturedRequest = { url, options };
    return {
      ok: true,
      status: 200,
      json: async () => ({ choices: [{ message: { content } }] }),
    };
  };
  t.after(() => {
    global.fetch = originalFetch;
    if (previousApiKey === undefined) delete process.env.GROQ_API_KEY;
    else process.env.GROQ_API_KEY = previousApiKey;
    if (previousModel === undefined) delete process.env.GROQ_CHATBOT_MODEL;
    else process.env.GROQ_CHATBOT_MODEL = previousModel;
  });
  return { get request() { return capturedRequest; } };
}

function mockFindById(t, event) {
  const original = Event.findById;
  Event.findById = () => ({
    populate: async () => event,
  });
  t.after(() => {
    Event.findById = original;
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

test("sends event context to Groq and parses its chat completion", async (t) => {
  const groq = mockGroq(t, "The event is in Hall A.");
  const answer = await generateEventAnswer(makeEvent(), "Where is the event?");

  assert.equal(answer, "The event is in Hall A.");
  assert.equal(groq.request.url, "https://api.groq.com/openai/v1/chat/completions");
  assert.equal(groq.request.options.headers.authorization, "Bearer test-groq-key");
  const request = JSON.parse(groq.request.options.body);
  assert.equal(request.model, "test-model");
  assert.equal(request.messages[0].role, "system");
  const prompt = JSON.parse(request.messages[1].content);
  assert.equal(prompt.question, "Where is the event?");
  assert.equal(prompt.event.location, "Hall A");
  assert.equal(prompt.event.registrationFee, "₹15.00");
  assert.equal(prompt.event.faqs[0].answer, "Vegetarian meals will be served.");
});

test("fails explicitly when Groq is not configured or returns an error", async (t) => {
  const previousApiKey = process.env.GROQ_API_KEY;
  const originalFetch = global.fetch;
  delete process.env.GROQ_API_KEY;
  let fetchCalls = 0;
  global.fetch = async () => {
    fetchCalls += 1;
    return { ok: false, status: 429 };
  };
  t.after(() => {
    global.fetch = originalFetch;
    if (previousApiKey === undefined) delete process.env.GROQ_API_KEY;
    else process.env.GROQ_API_KEY = previousApiKey;
  });

  await assert.rejects(
    generateEventAnswer(makeEvent(), "Where is the event?"),
    (error) => error.statusCode === 503
  );
  assert.equal(fetchCalls, 0);

  process.env.GROQ_API_KEY = "test-groq-key";
  await assert.rejects(
    generateEventAnswer(makeEvent(), "Where is the event?"),
    (error) => error.statusCode === 502 && /status 429/.test(error.message)
  );
  assert.equal(fetchCalls, 1);
});

test("serves published-event LLM answers publicly and validates question input", async (t) => {
  mockFindById(t, makeEvent());
  mockGroq(t, "The event will be held in Hall A.");
  const response = makeResponse();

  await answerQuestion({
    params: { eventId: "507f1f77bcf86cd799439012" },
    body: { question: "Where will the event be?" },
  }, response);

  assert.equal(response.statusCode, 200);
  assert.equal(response.body.data.source, "llm");
  assert.match(response.body.data.answer, /Hall A/);
  await assert.rejects(
    answerQuestion({ params: {}, body: { question: "  " } }, makeResponse()),
    (error) => error.statusCode === 400
  );
});

test("hides draft-event chatbot answers from non-owners", async (t) => {
  mockFindById(t, makeEvent({ status: "draft" }));

  await assert.rejects(
    answerQuestion({
      params: { eventId: "507f1f77bcf86cd799439012" },
      body: { question: "Where is it?" },
    }, makeResponse()),
    (error) => error.statusCode === 404
  );
});

test("exposes the event chatbot through the public API route", async (t) => {
  mockFindById(t, makeEvent());
  mockGroq(t, "The venue is Hall A.");
  const app = require("../app");
  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(async () => {
    await new Promise((resolve, reject) => {
      server.close((error) => error ? reject(error) : resolve());
    });
  });

  const response = await new Promise((resolve, reject) => {
    const request = http.request({
      hostname: "127.0.0.1",
      port: server.address().port,
      path: "/api/events/507f1f77bcf86cd799439012/chatbot",
      method: "POST",
      headers: { "content-type": "application/json" },
    }, (incoming) => {
      let body = "";
      incoming.setEncoding("utf8");
      incoming.on("data", (chunk) => { body += chunk; });
      incoming.on("end", () => resolve({
        status: incoming.statusCode,
        body: JSON.parse(body),
      }));
    });
    request.on("error", reject);
    request.end(JSON.stringify({ question: "Where will the event be?" }));
  });
  assert.equal(response.status, 200);
  const body = response.body;
  assert.equal(body.success, true, JSON.stringify(body));
  assert.equal(body.data.source, "llm");
  assert.match(body.data.answer, /Hall A/);
});
