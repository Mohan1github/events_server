const assert = require("node:assert/strict");
const { test } = require("node:test");
const Event = require("../models/Event");
const eventMediaStorage = require("../services/eventPhotoStorage");
const controller = require("../controllers/eventMediaController");

function mockModelMethod(t, model, method, implementation) {
  const original = model[method];
  model[method] = implementation;
  t.after(() => {
    model[method] = original;
  });
}

function makeEvent(overrides = {}) {
  return {
    id: "507f1f77bcf86cd799439012",
    _id: "507f1f77bcf86cd799439012",
    status: "published",
    endAt: new Date(Date.now() - 1000),
    organizer: { equals: (userId) => userId === "507f1f77bcf86cd799439014" },
    media: [],
    save: async () => {},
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

const organizer = { _id: "507f1f77bcf86cd799439014", role: "organizer" };

test("requires a published event to have ended before media management", async (t) => {
  const event = makeEvent({ endAt: new Date(Date.now() + 60_000) });
  mockModelMethod(t, Event, "findById", async () => event);
  let nextCalled = false;

  await assert.rejects(
    controller.loadManagedEndedEvent({
      params: { eventId: event.id },
      user: organizer,
    }, {}, () => {
      nextCalled = true;
    }),
    (error) => error.statusCode === 409
  );
  assert.equal(nextCalled, false);
});

test("uploads an event photo to Cloudinary and stores its metadata", async (t) => {
  const event = makeEvent();
  mockModelMethod(t, eventMediaStorage, "uploadEventMedia", async (buffer, type, eventId) => {
    assert.equal(buffer.toString("hex"), "ffd8ff");
    assert.equal(type, "photo");
    assert.equal(eventId, event.id);
    return { url: "https://cdn.example/photo.jpg", publicId: "events/photo" };
  });
  let saveCalls = 0;
  event.save = async () => { saveCalls += 1; };
  const response = makeResponse();

  await controller.uploadMedia({
    event,
    file: { buffer: Buffer.from([0xff, 0xd8, 0xff]), mimetype: "image/jpeg", size: 3 },
  }, response);

  assert.equal(response.statusCode, 201);
  assert.equal(response.body.data.media.type, "photo");
  assert.equal(response.body.data.media.url, "https://cdn.example/photo.jpg");
  assert.equal(response.body.data.media.publicId, "events/photo");
  assert.equal(saveCalls, 1);
});

test("uploads a supported video and rejects mismatched file content", async (t) => {
  const event = makeEvent();
  const videoBuffer = Buffer.concat([Buffer.from([0, 0, 0, 20]), Buffer.from("ftypisom")]);
  let uploadCalls = 0;
  mockModelMethod(t, eventMediaStorage, "uploadEventMedia", async (buffer, type) => {
    uploadCalls += 1;
    assert.equal(type, "video");
    assert.equal(buffer, videoBuffer);
    return { url: "https://cdn.example/highlights.mp4", publicId: "events/highlights" };
  });
  const response = makeResponse();

  await controller.uploadMedia({
    event,
    file: { buffer: videoBuffer, mimetype: "video/mp4", size: videoBuffer.length },
  }, response);

  assert.equal(response.body.data.media.type, "video");
  assert.equal(response.body.data.media.contentType, "video/mp4");
  assert.equal(uploadCalls, 1);

  await assert.rejects(
    controller.uploadMedia({
      event,
      file: { buffer: videoBuffer, mimetype: "image/jpeg", size: videoBuffer.length },
    }, makeResponse()),
    (error) => error.statusCode === 400
  );
  assert.equal(uploadCalls, 1);
});

test("recognizes QuickTime and WebM signatures", () => {
  const quickTimeBuffer = Buffer.concat([Buffer.from([0, 0, 0, 20]), Buffer.from("ftypqt  ")]);
  assert.equal(eventMediaStorage.detectMediaContentType(quickTimeBuffer), "video/quicktime");
  assert.equal(
    eventMediaStorage.detectMediaContentType(Buffer.from([0x1a, 0x45, 0xdf, 0xa3])),
    "video/webm"
  );
});

test("removes a gallery item from the event and deletes its Cloudinary asset", async (t) => {
  const media = { id: "media-id", type: "video", publicId: "events/video" };
  const event = makeEvent({ media: [media] });
  let removedAsset;
  mockModelMethod(t, eventMediaStorage, "removeEventMediaAsset", async (asset) => {
    removedAsset = asset;
  });
  let saveCalls = 0;
  event.save = async () => { saveCalls += 1; };
  const response = makeResponse();

  await controller.deleteMedia({ event, params: { mediaId: "media-id" } }, response);

  assert.equal(response.statusCode, 200);
  assert.equal(event.media.length, 0);
  assert.equal(removedAsset, media);
  assert.equal(saveCalls, 1);
});
