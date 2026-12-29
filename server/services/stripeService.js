const Stripe = require("stripe");

let stripeClient;
let configuredSecret;

function getStripe() {
  const secret = process.env.STRIPE_SECRET_KEY;
  if (!secret) {
    const error = new Error("Stripe payments are not configured.");
    error.statusCode = 503;
    throw error;
  }
  if (!stripeClient || configuredSecret !== secret) {
    stripeClient = new Stripe(secret, { maxNetworkRetries: 2, timeout: 20000 });
    configuredSecret = secret;
  }
  return stripeClient;
}

function stripeError(message, cause) {
  const error = new Error(message);
  error.statusCode = 502;
  error.cause = cause;
  return error;
}

async function createCheckoutSession({ registration, event, user }) {
  const client = getStripe();
  const baseUrl = (process.env.CLIENT_URL || "http://localhost:3000").split(",")[0].trim().replace(/\/+$/, "");
  const metadata = {
    registrationId: registration.id,
    eventId: event.id,
    studentId: user.id,
  };
  try {
    const session = await client.checkout.sessions.create({
      mode: "payment",
      payment_method_types: ["card"],
      client_reference_id: user.id,
      customer_email: user.email,
      line_items: [{
        price_data: {
          currency: event.registrationCurrency,
          unit_amount: event.registrationFeeAmount,
          product_data: {
            name: event.title,
            description: event.description.slice(0, 500),
          },
        },
        quantity: 1,
      }],
      metadata,
      payment_intent_data: { metadata },
      success_url: process.env.PAYMENT_SUCCESS_URL ||
        `${baseUrl}/events/${event.id}?payment=success&session_id={CHECKOUT_SESSION_ID}`,
      cancel_url: process.env.PAYMENT_CANCEL_URL ||
        `${baseUrl}/events/${event.id}?payment=cancelled`,
      expires_at: Math.floor(Date.now() / 1000) + 30 * 60,
    }, { idempotencyKey: `event-registration-${registration.id}` });
    if (!session.id || !session.url) {
      throw stripeError("Stripe did not return a checkout URL.");
    }
    return session;
  } catch (error) {
    if (error.statusCode) throw error;
    throw stripeError("Could not start Stripe Checkout.", error);
  }
}

async function retrieveCheckoutSession(sessionId) {
  try {
    return await getStripe().checkout.sessions.retrieve(sessionId);
  } catch (error) {
    if (error.statusCode) throw error;
    throw stripeError("Could not retrieve the pending Stripe Checkout session.", error);
  }
}

async function expireCheckoutSession(sessionId) {
  try {
    return await getStripe().checkout.sessions.expire(sessionId);
  } catch (error) {
    if (error.statusCode) throw error;
    throw stripeError("Could not expire the Stripe Checkout session.", error);
  }
}

module.exports = { getStripe, createCheckoutSession, retrieveCheckoutSession, expireCheckoutSession };
