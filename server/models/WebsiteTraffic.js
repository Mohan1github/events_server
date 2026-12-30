const mongoose = require("mongoose");

const websiteTrafficSchema = new mongoose.Schema({
  date: { type: String, required: true, unique: true, match: /^\d{4}-\d{2}-\d{2}$/ },
  requests: { type: Number, required: true, default: 0, min: 0 },
}, { timestamps: true });

module.exports = mongoose.model("WebsiteTraffic", websiteTrafficSchema);
