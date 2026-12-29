const Event = require("../models/Event");
const eventMediaStorage = require("../services/eventPhotoStorage");

const MAX_PHOTO_SIZE = 5 * 1024 * 1024;
const MAX_VIDEO_SIZE = 50 * 1024 * 1024;

function fail(statusCode, message) {
  const error = new Error(message);
  error.statusCode = statusCode;
  return error;
}

function canManage(event, user) {
  return user.role === "admin" || event.organizer.equals(user._id);
}

function ensureEventHasEnded(event) {
  if (event.status !== "published" || event.endAt > new Date()) {
    throw fail(409, "Post-event media can only be managed after a published event has ended.");
  }
}

async function loadManagedEndedEvent(req, res, next) {
  const event = await Event.findById(req.params.eventId);
  if (!event) throw fail(404, "Event not found.");
  if (!canManage(event, req.user)) throw fail(403, "You can only manage media for your own events.");
  ensureEventHasEnded(event);
  req.event = event;
  next();
}

async function uploadMedia(req, res) {
  if (!req.file) throw fail(400, "Upload one photo or video using the 'file' form field.");
  if (req.file.size > MAX_VIDEO_SIZE) throw fail(413, "Event media files must be 50 MB or smaller.");

  const contentType = eventMediaStorage.detectMediaContentType(req.file.buffer);
  if (!contentType || contentType !== req.file.mimetype) {
    throw fail(400, "Uploaded file content does not match a supported photo or video format.");
  }

  const type = contentType.startsWith("video/") ? "video" : "photo";
  if (type === "photo" && req.file.size > MAX_PHOTO_SIZE) {
    throw fail(413, "Event photos must be 5 MB or smaller.");
  }

  const uploaded = await eventMediaStorage.uploadEventMedia(req.file.buffer, type, req.event.id);
  req.event.media.push({
    type,
    url: uploaded.url,
    publicId: uploaded.publicId,
    contentType,
    size: req.file.size,
  });
  const media = req.event.media[req.event.media.length - 1];

  try {
    await req.event.save();
  } catch (error) {
    try {
      await eventMediaStorage.removeEventMediaAsset(media);
    } catch (cleanupError) {
      console.error("Could not remove uploaded event media after database save failed:", cleanupError);
    }
    throw error;
  }

  return res.status(201).json({ success: true, data: { media } });
}

async function deleteMedia(req, res) {
  const mediaIndex = req.event.media.findIndex((media) => media.id === req.params.mediaId);
  if (mediaIndex === -1) throw fail(404, "Event media not found.");

  const [media] = req.event.media.splice(mediaIndex, 1);
  await req.event.save();

  let warning;
  try {
    await eventMediaStorage.removeEventMediaAsset(media);
  } catch (error) {
    console.error("Could not remove deleted event media from storage:", error);
    warning = "Media was removed from the event, but its stored asset could not be deleted.";
  }

  return res.status(200).json({
    success: true,
    message: "Event media deleted.",
    ...(warning ? { warning } : {}),
  });
}

module.exports = { loadManagedEndedEvent, uploadMedia, deleteMedia };
