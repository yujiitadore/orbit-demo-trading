const fs = require("node:fs");
const path = require("node:path");

const root = path.resolve(__dirname, "..");
const output = path.join(root, "dist");
const publicFiles = ["index.html", "login.html", "register.html", "styles.css", "auth.js", "app.js"];

fs.rmSync(output, { recursive: true, force: true });
fs.mkdirSync(output, { recursive: true });
for (const filename of publicFiles) {
  fs.copyFileSync(path.join(root, filename), path.join(output, filename));
}
fs.copyFileSync(
  path.join(root, "dashboard.html"),
  path.join(root, "netlify", "functions", "dashboard.html"),
);
