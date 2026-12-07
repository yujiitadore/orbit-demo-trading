# Orbit demo trading site

Orbit is a demo-only trading interface. Quotes and contract results are simulated; the site does not connect to a broker and does not accept deposits or place real orders.

## Run locally

Requires Node.js 18 or later.

```sh
npm install
npm start
```

Copy `.env.example` to `.env`, set a random `SESSION_SECRET` (at least 32 characters), then run the commands. Open `http://localhost:3000`. New users can create an account from the registration screen, then sign in to open the dashboard.

The server stores user accounts, sessions, and encrypted Deriv OAuth tokens in `data/orbit.sqlite`. Passwords are stored as salted scrypt hashes. Sessions use an HTTP-only, same-site cookie and are persisted in SQLite. Set `SESSION_SECRET` to a strong random value before production deployment; production mode refuses to start without one.

## Deriv demo integration

The optional provider connection uses Deriv's OAuth 2.0 authorization-code flow with PKCE and requests only the `trade` scope. It lists USD demo Options accounts, refuses real accounts, and requests a demo-only WebSocket OTP. Register an OAuth app in the [Deriv developer dashboard](https://developers.deriv.com/) and set `DERIV_CLIENT_ID` and `DERIV_REDIRECT_URI` in `.env`. Register the exact callback URL with Deriv. For local testing, use `http://localhost:3000/api/deriv/callback`; production callbacks must use HTTPS. The server does not need or accept a user's Deriv password or PAT.

The Markets page uses Deriv's public WebSocket tick feed and does not place trades. Set the numeric `DERIV_APP_ID` from your Deriv application in `.env` to enable live quotes. This is separate from the OAuth client ID; without it, the page clearly reports that live quotes are not configured.

Connect only a Deriv demo account in this build. The OAuth token is encrypted at rest; Deriv's current OAuth flow does not provide a refresh token, so users must reconnect after expiry.

## Netlify deployment

The Netlify build serves the public pages as static files and routes the protected dashboard and API through a Netlify Function. User accounts, sessions, and encrypted Deriv connections use PostgreSQL in production; the local SQLite database is only for local development. Do not deploy with an empty `DATABASE_URL`.

1. Create a PostgreSQL database with a managed provider such as [Neon](https://neon.tech/). Copy its pooled PostgreSQL connection string.
2. In Netlify, import `yujiitadore/orbit-demo-trading` from GitHub. Netlify reads `netlify.toml`; its build command is `npm run build:netlify` and publish directory is `dist`.
3. Add these environment variables in the Netlify site settings before the first deploy:
   - `DATABASE_URL`: the managed PostgreSQL connection string.
   - `SESSION_SECRET`: a unique random value of at least 32 characters.
   - `NODE_ENV`: `production`.
   - `DERIV_APP_ID`: optional numeric ID for the public market-data feed.
4. Deploy, then update `DERIV_REDIRECT_URI` in Netlify and the registered Deriv OAuth app to `https://<your-site-domain>/api/deriv/callback`. Set `DERIV_CLIENT_ID` in Netlify if enabling the optional demo-account OAuth flow.

The `dist` build deliberately excludes `dashboard.html`; `/app` is served only after server-side authentication. Netlify cannot persist the SQLite file, so keep `DATABASE_URL` configured. The Netlify deployment needs to be tested after a database is attached; there is no production database URL in the repository.

## Current authentication scope

Email/password registration, sign-in, sign-out, CSRF checks, and basic authentication rate limits are implemented. Email confirmation and password recovery are not available because no email-delivery service is configured. This is not approved for live-money trading. Before operating a public service, obtain independent legal/compliance advice for each target jurisdiction and complete security, privacy, backup/retention, HTTPS, and production-monitoring work.
