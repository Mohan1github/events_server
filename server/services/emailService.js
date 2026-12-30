const nodemailer = require("nodemailer");
const Registration = require("../models/Registration");

let transporter;
let transporterConfig;

function getTransporter() {
  const { SMTP_HOST, SMTP_USER, SMTP_PASS, MAIL_FROM } = process.env;
  const port = Number(process.env.SMTP_PORT || 587);
  const secureValue = process.env.SMTP_SECURE;
  if (!SMTP_HOST || !SMTP_USER || !SMTP_PASS || !MAIL_FROM ||
      !Number.isInteger(port) || port < 1 || port > 65535 ||
      (secureValue !== undefined && !["true", "false"].includes(secureValue.toLowerCase()))) {
    const error = new Error("SMTP email delivery is not configured.");
    error.statusCode = 503;
    throw error;
  }

  const secure = process.env.SMTP_SECURE === undefined
    ? port === 465
    : process.env.SMTP_SECURE.toLowerCase() === "true";
  const currentConfig = JSON.stringify({ SMTP_HOST, port, SMTP_USER, SMTP_PASS, secure });
  if (!transporter || transporterConfig !== currentConfig) {
    if (transporter) transporter.close();
    transporter = nodemailer.createTransport({
      host: SMTP_HOST,
      port,
      secure,
      auth: { user: SMTP_USER, pass: SMTP_PASS },
    });
    transporterConfig = currentConfig;
  }
  return { client: transporter, from: MAIL_FROM };
}

function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, (character) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;",
  })[character]);
}

function formatAmount(amountMinor, currency) {
  const code = currency.toUpperCase();
  try {
    const formatter = new Intl.NumberFormat("en", { style: "currency", currency: code });
    const fractionDigits = formatter.resolvedOptions().maximumFractionDigits;
    return formatter.format(amountMinor / (10 ** fractionDigits));
  } catch (error) {
    if (error instanceof RangeError) return `${amountMinor} ${code} minor units`;
    throw error;
  }
}

async function sendRegistrationConfirmation(registrationId) {
  const mail = getTransporter();
  const now = new Date();
  const lockUntil = new Date(now.getTime() + 10 * 60 * 1000);
  const registration = await Registration.findOneAndUpdate({
    _id: registrationId,
    $and: [
      { $or: [{ status: "confirmed" }, { status: { $exists: false } }] },
      {
        $or: [
          { confirmationEmailStatus: "pending" },
          { confirmationEmailStatus: { $exists: false } },
          { confirmationEmailStatus: "sending", confirmationEmailLockUntil: { $lt: now } },
        ],
      },
    ],
  }, {
    $set: {
      status: "confirmed",
      confirmationEmailStatus: "sending",
      confirmationEmailLockUntil: lockUntil,
    },
  }, { new: true }).populate("event").populate("student", "name email");

  if (!registration) return false;
  if (!registration.event || !registration.student) {
    await Registration.updateOne({
      _id: registrationId,
      confirmationEmailStatus: "sending",
      confirmationEmailLockUntil: lockUntil,
    }, {
      $set: { confirmationEmailStatus: "pending" },
      $unset: { confirmationEmailLockUntil: 1 },
    });
    const error = new Error("Could not load the event and user for the registration email.");
    error.statusCode = 500;
    throw error;
  }

  const eventName = registration.event.title;
  const paymentText = registration.paymentStatus === "paid"
    ? `Payment received: ${formatAmount(registration.paymentAmountMinor, registration.paymentCurrency)}.`
    : "No payment was required for this registration.";
  const startTime = new Date(registration.event.startAt).toLocaleString("en");
  const text = [
    `Hello ${registration.student.name},`,
    "",
    `Your registration for ${eventName} is confirmed.`,
    `Event time: ${startTime}`,
    paymentText,
    "",
    "We look forward to seeing you.",
  ].join("\n");
  const html = `<p>Hello ${escapeHtml(registration.student.name)},</p><p>Your registration for <strong>${escapeHtml(eventName)}</strong> is confirmed.</p><p>Event time: ${escapeHtml(startTime)}<br>${escapeHtml(paymentText)}</p><p>We look forward to seeing you.</p>`;

  try {
    await mail.client.sendMail({
      from: mail.from,
      to: registration.student.email,
      subject: "Your event registration is confirmed",
      text,
      html,
    });
    const update = await Registration.updateOne({
      _id: registrationId,
      confirmationEmailStatus: "sending",
      confirmationEmailLockUntil: lockUntil,
    }, {
      $set: {
        confirmationEmailStatus: "sent",
        confirmationEmailSentAt: new Date(),
      },
      $unset: { confirmationEmailLockUntil: 1 },
    });
    if (update.modifiedCount !== 1) {
      const error = new Error("Email was sent, but its delivery status could not be recorded.");
      error.statusCode = 500;
      throw error;
    }
    return true;
  } catch (cause) {
    try {
      await Registration.updateOne({
        _id: registrationId,
        confirmationEmailStatus: "sending",
        confirmationEmailLockUntil: lockUntil,
      }, {
        $set: { confirmationEmailStatus: "pending" },
        $unset: { confirmationEmailLockUntil: 1 },
      });
    } catch (error) {
      console.error("Could not reset registration email delivery status:", error);
    }
    if (cause.statusCode) throw cause;
    const error = new Error("Registration confirmation email could not be sent.");
    error.statusCode = 503;
    error.cause = cause;
    throw error;
  }
}

async function sendEventReminder(registration) {
  const mail = getTransporter();
  if (!registration.event || !registration.student) {
    const error = new Error("Could not load the event and user for the reminder email.");
    error.statusCode = 500;
    throw error;
  }

  const eventTitle = registration.event.title;
  const studentName = registration.student.name;
  const startTime = new Date(registration.event.startAt).toLocaleString("en", {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone: "UTC",
  });
  const text = [
    `Hello ${studentName},`,
    "",
    `This is a reminder that ${eventTitle} is coming up.`,
    `Event time: ${startTime} UTC`,
    `Location: ${registration.event.location}`,
    "",
    "We look forward to seeing you.",
  ].join("\n");
  const html = `<p>Hello ${escapeHtml(studentName)},</p><p>This is a reminder that <strong>${escapeHtml(eventTitle)}</strong> starts in about 24 hours.</p><p>Event time: ${escapeHtml(startTime)} UTC<br>Location: ${escapeHtml(registration.event.location)}</p><p>We look forward to seeing you.</p>`;

  try {
    await mail.client.sendMail({
      from: mail.from,
      to: registration.student.email,
      subject: "Reminder: Your event is coming up",
      text,
      html,
    });
  } catch (cause) {
    const error = new Error("Event reminder email could not be sent.");
    error.statusCode = 503;
    error.cause = cause;
    throw error;
  }
}

async function sendPasswordResetOtp({ email, name, otp }) {
  const mail = getTransporter();
  const safeName = escapeHtml(name);
  const text = [
    `Hello ${name},`,
    "",
    `Your password reset code is ${otp}.`,
    "It expires in 10 minutes and can be used once.",
    "If you did not request a password reset, you can ignore this email.",
  ].join("\n");
  const html = `<p>Hello ${safeName},</p><p>Your password reset code is <strong>${otp}</strong>.</p><p>It expires in 10 minutes and can be used once.</p><p>If you did not request a password reset, you can ignore this email.</p>`;

  try {
    await mail.client.sendMail({
      from: mail.from,
      to: email,
      subject: "Your password reset code",
      text,
      html,
    });
  } catch (cause) {
    const error = new Error("Password reset email could not be sent.");
    error.statusCode = 503;
    error.cause = cause;
    throw error;
  }
}

module.exports = { sendRegistrationConfirmation, sendEventReminder, sendPasswordResetOtp };
