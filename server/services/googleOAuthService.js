const { OAuth2Client } = require("google-auth-library");

async function verifyGoogleCredential(credential) {
  const clientId = process.env.GOOGLE_CLIENT_ID;
  if (!clientId) {
    const error = new Error("Google sign-in is not configured.");
    error.statusCode = 503;
    throw error;
  }

  let ticket;
  try {
    ticket = await new OAuth2Client(clientId).verifyIdToken({
      idToken: credential,
      audience: clientId,
    });
  } catch (cause) {
    const isProviderUnavailable = Boolean(
      cause.code && ["ENOTFOUND", "ECONNRESET", "ETIMEDOUT", "EAI_AGAIN"].includes(cause.code)
    ) || Boolean(cause.response && cause.response.status >= 500);
    const error = new Error(isProviderUnavailable
      ? "Google sign-in could not be verified right now."
      : "Google credential is invalid or expired.");
    error.statusCode = isProviderUnavailable ? 503 : 401;
    error.cause = cause;
    throw error;
  }

  const payload = ticket.getPayload();
  if (!payload || !payload.sub || !payload.email || payload.email_verified !== true) {
    const error = new Error("Google account must have a verified email address.");
    error.statusCode = 401;
    throw error;
  }

  const email = payload.email.trim().toLowerCase();
  const name = typeof payload.name === "string" && payload.name.trim().length >= 2
    ? payload.name.trim()
    : email.split("@")[0];
  return { googleId: payload.sub, email, name };
}

module.exports = { verifyGoogleCredential };
