const assert = require("node:assert/strict");
const { test } = require("node:test");
const nodemailer = require("nodemailer");
const Registration = require("../models/Registration");
const emailService = require("../services/emailService");

function populateQuery(value) {
  return {
    populate() {
      return this;
    },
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

test("retries a failed SMTP notification and records successful delivery", async (t) => {
  const environment = [
    "SMTP_HOST", "SMTP_PORT", "SMTP_SECURE", "SMTP_USER", "SMTP_PASS", "MAIL_FROM",
  ];
  const previousEnvironment = Object.fromEntries(
    environment.map((key) => [key, process.env[key]])
  );
  Object.assign(process.env, {
    SMTP_HOST: "smtp.test",
    SMTP_PORT: "587",
    SMTP_SECURE: "false",
    SMTP_USER: "portal",
    SMTP_PASS: "test-password",
    MAIL_FROM: "events@example.edu",
  });

  const registration = {
    _id: "507f1f77bcf86cd799439011",
    event: { title: "<Campus Showcase>", startAt: new Date("2030-01-01T10:00:00Z") },
    student: { name: "Student & Friend", email: "student@example.edu" },
    paymentStatus: "paid",
    paymentAmountMinor: 1500,
    paymentCurrency: "inr",
  };
  mockModelMethod(t, Registration, "findOneAndUpdate", () => populateQuery(registration));
  const statusUpdates = [];
  mockModelMethod(t, Registration, "updateOne", async (_filter, update) => {
    statusUpdates.push(update);
    return { modifiedCount: 1 };
  });

  let sendAttempts = 0;
  const sentMessages = [];
  const originalCreateTransport = nodemailer.createTransport;
  let transportClosed = false;
  nodemailer.createTransport = () => ({
    close() {
      transportClosed = true;
    },
    async sendMail(mail) {
      sendAttempts += 1;
      sentMessages.push(mail);
      if (sendAttempts === 1) throw new Error("Temporary SMTP failure.");
      return { accepted: [mail.to] };
    },
  });
  t.after(() => {
    nodemailer.createTransport = originalCreateTransport;
    if (transportClosed) transportClosed = false;
    for (const [key, value] of Object.entries(previousEnvironment)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });

  await assert.rejects(
    emailService.sendRegistrationConfirmation(registration._id),
    (error) => error.statusCode === 503
  );
  assert.deepEqual(statusUpdates[0].$set, { confirmationEmailStatus: "pending" });

  assert.equal(await emailService.sendRegistrationConfirmation(registration._id), true);
  assert.equal(sendAttempts, 2);
  assert.deepEqual(statusUpdates[1].$set.confirmationEmailStatus, "sent");
  assert.ok(statusUpdates[1].$set.confirmationEmailSentAt instanceof Date);

  await emailService.sendEventReminder({
    event: {
      title: "<Campus Showcase>",
      startAt: new Date("2030-01-01T10:00:00Z"),
      location: "Hall <A>",
    },
    student: { name: "Student & Friend", email: "student@example.edu" },
  });
  assert.equal(sendAttempts, 3);
  assert.equal(sentMessages[2].to, "student@example.edu");
  assert.match(sentMessages[2].text, /is coming up/);
  assert.match(sentMessages[2].html, /Hall &lt;A&gt;/);

  await emailService.sendPasswordResetOtp({
    email: "student@example.edu",
    name: "Student <Friend>",
    otp: "123456",
  });
  assert.equal(sendAttempts, 4);
  assert.equal(sentMessages[3].subject, "Your password reset code");
  assert.match(sentMessages[3].text, /123456/);
  assert.match(sentMessages[3].html, /Student &lt;Friend&gt;/);
});
