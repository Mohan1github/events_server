function validate(check) {
  return (req, res, next) => {
    try {
      check(req);
      return next();
    } catch (error) {
      return next(error);
    }
  };
}

function requireObjectBody(req) {
  if (!req.body || typeof req.body !== "object" || Array.isArray(req.body)) {
    const error = new Error("Request body must be a JSON object.");
    error.statusCode = 400;
    throw error;
  }
}

function requireFields(fields) {
  return (req) => {
    requireObjectBody(req);
    const source = req.body;
    const missing = fields.filter((field) => source[field] === undefined || source[field] === null || source[field] === "");
    if (missing.length) {
      const error = new Error(`Missing required fields: ${missing.join(", ")}.`);
      error.statusCode = 400;
      throw error;
    }
  };
}

module.exports = { validate, requireFields, requireObjectBody };
