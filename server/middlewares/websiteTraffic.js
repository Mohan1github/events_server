const WebsiteTraffic = require("../models/WebsiteTraffic");
let databaseUnavailableLogged = false;

function websiteTraffic(req, res, next) {
  const path = req.originalUrl.split("?")[0];
  if (req.method === "OPTIONS" ||
      path === "/api/admin" ||
      path.startsWith("/api/admin/") ||
      path === "/api/payments/webhook") {
    return next();
  }

  res.once("finish", () => {
    if (WebsiteTraffic.db.readyState !== 1) {
      if (!databaseUnavailableLogged) {
        console.error("Could not record API traffic: MongoDB is not connected.");
        databaseUnavailableLogged = true;
      }
      return;
    }
    databaseUnavailableLogged = false;

    const date = new Date().toISOString().slice(0, 10);
    WebsiteTraffic.updateOne(
      { date },
      { $inc: { requests: 1 }, $setOnInsert: { date } },
      { upsert: true }
    ).catch((error) => {
      console.error("Could not record API traffic:", error);
    });
  });
  return next();
}

module.exports = websiteTraffic;
