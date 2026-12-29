const crypto = require("crypto");
const fs = require("fs");
const path = require("path");
const { Readable } = require("stream");
const { v2: cloudinary } = require("cloudinary");

const uploadDirectory = path.resolve(__dirname, "..", "uploads", "events");
const filenamePattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(jpg|png|webp)$/;

fs.mkdirSync(uploadDirectory, { recursive: true });

function detectImageContentType(buffer) {
  if (!Buffer.isBuffer(buffer)) return null;
  if (buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
    return "image/jpeg";
  }
  if (buffer.length >= 8 && buffer.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) {
    return "image/png";
  }
  if (buffer.length >= 12 && buffer.toString("ascii", 0, 4) === "RIFF" &&
      buffer.toString("ascii", 8, 12) === "WEBP") {
    return "image/webp";
  }
  return null;
}

function detectMediaContentType(buffer) {
  const imageContentType = detectImageContentType(buffer);
  if (imageContentType) return imageContentType;
  if (!Buffer.isBuffer(buffer)) return null;

  if (buffer.length >= 12 && buffer.toString("ascii", 4, 8) === "ftyp") {
    const brands = buffer.toString("ascii", 8, Math.min(buffer.length, 40));
    return brands.includes("qt  ") ? "video/quicktime" : "video/mp4";
  }
  if (buffer.length >= 4 && buffer.subarray(0, 4).equals(Buffer.from([0x1a, 0x45, 0xdf, 0xa3]))) {
    return "video/webm";
  }
  return null;
}

function getCloudinaryClient() {
  const { CLOUDINARY_CLOUD_NAME, CLOUDINARY_API_KEY, CLOUDINARY_API_SECRET } = process.env;
  if (!CLOUDINARY_CLOUD_NAME || !CLOUDINARY_API_KEY || !CLOUDINARY_API_SECRET) {
    const error = new Error("Cloudinary storage is not configured.");
    error.statusCode = 503;
    throw error;
  }

  cloudinary.config({
    cloud_name: CLOUDINARY_CLOUD_NAME,
    api_key: CLOUDINARY_API_KEY,
    api_secret: CLOUDINARY_API_SECRET,
    secure: true,
  });
  return cloudinary;
}

function cloudinaryFailure(message, cause) {
  const error = new Error(message);
  error.statusCode = 502;
  error.cause = cause;
  return error;
}

async function uploadPhoto(buffer) {
  const client = getCloudinaryClient();
  const folder = process.env.CLOUDINARY_FOLDER || "college-events/events";

  return new Promise((resolve, reject) => {
    const uploadStream = client.uploader.upload_stream({
      folder,
      public_id: crypto.randomUUID(),
      resource_type: "image",
      overwrite: false,
      use_filename: false,
      unique_filename: false,
    }, (error, result) => {
      if (error) return reject(cloudinaryFailure("Cloudinary could not store the event photo.", error));
      if (!result || !result.secure_url || !result.public_id) {
        return reject(cloudinaryFailure("Cloudinary returned an incomplete photo result."));
      }
      return resolve({ url: result.secure_url, publicId: result.public_id });
    });

    const source = Readable.from([buffer]);
    source.on("error", (error) => {
      reject(cloudinaryFailure("Could not stream the event photo to Cloudinary.", error));
    });
    uploadStream.on("error", (error) => {
      reject(cloudinaryFailure("Cloudinary photo upload stream failed.", error));
    });
    source.pipe(uploadStream);
  });
}

async function uploadEventMedia(buffer, type, eventId) {
  const client = getCloudinaryClient();
  const rootFolder = process.env.CLOUDINARY_FOLDER || "college-events/events";
  const resourceType = type === "video" ? "video" : "image";
  const label = type === "video" ? "event video" : "event photo";

  return new Promise((resolve, reject) => {
    const uploadStream = client.uploader.upload_stream({
      folder: `${rootFolder}/${eventId}/media`,
      public_id: crypto.randomUUID(),
      resource_type: resourceType,
      overwrite: false,
      use_filename: false,
      unique_filename: false,
    }, (error, result) => {
      if (error) return reject(cloudinaryFailure(`Cloudinary could not store the ${label}.`, error));
      if (!result || !result.secure_url || !result.public_id) {
        return reject(cloudinaryFailure(`Cloudinary returned an incomplete ${label} result.`));
      }
      return resolve({ url: result.secure_url, publicId: result.public_id });
    });

    const source = Readable.from([buffer]);
    source.on("error", (error) => {
      reject(cloudinaryFailure(`Could not stream the ${label} to Cloudinary.`, error));
    });
    uploadStream.on("error", (error) => {
      reject(cloudinaryFailure(`Cloudinary ${label} upload stream failed.`, error));
    });
    source.pipe(uploadStream);
  });
}

async function removeEventMediaAsset(media) {
  if (!media || !media.publicId) {
    throw new Error("Stored event media has no valid Cloudinary identifier.");
  }
  if (!["photo", "video"].includes(media.type)) {
    throw new Error("Stored event media has an invalid type.");
  }

  const resourceType = media.type === "video" ? "video" : "image";
  const result = await getCloudinaryClient().uploader.destroy(media.publicId, {
    resource_type: resourceType,
    invalidate: true,
  }).catch((error) => {
    throw cloudinaryFailure("Cloudinary could not delete the event media.", error);
  });
  if (!result || !["ok", "not found"].includes(result.result)) {
    throw cloudinaryFailure("Cloudinary did not confirm event media deletion.");
  }
}

async function removeFileIfPresent(filePath) {
  try {
    await fs.promises.unlink(filePath);
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
  }
}

async function removePhotoAsset(photo) {
  if (!photo) return;
  if (photo.publicId) {
    const result = await getCloudinaryClient().uploader.destroy(photo.publicId, {
      resource_type: "image",
      invalidate: true,
    }).catch((error) => {
      throw cloudinaryFailure("Cloudinary could not delete the event photo.", error);
    });
    if (!result || !["ok", "not found"].includes(result.result)) {
      throw cloudinaryFailure("Cloudinary did not confirm event photo deletion.");
    }
    return;
  }

  if (typeof photo.filename !== "string" || !filenamePattern.test(photo.filename)) {
    throw new Error("Stored event photo has no valid storage identifier.");
  }
  await removeFileIfPresent(path.join(uploadDirectory, photo.filename));
}

module.exports = {
  uploadDirectory,
  uploadPhoto,
  uploadEventMedia,
  removePhotoAsset,
  removeEventMediaAsset,
  removeFileIfPresent,
  detectImageContentType,
  detectMediaContentType,
};
