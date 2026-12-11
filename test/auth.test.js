const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { after, before, test } = require("node:test");

const databasePath = path.join(os.tmpdir(), `orbit-auth-${process.pid}.sqlite`);
process.env.ORBIT_DB_PATH = databasePath;
process.env.SESSION_SECRET = "test-session-secret-that-is-long-enough-for-tests";
process.env.DERIV_CLIENT_ID = "test-deriv-client";
process.env.DERIV_APP_ID = "";
process.env.DERIV_REDIRECT_URI = "http://localhost:3000/api/deriv/callback";

const { app, database } = require("../server");
let server;
let origin;
let cookie = "";

async function request(url, options = {}) {
  const headers = new Headers(options.headers || {});
  if (cookie) headers.set("Cookie", cookie);
  const response = await fetch(`${origin}${url}`, { ...options, headers, redirect: "manual" });
  const setCookie = response.headers.get("set-cookie");
  if (setCookie) cookie = setCookie.split(";")[0];
  return response;
}

async function csrfToken() {
  const response = await request("/api/csrf");
  assert.equal(response.status, 200);
  return (await response.json()).csrfToken;
}

before(async () => {
  server = app.listen(0);
  await new Promise((resolve) => server.once("listening", resolve));
  origin = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
  server.closeAllConnections();
  await new Promise((resolve) => server.close(resolve));
  database.close();
  for (const suffix of ["", "-shm", "-wal"]) {
    const file = `${databasePath}${suffix}`;
    if (fs.existsSync(file)) fs.unlinkSync(file);
  }
});

test("registers, authenticates, protects and logs out an account", async () => {
  const noCsrf = await request("/api/auth/register", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ name: "Orbit Tester", email: "tester@example.invalid", password: "A-long-demo-passphrase-123" }),
  });
  assert.equal(noCsrf.status, 403);

  const initialToken = await csrfToken();
  const registration = await request("/api/auth/register", {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-CSRF-Token": initialToken },
    body: JSON.stringify({ name: "Orbit Tester", email: "tester@example.invalid", password: "A-long-demo-passphrase-123" }),
  });
  assert.equal(registration.status, 201);
  const registered = await registration.json();
  assert.deepEqual(registered.user, {
    id: 1,
    name: "Orbit Tester",
    email: "tester@example.invalid",
  });
  assert.equal(typeof registered.csrfToken, "string");
  assert.equal(Object.hasOwn(registered, "password_hash"), false);

  const me = await request("/api/me");
  assert.equal(me.status, 200);
  assert.equal((await me.json()).user.email, "tester@example.invalid");

  const duplicate = await request("/api/auth/register", {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-CSRF-Token": registered.csrfToken },
    body: JSON.stringify({ name: "Another Tester", email: "TESTER@example.invalid", password: "A-different-demo-passphrase-123" }),
  });
  assert.equal(duplicate.status, 409);

  const logout = await request("/api/auth/logout", {
    method: "POST",
    headers: { "X-CSRF-Token": registered.csrfToken },
  });
  assert.equal(logout.status, 200);
  assert.deepEqual(await logout.json(), { signedOut: true });
  const signedOut = await request("/api/me");
  assert.equal(signedOut.status, 401);
});

test("requires a session to load the dashboard and signs in with the stored password hash", async () => {
  cookie = "";
  const anonymousMarketConfig = await request("/api/market/config");
  assert.equal(anonymousMarketConfig.status, 401);
  const anonymousDashboard = await request("/app");
  assert.equal(anonymousDashboard.status, 302);
  assert.equal(anonymousDashboard.headers.get("location"), "/login");
  assert.equal((await request("/dashboard.html")).status, 404);

  const token = await csrfToken();
  const invalidLogin = await request("/api/auth/login", {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-CSRF-Token": token },
    body: JSON.stringify({ email: "tester@example.invalid", password: "wrong-password" }),
  });
  assert.equal(invalidLogin.status, 401);

  const login = await request("/api/auth/login", {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-CSRF-Token": token },
    body: JSON.stringify({ email: "TESTER@example.invalid", password: "A-long-demo-passphrase-123" }),
  });
  assert.equal(login.status, 200);
  const loginResult = await login.json();
  assert.equal(loginResult.user.name, "Orbit Tester");
  const marketConfig = await request("/api/market/config");
  assert.equal(marketConfig.status, 200);
  assert.deepEqual(await marketConfig.json(), { appId: null });
  process.env.DERIV_APP_ID = "12345";
  const configuredMarket = await request("/api/market/config");
  assert.deepEqual(await configuredMarket.json(), { appId: "12345" });
  process.env.DERIV_APP_ID = "";
  const dashboard = await request("/app");
  assert.equal(dashboard.status, 200);
  assert.match(await dashboard.text(), /Demo trading terminal/);

  const originalFetch = global.fetch;
  let otpUrl = "wss://api.derivws.com/trading/v1/options/ws/demo?otp=one-time-demo-otp";
  global.fetch = async (input, options) => {
    const url = String(input);
    if (url === "https://auth.deriv.com/oauth2/token") {
      return new Response(JSON.stringify({ access_token: "deriv-token-for-tests", expires_in: 3600 }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }
    if (url === "https://api.derivws.com/trading/v1/options/accounts") {
      assert.equal(new Headers(options.headers).get("authorization"), "Bearer deriv-token-for-tests");
      return new Response(JSON.stringify({ data: [
        { account_id: "DEMO123", account_type: "demo", currency: "USD", balance: 10000 },
        { account_id: "REAL123", account_type: "real", currency: "USD", balance: 100 },
        { account_id: "DEMOEUR", account_type: "demo", currency: "EUR", balance: 10000 },
      ] }), { status: 200, headers: { "Content-Type": "application/json" } });
    }
    if (url === "https://api.derivws.com/trading/v1/options/accounts/DEMO123/otp") {
      return new Response(JSON.stringify({
        data: { url: otpUrl },
      }), { status: 200, headers: { "Content-Type": "application/json" } });
    }
    return originalFetch(input, options);
  };

  try {
    const connect = await request("/api/deriv/connect");
    assert.equal(connect.status, 302);
    const authorization = new URL(connect.headers.get("location"));
    assert.equal(authorization.hostname, "auth.deriv.com");
    assert.equal(authorization.searchParams.get("scope"), "trade");
    assert.equal(authorization.searchParams.get("code_challenge_method"), "S256");
    const callback = await request(`/api/deriv/callback?code=one-time-code&state=${authorization.searchParams.get("state")}`);
    assert.equal(callback.status, 302);
    assert.equal(callback.headers.get("location"), "/app?deriv=authorized");
    const storedToken = database.prepare("SELECT token_ciphertext FROM deriv_connections WHERE user_id = 1").get();
    assert.ok(storedToken.token_ciphertext);
    assert.equal(storedToken.token_ciphertext.includes("deriv-token-for-tests"), false);

    const accounts = await request("/api/deriv/accounts");
    assert.deepEqual((await accounts.json()).accounts, [
      { id: "DEMO123", type: "demo", currency: "USD", balance: 10000 },
    ]);

    const realAccount = await request("/api/deriv/account", {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-CSRF-Token": loginResult.csrfToken },
      body: JSON.stringify({ accountId: "REAL123" }),
    });
    assert.equal(realAccount.status, 403);

    const selectDemo = await request("/api/deriv/account", {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-CSRF-Token": loginResult.csrfToken },
      body: JSON.stringify({ accountId: "DEMO123" }),
    });
    assert.equal(selectDemo.status, 200);

    const websocket = await request("/api/deriv/ws-url", {
      method: "POST",
      headers: { "X-CSRF-Token": loginResult.csrfToken },
    });
    assert.equal(websocket.status, 200);
    assert.equal(new URL((await websocket.json()).url).pathname, "/trading/v1/options/ws/demo");

    otpUrl = "wss://api.derivws.com/trading/v1/options/ws/real?otp=not-allowed";
    const rejectedRealSocket = await request("/api/deriv/ws-url", {
      method: "POST",
      headers: { "X-CSRF-Token": loginResult.csrfToken },
    });
    assert.equal(rejectedRealSocket.status, 502);

    const disconnect = await request("/api/deriv/disconnect", {
      method: "POST",
      headers: { "X-CSRF-Token": loginResult.csrfToken },
    });
    assert.equal(disconnect.status, 200);
  } finally {
    global.fetch = originalFetch;
  }
});
