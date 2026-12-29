const assert = require("node:assert/strict");
const http = require("node:http");
const { test } = require("node:test");

test("passes the untouched JSON body to Stripe signature verification", async (t) => {
  const previousSecret = process.env.STRIPE_SECRET_KEY;
  const previousWebhookSecret = process.env.STRIPE_WEBHOOK_SECRET;
  process.env.STRIPE_SECRET_KEY = "sk_test_webhook";
  process.env.STRIPE_WEBHOOK_SECRET = "whsec_webhook";

  const { getStripe } = require("../services/stripeService");
  const stripe = getStripe();
  const originalConstructEvent = stripe.webhooks.constructEvent;
  const rawBody = JSON.stringify({ type: "test.event", data: { object: {} } });
  stripe.webhooks.constructEvent = (body, signature, secret) => {
    assert.ok(Buffer.isBuffer(body));
    assert.equal(body.toString("utf8"), rawBody);
    assert.equal(signature, "test-signature");
    assert.equal(secret, "whsec_webhook");
    return { type: "test.event", data: { object: {} } };
  };

  const app = require("../app");
  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(async () => {
    await new Promise((resolve, reject) => {
      server.close((error) => error ? reject(error) : resolve());
    });
    stripe.webhooks.constructEvent = originalConstructEvent;
    if (previousSecret === undefined) delete process.env.STRIPE_SECRET_KEY;
    else process.env.STRIPE_SECRET_KEY = previousSecret;
    if (previousWebhookSecret === undefined) delete process.env.STRIPE_WEBHOOK_SECRET;
    else process.env.STRIPE_WEBHOOK_SECRET = previousWebhookSecret;
  });

  const address = server.address();
  const response = await fetch(`http://127.0.0.1:${address.port}/api/payments/webhook`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "stripe-signature": "test-signature",
    },
    body: rawBody,
  });
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { received: true });
});
