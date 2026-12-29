require("dotenv").config({ path: require("path").join(__dirname, "..", ".env") });

const mongoose = require("mongoose");
const User = require("../models/User");

async function createAdmin() {
  const { MONGODB_URI, ADMIN_NAME, ADMIN_EMAIL, ADMIN_PASSWORD } = process.env;
  if (!ADMIN_NAME || !ADMIN_EMAIL || !ADMIN_PASSWORD ||
      ADMIN_PASSWORD.length < 12 || ADMIN_PASSWORD.length > 128 ||
      !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(ADMIN_EMAIL)) {
    throw new Error("Set ADMIN_NAME, a valid ADMIN_EMAIL, and an ADMIN_PASSWORD of 12 to 128 characters.");
  }

  await mongoose.connect(MONGODB_URI || "mongodb://127.0.0.1:27017/college_events");
  const email = ADMIN_EMAIL.trim().toLowerCase();
  const existing = await User.findOne({ email });
  if (existing) {
    throw new Error("That email already belongs to an account; no admin account was changed.");
  }

  await User.create({ name: ADMIN_NAME, email, password: ADMIN_PASSWORD, role: "admin" });
  console.log(`Administrator created for ${email}.`);
}

createAdmin()
  .catch((error) => {
    console.error("Could not create administrator:", error.message);
    process.exitCode = 1;
  })
  .finally(async () => {
    if (mongoose.connection.readyState !== 0) await mongoose.disconnect();
  });
