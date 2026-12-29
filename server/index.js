
import express from 'express';
import crypto from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, '..');
const app = express();

app.set('trust proxy', 1);
app.use(express.json({ limit: '32kb' }));
app.use(express.static(path.join(root, 'public')));

const PORT = process.env.PORT || 3000;

const required = [
  'DISCORD_CLIENT_ID',
  'DISCORD_CLIENT_SECRET',
  'DISCORD_GUILD_ID',
  'DISCORD_APPLICATION_CHANNEL_ID',
  'DISCORD_BOT_TOKEN',
  'SESSION_SECRET'
];

const missing = () => required.filter(k => !process.env[k]);

const baseUrl = () =>
  (process.env.APP_BASE_URL || process.env.RENDER_EXTERNAL_URL || '').replace(/\/$/, '');

const redirectUri = () => `${baseUrl()}/auth/discord/callback`;

const b64 = value => Buffer.from(value).toString('base64url');

const sign = value =>
  crypto
    .createHmac('sha256', process.env.SESSION_SECRET || 'not-configured')
    .update(value)
    .digest('base64url');

const safeEqual = (a, b) => {
  try {
    const x = Buffer.from(String(a));
    const y = Buffer.from(String(b));

    return x.length === y.length && crypto.timingSafeEqual(x, y);
  } catch {
    return false;
  }
};

function readCookies(req) {
  const result = {};

  for (const item of (req.headers.cookie || '').split(';')) {
    const part = item.trim();
    if (!part) continue;

    const i = part.indexOf('=');
    if (i < 0) continue;

    const name = part.slice(0, i);
    const value = part.slice(i + 1);

    try {
      result[name] = decodeURIComponent(value);
    } catch {
      result[name] = '';
    }
  }

  return result;
}

function setCookie(res, name, value, maxAge) {
  res.append(
    'Set-Cookie',
    `${name}=${encodeURIComponent(value)}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${maxAge}`
  );
}

function clearCookie(res, name) {
  res.append(
    'Set-Cookie',
    `${name}=; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=0`
  );
}

function makeSession(user) {
  const payload = b64(
    JSON.stringify({
      id: user.id,
      username: user.username,
      global_name: user.global_name || null,
      exp: Date.now() + 86400000
    })
  );

  return `${payload}.${sign(payload)}`;
}

function getSession(req) {
  const raw = readCookies(req).pt_session || '';
  const [payload, sig] = raw.split('.');

  if (!payload || !sig || !safeEqual(sig, sign(payload))) {
    return null;
  }

  try {
    const data = JSON.parse(
      Buffer.from(payload, 'base64url').toString('utf8')
    );

    return data.exp > Date.now() ? data : null;
  } catch {
    return null;
  }
}

function requireSession(req, res, next) {
  const user = getSession(req);

  if (!user) {
    return res.status(401).json({
      error: 'discord_login_required'
    });
  }

  req.discordUser = user;
  next();
}

// Discord Bot API
async function discordApi(pathname, options = {}) {
  return fetch(`https://discord.com/api/v10${pathname}`, {
    ...options,
    headers: {
      ...(options.headers || {}),
      Authorization: `Bot ${process.env.DISCORD_BOT_TOKEN}`
    }
  });
}

// Health check
app.get('/health', (_req, res) => {
  res.json({
    ok: true,
    service: 'pulse-town'
  });
});

// Discord OAuth Login
app.get('/auth/discord', (_req, res) => {
  const oauthRequired = [
    'DISCORD_CLIENT_ID',
    'DISCORD_CLIENT_SECRET',
    'SESSION_SECRET'
  ];

  if (
    oauthRequired.some(k => !process.env[k]) ||
    !baseUrl()
  ) {
    return res.status(503).send(
      'Discord OAuth ยังตั้งค่าไม่ครบ กรุณาตรวจสอบ Environment Variables ใน Render'
    );
  }

  const state = crypto.randomBytes(24).toString('base64url');

  setCookie(res, 'pt_oauth_state', state, 600);

  const target = new URL('https://discord.com/oauth2/authorize');

  target.searchParams.set(
    'client_id',
    process.env.DISCORD_CLIENT_ID
  );

  target.searchParams.set('response_type', 'code');
  target.searchParams.set('redirect_uri', redirectUri());
  target.searchParams.set('scope', 'identify');
  target.searchParams.set('state', state);

  res.redirect(target.toString());
});

// Discord OAuth Callback
app.get('/auth/discord/callback', async (req, res) => {
  const cookies = readCookies(req);
  const { code, state, error } = req.query;

  if (error) {
    clearCookie(res, 'pt_oauth_state');

    return res.status(400).send(
      'ยกเลิกการเข้าสู่ระบบ Discord แล้ว'
    );
  }

  if (
    !code ||
    !state ||
    !cookies.pt_oauth_state ||
    !safeEqual(String(state), cookies.pt_oauth_state)
  ) {
    clearCookie(res, 'pt_oauth_state');

    return res.status(400).send(
      'ตรวจสอบ OAuth state ไม่ผ่าน กรุณากลับไปเริ่มเข้าสู่ระบบใหม่'
    );
  }

  try {
    const form = new URLSearchParams({
      client_id: process.env.DISCORD_CLIENT_ID,
      client_secret: process.env.DISCORD_CLIENT_SECRET,
      grant_type: 'authorization_code',
      code: String(code),
      redirect_uri: redirectUri()
    });

    // Exchange OAuth code for access token
    const tokenRes = await fetch(
      'https://discord.com/api/v10/oauth2/token',
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/x-www-form-urlencoded'
        },
        body: form
      }
    );

    const tokenText = await tokenRes.text();

    if (!tokenRes.ok) {
      console.error(
        'Discord token exchange failed:',
        tokenRes.status,
        tokenText.slice(0, 500)
      );

      throw new Error(
        `Discord token exchange failed (${tokenRes.status})`
      );
    }

    let token;

    try {
      token = JSON.parse(tokenText);
    } catch {
      console.error('Discord returned invalid token response');

      throw new Error('Invalid Discord token response');
    }

    if (!token.access_token) {
      console.error('Discord token response missing access_token');

      throw new Error('Missing access token');
    }

    // Get Discord user information
    const userRes = await fetch(
      'https://discord.com/api/v10/users/@me',
      {
        headers: {
          Authorization: `Bearer ${token.access_token}`
        }
      }
    );

    const userText = await userRes.text();

    if (!userRes.ok) {
      console.error(
        'Discord identity lookup failed:',
        userRes.status,
        userText.slice(0, 500)
      );

      throw new Error(
        `Discord identity lookup failed (${userRes.status})`
      );
    }

    let user;

    try {
      user = JSON.parse(userText);
    } catch {
      throw new Error('Invalid Discord user response');
    }

    if (!user.id || !user.username) {
      throw new Error('Discord user information incomplete');
    }

    setCookie(
      res,
      'pt_session',
      makeSession(user),
      86400
    );

    clearCookie(res, 'pt_oauth_state');

    res.redirect('/?discord=connected#whitelist');

  } catch (e) {
    console.error('OAuth callback error:', e.message);

    clearCookie(res, 'pt_oauth_state');

    res.status(502).send(
      'เชื่อมต่อ Discord ไม่สำเร็จ กรุณาลองใหม่'
    );
  }
});

// Logout
app.post('/auth/logout', (_req, res) => {
  clearCookie(res, 'pt_session');

  res.json({
    ok: true
  });
});

// Current user
app.get('/api/me', (req, res) => {
  const user = getSession(req);

  if (!user) {
    return res.status(401).json({
      authenticated: false
    });
  }

  res.json({
    authenticated: true,
    user: {
      id: user.id,
      username: user.username,
      global_name: user.global_name
    }
  });
});

// Public website information
app.get('/api/public', async (_req, res) => {
  try {
    if (
      !process.env.DISCORD_GUILD_ID ||
      !process.env.DISCORD_BOT_TOKEN
    ) {
      return res.json({
        memberCount: null,
        botOnline: false,
        news: []
      });
    }

    const [guildRes, botRes] = await Promise.all([
      fetch(
        `https://discord.com/api/v10/guilds/${process.env.DISCORD_GUILD_ID}?with_counts=true`,
        {
          headers: {
            Authorization: `Bot ${process.env.DISCORD_BOT_TOKEN}`
          }
        }
      ),

      discordApi('/users/@me')
    ]);

    const guild = guildRes.ok
      ? await guildRes.json()
      : {};

    res.json({
      memberCount: guild.approximate_member_count ?? null,
      botOnline: botRes.ok,
      news: []
    });

  } catch (e) {
    console.error('Public API error:', e.message);

    res.json({
      memberCount: null,
      botOnline: false,
      news: []
    });
  }
});

// Submit Whitelist application
app.post('/api/whitelist', requireSession, async (req, res) => {
  const {
    roblox,
    discord: discordName,
    age,
    experience
  } = req.body || {};

  if (
    typeof roblox !== 'string' ||
    roblox.trim().length < 2 ||
    roblox.length > 40
  ) {
    return res.status(400).json({
      error: 'invalid_roblox'
    });
  }

  if (
    typeof discordName !== 'string' ||
    discordName.trim().length < 2 ||
    discordName.length > 80
  ) {
    return res.status(400).json({
      error: 'invalid_discord_name'
    });
  }

  const n = Number(age);

  if (!Number.isInteger(n) || n < 13 || n > 99) {
    return res.status(400).json({
      error: 'invalid_age'
    });
  }

  if (
    typeof experience !== 'string' ||
    experience.trim().length < 5 ||
    experience.length > 2000
  ) {
    return res.status(400).json({
      error: 'invalid_experience'
    });
  }

  if (
    !process.env.DISCORD_BOT_TOKEN ||
    !process.env.DISCORD_APPLICATION_CHANNEL_ID
  ) {
    return res.status(503).json({
      error: 'discord_bot_not_configured'
    });
  }

  const applicationId = crypto.randomUUID();

  const safe = s =>
    String(s)
      .replace(/```/g, '`\u200b``')
      .slice(0, 2000);

  const embed = {
    title: 'ใบสมัคร Whitelist ใหม่ — PULSE TOWN',
    color: 0x7857ff,

    fields: [
      {
        name: 'รหัสใบสมัคร',
        value: applicationId
      },
      {
        name: 'Discord ที่ยืนยันแล้ว',
        value: `${safe(req.discordUser.username)} (${req.discordUser.id})`
      },
      {
        name: 'ชื่อ Roblox',
        value: safe(roblox.trim())
      },
      {
        name: 'ชื่อ Discord ที่กรอก',
        value: safe(discordName.trim())
      },
      {
        name: 'อายุ',
        value: String(n)
      },
      {
        name: 'ประสบการณ์ Roleplay',
        value: safe(experience.trim())
      }
    ],

    footer: {
      text: 'สถานะเริ่มต้น: รอตรวจสอบโดยเจ้าหน้าที่'
    }
  };

  try {
    const channelRes = await discordApi(
      `/channels/${process.env.DISCORD_APPLICATION_CHANNEL_ID}/messages`,
      {
        method: 'POST',

        headers: {
          'Content-Type': 'application/json'
        },

        body: JSON.stringify({
          embeds: [embed]
        })
      }
    );

    if (!channelRes.ok) {
      const err = await channelRes.text();

      console.error(
        'Discord channel message failed:',
        channelRes.status,
        err.slice(0, 300)
      );

      return res.status(502).json({
        error: 'discord_notification_failed'
      });
    }

    const message = await channelRes.json();

    res.status(201).json({
      ok: true,
      applicationId,
      messageId: message.id,
      status: 'pending'
    });

  } catch (e) {
    console.error('Whitelist submit error:', e.message);

    res.status(502).json({
      error: 'application_submit_failed'
    });
  }
});

// Website fallback
app.get('*', (req, res, next) => {
  if (
    req.path.startsWith('/api/') ||
    req.path.startsWith('/auth/')
  ) {
    return next();
  }

  res.sendFile(
    path.join(root, 'public', 'index.html')
  );
});

// Start server
app.listen(PORT, () => {
  console.log(
    `PULSE TOWN web service listening on ${PORT}`
  );
});
