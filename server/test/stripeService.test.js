const assert = require("node:assert/strict");
const { test } = require("node:test");
const { createCheckoutSession, getStripe } = require("../services/stripeService");

test("creates a Checkout Session for the saved registration amount", async (t) => {
  const previousSecret = process.env.STRIPE_SECRET_KEY;
  const previousClientUrl = process.env.CLIENT_URL;
  process.env.STRIPE_SECRET_KEY = "sk_test_checkout";
  process.env.CLIENT_URL = "https://college.example/";

  const stripe = getStripe();
  const originalCreate = stripe.checkout.sessions.create;
  let checkoutRequest;
  let idempotencyKey;
  stripe.checkout.sessions.create = async (request, options) => {
    checkoutRequest = request;
    idempotencyKey = options.idempotencyKey;
    return { id: "cs_test_registration", url: "https://checkout.stripe.test/session" };
  };
  t.after(() => {
    stripe.checkout.sessions.create = originalCreate;
    if (previousSecret === undefined) delete process.env.STRIPE_SECRET_KEY;
    else process.env.STRIPE_SECRET_KEY = previousSecret;
    if (previousClientUrl === undefined) delete process.env.CLIENT_URL;
    else process.env.CLIENT_URL = previousClientUrl;
  });

  const session = await createCheckoutSession({
    registration: { id: "507f1f77bcf86cd799439011" },
    event: {
      id: "507f1f77bcf86cd799439012",
      title: "Campus Showcase",
      description: "A college event.",
      registrationFeeAmount: 1500,
      registrationCurrency: "inr",
    },
    user: {
      id: "507f1f77bcf86cd799439013",
      email: "student@example.edu",
    },
  });

  assert.equal(session.id, "cs_test_registration");
  assert.equal(checkoutRequest.line_items[0].price_data.unit_amount, 1500);
  assert.equal(checkoutRequest.line_items[0].price_data.currency, "inr");
  assert.equal(checkoutRequest.customer_email, "student@example.edu");
  assert.equal(checkoutRequest.success_url,
    "https://college.example/events/507f1f77bcf86cd799439012?payment=success&session_id={CHECKOUT_SESSION_ID}");
  assert.equal(checkoutRequest.metadata.registrationId, "507f1f77bcf86cd799439011");
  assert.equal(idempotencyKey, "event-registration-507f1f77bcf86cd799439011");
});
