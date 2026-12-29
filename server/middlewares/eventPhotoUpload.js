const multer = require("multer");
const allowedTypes = new Set(["image/jpeg", "image/png", "image/webp"]);

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 5 * 1024 * 1024, files: 1, fields: 0 },
  fileFilter(req, file, callback) {
    if (!allowedTypes.has(file.mimetype)) {
      const error = new Error("Only JPEG, PNG, and WebP event photos are allowed.");
      error.statusCode = 400;
      return callback(error);
    }
    return callback(null, true);
  },
});

function uploadEventPhoto(req, res, next) {
  upload.single("photo")(req, res, (error) => {
    if (!error) return next();
    if (error instanceof multer.MulterError) {
      error.statusCode = error.code === "LIMIT_FILE_SIZE" ? 413 : 400;
      error.message = error.code === "LIMIT_FILE_SIZE"
        ? "Event photos must be 5 MB or smaller."
        : "Invalid photo upload.";
    }
    return next(error);
  });
}

module.exports = uploadEventPhoto;
