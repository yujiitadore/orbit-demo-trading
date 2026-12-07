const serverless = require("serverless-http");
const { app, databaseReady } = require("../../server");

app.set("trust proxy", 1);
const handler = serverless(app, { basePath: "/.netlify/functions/orbit" });

exports.handler = async (event, context) => {
  const headers = event.headers || {};
  const clientIp = headers["x-nf-client-connection-ip"] || headers["X-Nf-Client-Connection-Ip"]
    || headers["x-forwarded-for"]?.split(",")[0]?.trim();
  if (clientIp) {
    event.requestContext ||= {};
    event.requestContext.identity ||= {};
    event.requestContext.identity.sourceIp ||= clientIp;
    event.requestContext.http ||= {};
    event.requestContext.http.sourceIp ||= clientIp;
  }
  await databaseReady;
  return handler(event, context);
};
