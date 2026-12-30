const assert = require("node:assert/strict");
const jwt = require("jsonwebtoken");
const { test } = require("node:test");
const User = require("../models/User");
const PasswordResetOtp = require("../models/PasswordResetOtp");
const emailService = require("../services/emailService");
const googleOAuthService = require("../services/googleOAuthService");
const authController = require("../controllers/authController");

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

function setJwtSecret(t) {
  const previous = process.env.JWT_SECRET;
  process.env.JWT_SECRET = "test-jwt-secret-that-is-long-enough-123456";
  t.after(() => {
    if (previous === undefined) delete process.env.JWT_SECRET;
    else process.env.JWT_SECRET = previous;
  });
}

test("sends a reset OTP and changes the password only after consuming its one-time hash", async (t) => {
  setJwtSecret(t);
  const user = {
    _id: "507f1f77bcf86cd799439011",
    id: "507f1f77bcf86cd799439011",
    name: "Student",
    email: "student@example.edu",
  };
  const account = {
    ...user,
    password: undefined,
    tokenVersion: 4,
    save: async () => {},
  };
  let challengeHash;
  let emailedOtp;
  let consumed = false;
  let findOneAndUpdateCalls = 0;
  mockModelMethod(t, User, "findOne", async () => user);
  mockModelMethod(t, User, "findById", () => ({
    select: async () => account,
  }));
  mockModelMethod(t, PasswordResetOtp, "findOneAndUpdate", (filter, update) => {
    findOneAndUpdateCalls += 1;
    if (update.$set && update.$set.codeHash) {
      challengeHash = update.$set.codeHash;
      assert.equal(update.$set.attempts, 0);
      assert.ok(update.$set.expiresAt > new Date());
      return Promise.resolve({});
    }
    if (update.$inc && update.$inc.attempts === 1) {
      assert.equal(filter.attempts.$lt, 5);
      return {
        select: async (projection) => {
          assert.equal(projection, "+codeHash");
          return { _id: "challenge", codeHash: challengeHash };
        },
      };
    }
    consumed = true;
    assert.equal(filter.codeHash, challengeHash);
    return Promise.resolve({ _id: "challenge" });
  });
  mockModelMethod(t, emailService, "sendPasswordResetOtp", async ({ otp }) => {
    emailedOtp = otp;
  });

  const requestResponse = makeResponse();
  await authController.requestPasswordReset({ body: { email: "Student@Example.edu" } }, requestResponse);
  assert.equal(requestResponse.statusCode, 202);
  assert.match(requestResponse.body.message, /If an account exists/);
  assert.match(emailedOtp, /^\d{6}$/);
  assert.notEqual(challengeHash, emailedOtp);

  let savedPassword;
  account.save = async () => { savedPassword = account.password; };
  const resetResponse = makeResponse();
  await authController.resetPasswordWithOtp({
    body: { email: user.email, otp: emailedOtp, newPassword: "a-strong-new-password" },
    app: { get: () => null },
  }, resetResponse);

  assert.equal(findOneAndUpdateCalls, 3);
  assert.equal(consumed, true);
  assert.equal(savedPassword, "a-strong-new-password");
  assert.equal(account.tokenVersion, 5);
  assert.equal(resetResponse.statusCode, 200);
});

test("rejects incorrect password reset codes", async (t) => {
  setJwtSecret(t);
  const user = { _id: "507f1f77bcf86cd799439012", email: "student@example.edu" };
  mockModelMethod(t, User, "findOne", async () => user);
  let consumed = false;
  mockModelMethod(t, PasswordResetOtp, "findOneAndUpdate", (_filter, update) => {
    if (update.$inc) {
      return { select: async () => ({ _id: "challenge", codeHash: "00".repeat(32) }) };
    }
    consumed = true;
    return Promise.resolve({});
  });

  await assert.rejects(
    authController.resetPasswordWithOtp({
      body: { email: user.email, otp: "123456", newPassword: "a-strong-new-password" },
    }, makeResponse()),
    (error) => error.statusCode === 400
  );
  assert.equal(consumed, false);
});

test("returns the same password reset response for an unknown email without sending mail", async (t) => {
  mockModelMethod(t, User, "findOne", async () => null);
  let emailSent = false;
  mockModelMethod(t, emailService, "sendPasswordResetOtp", async () => { emailSent = true; });
  const response = makeResponse();

  await authController.requestPasswordReset({
    body: { email: "unknown@example.edu" },
  }, response);

  assert.equal(response.statusCode, 202);
  assert.match(response.body.message, /If an account exists/);
  assert.equal(emailSent, false);
});

test("does not throw when a Google-only user attempts password login", () => {
  assert.equal(User.schema.methods.comparePassword.call({ password: undefined }, "password"), false);
});

test("links a verified Google identity to an existing account and issues a JWT", async (t) => {
  setJwtSecret(t);
  const localUser = {
    _id: "507f1f77bcf86cd799439013",
    id: "507f1f77bcf86cd799439013",
    email: "student@example.edu",
    role: "organizer",
    tokenVersion: 2,
    googleId: undefined,
    save: async () => {},
  };
  let lookupCount = 0;
  mockModelMethod(t, googleOAuthService, "verifyGoogleCredential", async (credential) => {
    assert.equal(credential, "valid-google-id-token");
    return { googleId: "google-subject", email: localUser.email, name: "Student Name" };
  });
  mockModelMethod(t, User, "findOne", (filter) => ({
    select: async () => {
      lookupCount += 1;
      if (filter.googleId) return null;
      return localUser;
    },
  }));

  const response = makeResponse();
  await authController.googleLogin({ body: { credential: "valid-google-id-token" } }, response);

  const tokenPayload = jwt.verify(response.body.data.token, process.env.JWT_SECRET);
  assert.equal(lookupCount, 2);
  assert.equal(localUser.googleId, "google-subject");
  assert.equal(localUser.role, "organizer");
  assert.equal(tokenPayload.sub, localUser.id);
  assert.equal(tokenPayload.tokenVersion, 2);
});
