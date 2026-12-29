const multer = require("multer");

const allowedTypes = new Set([
  "image/jpeg",
  "image/png",
  "image/webp",
  "video/mp4",
  "video/webm",
  "video/quicktime",
]);

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 50 * 1024 * 1024, files: 1, fields: 0 },
  fileFilter(req, file, callback) {
    if (!allowedTypes.has(file.mimetype)) {
      const error = new Error("Only JPEG, PNG, WebP, MP4, WebM, and QuickTime media are allowed.");
      error.statusCode = 400;
      return callback(error);
    }
    return callback(null, true);
  },
});

function uploadPostEventMedia(req, res, next) {
  upload.single("file")(req, res, (error) => {
    if (!error) return next();
    if (error instanceof multer.MulterError) {
      error.statusCode = error.code === "LIMIT_FILE_SIZE" ? 413 : 400;
      error.message = error.code === "LIMIT_FILE_SIZE"
        ? "Event media files must be 50 MB or smaller."
        : "Invalid event media upload.";
    }
    return next(error);
  });
}

module.exports = uploadPostEventMedia;
