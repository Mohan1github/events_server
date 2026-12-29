const Event = require("../models/Event");
const {
  uploadPhoto: uploadToCloudinary,
  removePhotoAsset,
  detectImageContentType,
} = require("../services/eventPhotoStorage");

function fail(statusCode, message) {
  const error = new Error(message);
  error.statusCode = statusCode;
  return error;
}

function canManage(event, user) {
  return user.role === "admin" || event.organizer.equals(user._id);
}

async function loadManagedEvent(req, res, next) {
  const event = await Event.findById(req.params.eventId);
  if (!event) throw fail(404, "Event not found.");
  if (!canManage(event, req.user)) throw fail(403, "You can only manage photos for your own events.");
  req.event = event;
  next();
}

async function uploadPhoto(req, res) {
  if (!req.file) throw fail(400, "Upload one image using the 'photo' form field.");

  const contentType = detectImageContentType(req.file.buffer);
  if (!contentType || contentType !== req.file.mimetype) {
    throw fail(400, "Uploaded file content does not match a supported image format.");
  }

  const uploadedPhoto = await uploadToCloudinary(req.file.buffer);
  const previousPhoto = req.event.photo;
  req.event.photo = {
    url: uploadedPhoto.url,
    publicId: uploadedPhoto.publicId,
    contentType,
    size: req.file.size,
  };

  try {
    await req.event.save();
  } catch (error) {
    try {
      await removePhotoAsset(req.event.photo);
    } catch (cleanupError) {
      console.error("Could not remove Cloudinary photo after database save failed:", cleanupError);
    }
    throw error;
  }

  let warning;
  try {
    await removePhotoAsset(previousPhoto);
  } catch (error) {
    console.error("Could not remove replaced event photo from storage:", error);
    warning = "Photo was saved, but the previous photo could not be removed from storage.";
  }
  return res.status(previousPhoto ? 200 : 201).json({
    success: true,
    data: { photo: req.event.photo },
    ...(warning ? { warning } : {}),
  });
}

async function deletePhoto(req, res) {
  if (!req.event.photo) throw fail(404, "This event has no photo.");
  const previousPhoto = req.event.photo;
  req.event.photo = null;
  await req.event.save();

  let warning;
  try {
    await removePhotoAsset(previousPhoto);
  } catch (error) {
    console.error("Could not remove deleted event photo from storage:", error);
    warning = "Photo was removed from the event, but its stored asset could not be deleted.";
  }
  return res.status(200).json({
    success: true,
    message: "Event photo deleted.",
    ...(warning ? { warning } : {}),
  });
}

module.exports = { loadManagedEvent, uploadPhoto, deletePhoto };
