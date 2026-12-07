const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const { promisify } = require("node:util");
require("dotenv").config();
const express = require("express");
const session = require("express-session");
const rateLimit = require("express-rate-limit").rateLimit;
const helmet = require("helmet");
const Database = require("better-sqlite3");

const scrypt = promisify(crypto.scrypt);
const app = express();
const databasePath = process.env.ORBIT_DB_PATH || path.join(__dirname, "data", "orbit.sqlite");
const production = process.env.NODE_ENV === "production";
const sessionSecret = process.env.SESSION_SECRET || (!production && crypto.randomBytes(48).toString("hex"));
const sessionCookieName = "orbit.sid";
const sessionMaxAge = 7 * 24 * 60 * 60 * 1000;

if (!sessionSecret || sessionSecret.length < 32) {
  throw new Error("Set SESSION_SECRET to a random value of at least 32 characters.");
}

fs.mkdirSync(path.dirname(databasePath), { recursive: true });
const database = new Database(databasePath);
database.pragma("journal_mode = WAL");
database.pragma("foreign_keys = ON");
database.exec(`
  CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    email TEXT NOT NULL UNIQUE COLLATE NOCASE,
    password_salt TEXT NOT NULL,
    password_hash TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  );
  CREATE TABLE IF NOT EXISTS sessions (
    sid TEXT PRIMARY KEY,
    expires_at INTEGER NOT NULL,
    data TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS sessions_expires_at ON sessions(expires_at);
  CREATE TABLE IF NOT EXISTS deriv_connections (
    user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
    token_ciphertext TEXT NOT NULL,
    token_iv TEXT NOT NULL,
    token_tag TEXT NOT NULL,
    token_expires_at INTEGER NOT NULL,
    account_id TEXT,
    currency TEXT
  );
`);

class SQLiteSessionStore extends session.Store {
  get(sid, callback) {
    try {
      const row = database.prepare("SELECT expires_at, data FROM sessions WHERE sid = ?").get(sid);
      if (!row) return callback(null, null);
      if (row.expires_at <= Date.now()) {
        database.prepare("DELETE FROM sessions WHERE sid = ?").run(sid);
        return callback(null, null);
      }
      return callback(null, JSON.parse(row.data));
    } catch (error) {
      return callback(error);
    }
  }

  set(sid, sessionData, callback = () => {}) {
    try {
      const expiresAt = sessionData.cookie?.expires
        ? new Date(sessionData.cookie.expires).getTime()
        : Date.now() + sessionMaxAge;
      database.prepare(`
        INSERT INTO sessions (sid, expires_at, data) VALUES (?, ?, ?)
        ON CONFLICT(sid) DO UPDATE SET expires_at = excluded.expires_at, data = excluded.data
      `).run(sid, expiresAt, JSON.stringify(sessionData));
      callback(null);
    } catch (error) {
      callback(error);
    }
  }

  touch(sid, sessionData, callback = () => {}) {
    try {
      const expiresAt = sessionData.cookie?.expires
        ? new Date(sessionData.cookie.expires).getTime()
        : Date.now() + sessionMaxAge;
      database.prepare("UPDATE sessions SET expires_at = ? WHERE sid = ?").run(expiresAt, sid);
      callback(null);
    } catch (error) {
      callback(error);
    }
  }

  destroy(sid, callback = () => {}) {
    try {
      database.prepare("DELETE FROM sessions WHERE sid = ?").run(sid);
      callback(null);
    } catch (error) {
      callback(error);
    }
  }
}

app.disable("x-powered-by");
app.use(helmet({
  contentSecurityPolicy: {
    directives: {
      defaultSrc: ["'self'"],
      baseUri: ["'self'"],
      connectSrc: ["'self'", "wss://api.derivws.com", "wss://ws.derivws.com"],
      fontSrc: ["'self'", "https://fonts.gstatic.com"],
      formAction: ["'self'"],
      frameAncestors: ["'none'"],
      imgSrc: ["'self'", "data:"],
      scriptSrc: ["'self'"],
      styleSrc: ["'self'", "https://fonts.googleapis.com"],
    },
  },
}));
app.use(express.json({ limit: "10kb", type: "application/json" }));
app.use(session({
  name: sessionCookieName,
  secret: sessionSecret,
  store: new SQLiteSessionStore(),
  resave: false,
  saveUninitialized: false,
  rolling: true,
  cookie: {
    httpOnly: true,
    sameSite: "lax",
    secure: production,
    maxAge: sessionMaxAge,
  },
}));

const authRateLimit = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 10,
  standardHeaders: "draft-7",
  legacyHeaders: false,
  handler: (_req, res) => res.status(429).json({ error: "Too many attempts. Please wait a while and try again." }),
});

function asyncRoute(handler) {
  return (req, res, next) => Promise.resolve(handler(req, res, next)).catch(next);
}

function sendPage(filename) {
  return (_req, res) => res.sendFile(path.join(__dirname, filename));
}

function requireAuthentication(req, res, next) {
  if (!req.session.userId) {
    return req.path.startsWith("/api/")
      ? res.status(401).json({ error: "Sign in to continue." })
      : res.redirect("/login");
  }
  const user = database.prepare("SELECT id, name, email FROM users WHERE id = ?").get(req.session.userId);
  if (!user) {
    return req.session.destroy((error) => {
      if (error) return next(error);
      res.clearCookie(sessionCookieName, { httpOnly: true, sameSite: "lax", secure: production });
      return req.path.startsWith("/api/")
        ? res.status(401).json({ error: "Sign in to continue." })
        : res.redirect("/login");
    });
  }
  req.user = user;
  next();
}

function requireCsrf(req, res, next) {
  const provided = req.get("x-csrf-token");
  const expected = req.session.csrfToken;
  if (!provided || !expected) return res.status(403).json({ error: "Refresh the page and try again." });
  const providedBuffer = Buffer.from(provided);
  const expectedBuffer = Buffer.from(expected);
  if (providedBuffer.length !== expectedBuffer.length || !crypto.timingSafeEqual(providedBuffer, expectedBuffer)) {
    return res.status(403).json({ error: "Refresh the page and try again." });
  }
  next();
}

function setCsrfToken(req) {
  req.session.csrfToken = crypto.randomBytes(32).toString("hex");
  return req.session.csrfToken;
}

function regenerateSession(req) {
  return new Promise((resolve, reject) => {
    req.session.regenerate((error) => (error ? reject(error) : resolve()));
  });
}

function saveSession(req) {
  return new Promise((resolve, reject) => {
    req.session.save((error) => (error ? reject(error) : resolve()));
  });
}

async function hashPassword(password, salt = crypto.randomBytes(16).toString("hex")) {
  const derivedKey = await scrypt(password, salt, 64);
  return { salt, hash: derivedKey.toString("hex") };
}

async function verifyPassword(password, salt, expectedHash) {
  const actual = await scrypt(password, salt, 64);
  const expected = Buffer.from(expectedHash, "hex");
  return actual.length === expected.length && crypto.timingSafeEqual(actual, expected);
}

function publicUser(user) {
  return { id: user.id, name: user.name, email: user.email };
}

function derivConfiguration() {
  const clientId = process.env.DERIV_CLIENT_ID;
  const redirectUri = process.env.DERIV_REDIRECT_URI;
  if (!clientId || !redirectUri) return null;
  let redirect;
  try {
    redirect = new URL(redirectUri);
  } catch {
    return null;
  }
  if (production && redirect.protocol !== "https:") return null;
  return { clientId, redirectUri };
}

function encryptDerivToken(token) {
  const key = crypto.createHmac("sha256", sessionSecret).update("orbit:deriv-token:v1").digest();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", key, iv);
  const ciphertext = Buffer.concat([cipher.update(token, "utf8"), cipher.final()]);
  return {
    ciphertext: ciphertext.toString("base64"),
    iv: iv.toString("base64"),
    tag: cipher.getAuthTag().toString("base64"),
  };
}

function decryptDerivToken(connection) {
  const key = crypto.createHmac("sha256", sessionSecret).update("orbit:deriv-token:v1").digest();
  const decipher = crypto.createDecipheriv("aes-256-gcm", key, Buffer.from(connection.token_iv, "base64"));
  decipher.setAuthTag(Buffer.from(connection.token_tag, "base64"));
  return Buffer.concat([
    decipher.update(Buffer.from(connection.token_ciphertext, "base64")),
    decipher.final(),
  ]).toString("utf8");
}

function derivConnection(userId) {
  const connection = database.prepare("SELECT * FROM deriv_connections WHERE user_id = ?").get(userId);
  if (!connection || connection.token_expires_at <= Date.now()) return null;
  return { ...connection, accessToken: decryptDerivToken(connection) };
}

class DerivApiError extends Error {}

async function derivJsonRequest(url, options = {}) {
  let response;
  try {
    response = await fetch(url, { ...options, signal: AbortSignal.timeout(12000) });
  } catch {
    throw new DerivApiError("Deriv could not be reached. Please try again.");
  }
  let body;
  try {
    body = await response.json();
  } catch {
    throw new DerivApiError("Deriv returned an unreadable response.");
  }
  if (!response.ok) {
    const message = body?.errors?.[0]?.message;
    throw new DerivApiError(typeof message === "string" ? message : `Deriv request failed (${response.status}).`);
  }
  return body;
}

function getDemoAccounts(response) {
  const accounts = response?.data?.accounts
    || (Array.isArray(response?.data) ? response.data : null)
    || response?.accounts
    || [];
  if (!Array.isArray(accounts)) return [];
  return accounts
    .filter((account) => account?.account_type === "demo"
      && account.currency === "USD"
      && typeof account.account_id === "string")
    .map((account) => ({
      id: account.account_id,
      currency: typeof account.currency === "string" ? account.currency : "",
      balance: Number.isFinite(Number(account.balance)) ? Number(account.balance) : null,
    }));
}

async function fetchDerivAccounts(accessToken) {
  const response = await derivJsonRequest("https://api.derivws.com/trading/v1/options/accounts", {
    headers: { Authorization: `Bearer ${accessToken}` },
  });
  return getDemoAccounts(response);
}

function sendDerivError(error, _req, res, next) {
  if (!(error instanceof DerivApiError)) return next(error);
  res.status(502).json({ error: error.message });
}

app.get("/", (_req, res) => res.redirect("/home"));
app.get("/home", sendPage("index.html"));
app.get("/login", (req, res, next) => req.session.userId
  ? requireAuthentication(req, res, () => res.redirect("/app"))
  : next(), sendPage("login.html"));
app.get("/register", (req, res, next) => req.session.userId
  ? requireAuthentication(req, res, () => res.redirect("/app"))
  : next(), sendPage("register.html"));
app.get("/app", requireAuthentication, sendPage("dashboard.html"));
app.get("/styles.css", sendPage("styles.css"));
app.get("/app.js", sendPage("app.js"));
app.get("/auth.js", sendPage("auth.js"));

app.get("/api/csrf", (req, res) => {
  res.set("Cache-Control", "no-store");
  res.json({ csrfToken: req.session.csrfToken || setCsrfToken(req) });
});

app.post("/api/auth/register", authRateLimit, requireCsrf, asyncRoute(async (req, res) => {
  const name = typeof req.body.name === "string" ? req.body.name.trim().replace(/\s+/g, " ") : "";
  const email = typeof req.body.email === "string" ? req.body.email.trim().toLowerCase() : "";
  const password = typeof req.body.password === "string" ? req.body.password : "";

  if (name.length < 2 || name.length > 80) {
    return res.status(400).json({ error: "Enter a name between 2 and 80 characters." });
  }
  if (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return res.status(400).json({ error: "Enter a valid email address." });
  }
  if (password.length < 12 || Buffer.byteLength(password, "utf8") > 128) {
    return res.status(400).json({ error: "Use a password between 12 and 128 bytes." });
  }

  const { salt, hash } = await hashPassword(password);
  let inserted;
  try {
    inserted = database.prepare(
      "INSERT INTO users (name, email, password_salt, password_hash) VALUES (?, ?, ?, ?)",
    ).run(name, email, salt, hash);
  } catch (error) {
    if (error.code === "SQLITE_CONSTRAINT_UNIQUE") {
      return res.status(409).json({ error: "An account with that email already exists." });
    }
    throw error;
  }

  await regenerateSession(req);
  req.session.userId = Number(inserted.lastInsertRowid);
  const user = { id: Number(inserted.lastInsertRowid), name, email };
  const csrfToken = setCsrfToken(req);
  await saveSession(req);
  res.status(201).json({ user, csrfToken });
}));

app.post("/api/auth/login", authRateLimit, requireCsrf, asyncRoute(async (req, res) => {
  const email = typeof req.body.email === "string" ? req.body.email.trim().toLowerCase() : "";
  const password = typeof req.body.password === "string" ? req.body.password : "";
  const user = database.prepare(
    "SELECT id, name, email, password_salt, password_hash FROM users WHERE email = ?",
  ).get(email);
  const passwordIsValid = user
    ? await verifyPassword(password, user.password_salt, user.password_hash)
    : await verifyPassword(password, "00000000000000000000000000000000", "0".repeat(128));
  if (!user || !passwordIsValid) return res.status(401).json({ error: "Email or password is incorrect." });

  await regenerateSession(req);
  req.session.userId = user.id;
  const csrfToken = setCsrfToken(req);
  await saveSession(req);
  res.json({ user: publicUser(user), csrfToken });
}));

app.post("/api/auth/logout", requireAuthentication, requireCsrf, (req, res, next) => {
  req.session.destroy((error) => {
    if (error) return next(error);
    res.clearCookie(sessionCookieName, { httpOnly: true, sameSite: "lax", secure: production });
    res.json({ signedOut: true });
  });
});

app.get("/api/me", requireAuthentication, (req, res) => {
  res.set("Cache-Control", "no-store");
  res.json({ user: publicUser(req.user) });
});

app.get("/api/market/config", requireAuthentication, (req, res) => {
  const appId = (process.env.DERIV_APP_ID || "").trim();
  res.set("Cache-Control", "no-store");
  res.json({ appId: /^\d{1,12}$/.test(appId) ? appId : null });
});

app.get("/api/deriv/status", requireAuthentication, (req, res) => {
  const connection = database.prepare(
    "SELECT token_expires_at, account_id, currency FROM deriv_connections WHERE user_id = ?",
  ).get(req.user.id);
  const configured = derivConfiguration() !== null;
  const authorized = Boolean(connection && connection.token_expires_at > Date.now());
  res.set("Cache-Control", "no-store");
  res.json({
    configured,
    authorized,
    connected: Boolean(authorized && connection.account_id),
    accountId: authorized ? connection.account_id : null,
    currency: authorized ? connection.currency : null,
  });
});

app.get("/api/deriv/connect", requireAuthentication, (req, res, next) => {
  const config = derivConfiguration();
  if (!config) return res.redirect("/app?deriv=setup-required");
  const state = crypto.randomBytes(32).toString("hex");
  const verifier = crypto.randomBytes(48).toString("base64url");
  const challenge = crypto.createHash("sha256").update(verifier).digest("base64url");
  req.session.derivOAuth = { state, verifier, createdAt: Date.now() };
  const authorize = new URL("https://auth.deriv.com/oauth2/auth");
  authorize.searchParams.set("response_type", "code");
  authorize.searchParams.set("client_id", config.clientId);
  authorize.searchParams.set("redirect_uri", config.redirectUri);
  authorize.searchParams.set("scope", "trade");
  authorize.searchParams.set("state", state);
  authorize.searchParams.set("code_challenge", challenge);
  authorize.searchParams.set("code_challenge_method", "S256");
  req.session.save((error) => {
    if (error) return next(error);
    res.redirect(authorize.toString());
  });
});

app.get("/api/deriv/callback", requireAuthentication, asyncRoute(async (req, res) => {
  const oauth = req.session.derivOAuth;
  delete req.session.derivOAuth;
  if (req.query.error) {
    await saveSession(req);
    return res.redirect("/app?deriv=cancelled");
  }
  const returnedState = typeof req.query.state === "string" ? req.query.state : "";
  const expectedState = oauth?.state || "";
  const stateMatches = returnedState.length === expectedState.length
    && returnedState.length > 0
    && crypto.timingSafeEqual(Buffer.from(returnedState), Buffer.from(expectedState));
  if (!stateMatches || !oauth || Date.now() - oauth.createdAt > 10 * 60 * 1000) {
    await saveSession(req);
    return res.redirect("/app?deriv=invalid-state");
  }
  const code = typeof req.query.code === "string" ? req.query.code : "";
  const config = derivConfiguration();
  if (!code || !config) {
    await saveSession(req);
    return res.redirect("/app?deriv=setup-required");
  }

  const tokenResponse = await derivJsonRequest("https://auth.deriv.com/oauth2/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "authorization_code",
      client_id: config.clientId,
      code,
      code_verifier: oauth.verifier,
      redirect_uri: config.redirectUri,
    }),
  });
  const accessToken = tokenResponse.access_token;
  const expiresIn = Number(tokenResponse.expires_in);
  if (typeof accessToken !== "string" || !Number.isFinite(expiresIn) || expiresIn <= 0) {
    throw new DerivApiError("Deriv returned an invalid authorization response.");
  }
  const encrypted = encryptDerivToken(accessToken);
  database.prepare(`
    INSERT INTO deriv_connections
      (user_id, token_ciphertext, token_iv, token_tag, token_expires_at, account_id, currency)
    VALUES (?, ?, ?, ?, ?, NULL, NULL)
    ON CONFLICT(user_id) DO UPDATE SET
      token_ciphertext = excluded.token_ciphertext,
      token_iv = excluded.token_iv,
      token_tag = excluded.token_tag,
      token_expires_at = excluded.token_expires_at,
      account_id = NULL,
      currency = NULL
  `).run(
    req.user.id,
    encrypted.ciphertext,
    encrypted.iv,
    encrypted.tag,
    Date.now() + expiresIn * 1000,
  );
  await saveSession(req);
  res.redirect("/app?deriv=authorized");
}));

app.get("/api/deriv/accounts", requireAuthentication, asyncRoute(async (req, res) => {
  const connection = derivConnection(req.user.id);
  if (!connection) return res.status(401).json({ error: "Reconnect your Deriv account to continue." });
  const accounts = await fetchDerivAccounts(connection.accessToken);
  res.set("Cache-Control", "no-store");
  res.json({ accounts });
}));

app.post("/api/deriv/account", requireAuthentication, requireCsrf, asyncRoute(async (req, res) => {
  const accountId = typeof req.body.accountId === "string" ? req.body.accountId : "";
  if (!accountId || accountId.length > 64) return res.status(400).json({ error: "Choose a valid demo account." });
  const connection = derivConnection(req.user.id);
  if (!connection) return res.status(401).json({ error: "Reconnect your Deriv account to continue." });
  const accounts = await fetchDerivAccounts(connection.accessToken);
  const account = accounts.find((item) => item.id === accountId);
  if (!account) return res.status(403).json({ error: "Only a Deriv demo account can be connected." });
  database.prepare("UPDATE deriv_connections SET account_id = ?, currency = ? WHERE user_id = ?")
    .run(account.id, account.currency, req.user.id);
  res.json({ account });
}));

app.post("/api/deriv/ws-url", requireAuthentication, requireCsrf, asyncRoute(async (req, res) => {
  const connection = derivConnection(req.user.id);
  if (!connection || !connection.account_id) {
    return res.status(409).json({ error: "Connect a Deriv demo account first." });
  }
  const response = await derivJsonRequest(
    `https://api.derivws.com/trading/v1/options/accounts/${encodeURIComponent(connection.account_id)}/otp`,
    {
      method: "POST",
      headers: { Authorization: `Bearer ${connection.accessToken}` },
    },
  );
  const websocketUrl = response?.data?.url;
  let parsedUrl;
  try {
    parsedUrl = new URL(websocketUrl);
  } catch {
    throw new DerivApiError("Deriv returned an invalid demo connection URL.");
  }
  if (parsedUrl.protocol !== "wss:" || parsedUrl.hostname !== "api.derivws.com"
    || !parsedUrl.pathname.endsWith("/trading/v1/options/ws/demo") || !parsedUrl.searchParams.has("otp")) {
    throw new DerivApiError("Deriv did not return a demo-only connection URL.");
  }
  res.set("Cache-Control", "no-store");
  res.json({ url: parsedUrl.toString() });
}));

app.post("/api/deriv/disconnect", requireAuthentication, requireCsrf, (req, res) => {
  database.prepare("DELETE FROM deriv_connections WHERE user_id = ?").run(req.user.id);
  res.json({ disconnected: true });
});

app.use((req, res) => {
  if (req.path.startsWith("/api/")) return res.status(404).json({ error: "Not found." });
  res.status(404).send("Not found");
});

app.use((error, _req, res, _next) => {
  if (error instanceof DerivApiError) return sendDerivError(error, _req, res, _next);
  console.error("Request failed:", error.message);
  if (res.headersSent) return;
  res.status(500).json({ error: "Something went wrong. Please try again." });
});

const cleanupTimer = setInterval(() => {
  database.prepare("DELETE FROM sessions WHERE expires_at <= ?").run(Date.now());
}, 60 * 60 * 1000);
cleanupTimer.unref();

if (require.main === module) {
  const port = Number(process.env.PORT) || 3000;
  app.listen(port, () => console.log(`Orbit is listening on http://localhost:${port}`));
}

module.exports = { app, database, hashPassword, verifyPassword };
