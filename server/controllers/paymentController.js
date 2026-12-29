const { getStripe } = require("../services/stripeService");
const { completeCheckoutSession, expireCheckoutSession } = require("../services/paymentService");

function fail(statusCode, message, cause) {
  const error = new Error(message);
  error.statusCode = statusCode;
  if (cause) error.cause = cause;
  return error;
}

async function webhook(req, res) {
  const signature = req.get("stripe-signature");
  const webhookSecret = process.env.STRIPE_WEBHOOK_SECRET;
  if (!webhookSecret) throw fail(503, "Stripe webhook processing is not configured.");
  if (!Buffer.isBuffer(req.body) || !signature) {
    throw fail(400, "A signed Stripe webhook request is required.");
  }

  let event;
  try {
    event = getStripe().webhooks.constructEvent(req.body, signature, webhookSecret);
  } catch (error) {
    if (error.statusCode) throw error;
    throw fail(400, "Stripe webhook signature verification failed.", error);
  }

  if (event.type === "checkout.session.completed" ||
      event.type === "checkout.session.async_payment_succeeded") {
    await completeCheckoutSession(event.data.object);
  } else if (event.type === "checkout.session.expired" ||
      event.type === "checkout.session.async_payment_failed") {
    await expireCheckoutSession(event.data.object);
  }

  return res.status(200).json({ received: true });
}

module.exports = { webhook };
