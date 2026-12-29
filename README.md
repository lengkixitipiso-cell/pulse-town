# PULSE TOWN — Render starter

This package adapts the existing PULSE TOWN public website to a Node.js/Express Web Service on Render.

## Included
- `public/`: public-facing PULSE TOWN website and logo.
- `server/index.js`: same-origin Express server, Discord OAuth login, session cookie, public Discord status endpoint, and whitelist notification to a Discord channel.
- `bot/`: existing Discord bot starter (separate Render Background Worker if/when you choose to host it).

## Deploy the website/API as a Render Web Service
- Runtime: Node
- Build Command: `npm install`
- Start Command: `npm start`
- Root Directory: leave blank
- Instance: Free for testing

## Environment Variables (Render → Environment)
- `APP_BASE_URL`: your Render service URL, e.g. `https://pulse-town.onrender.com` (no trailing slash)
- `DISCORD_CLIENT_ID`: Discord Developer Portal application/client ID
- `DISCORD_CLIENT_SECRET`: Discord OAuth2 client secret (Secret)
- `DISCORD_GUILD_ID`: Discord server ID
- `DISCORD_APPLICATION_CHANNEL_ID`: channel ID where whitelist applications should be posted
- `DISCORD_BOT_TOKEN`: bot token (Secret)
- `SESSION_SECRET`: long random secret (Secret; use 32+ random characters)

## Discord OAuth setup
After the first successful Render deploy, copy the service URL and set `APP_BASE_URL` to it. In Discord Developer Portal → OAuth2 → Redirects, add exactly:
`https://YOUR-RENDER-SERVICE.onrender.com/auth/discord/callback`
The redirect URI must match `APP_BASE_URL` plus `/auth/discord/callback` exactly.

The bot must be in your Discord server and have permission to view the application channel and send messages there. Keep bot token and OAuth client secret only in Render Environment Variables. Never commit `.env` or tokens to GitHub.

## Current functional scope / important limits
- Public website is served by the same Web Service.
- Discord OAuth uses `identify` and a signed HttpOnly session cookie.
- Authenticated users can submit whitelist forms; the server posts the application to the configured Discord channel.
- Applications are marked as pending in the Discord notification. This starter does not yet persist applications in a database, provide staff approval buttons, or grant a role automatically. Those need a database and a protected approval workflow before public production use.
- The separate bot starter is not required for the web server to send channel messages (the bot token is used server-side), but a bot process is needed for bot presence/commands. Render Background Workers generally require a paid instance; Free Web Services sleep after inactivity and are not suitable for guaranteeing a 24/7 bot.
- The site currently contains a sample Discord invite URL in `public/index.html`; replace it with your actual invite before publishing.
