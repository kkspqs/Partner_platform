const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const crypto = require('node:crypto');
const { URL } = require('node:url');
const {
  createUser,
  deleteUser,
  getUserById,
  getUserByLogin,
  initDatabases,
  listDealsForUser,
  listUsers,
  simulateDealChange,
  updateUser,
  updateUserPassword,
  verifyPassword
} = require('./db');

const publicDir = path.join(__dirname, '..', 'public');
const sessionSecret = process.env.SESSION_SECRET || 'development-secret-change-me';
const cookieName = 'partner_session';

const mimeTypes = {
  '.css': 'text/css; charset=utf-8',
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml'
};

const sseClients = new Set();

function sign(value) {
  return crypto.createHmac('sha256', sessionSecret).update(value).digest('base64url');
}

function createSessionCookie(userId) {
  const payload = Buffer.from(
    JSON.stringify({
      userId,
      exp: Date.now() + 1000 * 60 * 60 * 12
    })
  ).toString('base64url');

  return `${payload}.${sign(payload)}`;
}

function parseCookies(req) {
  const header = req.headers.cookie || '';
  return Object.fromEntries(
    header
      .split(';')
      .map((part) => part.trim())
      .filter(Boolean)
      .map((part) => {
        const index = part.indexOf('=');
        return [part.slice(0, index), decodeURIComponent(part.slice(index + 1))];
      })
  );
}

function getSessionUser(req) {
  const token = parseCookies(req)[cookieName];
  if (!token || !token.includes('.')) {
    return null;
  }

  const [payload, signature] = token.split('.');
  if (signature !== sign(payload)) {
    return null;
  }

  try {
    const session = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
    if (!session.exp || session.exp < Date.now()) {
      return null;
    }

    return getUserById(session.userId);
  } catch {
    return null;
  }
}

function publicUser(user) {
  if (!user) {
    return null;
  }

  return {
    id: user.id,
    login: user.login,
    lastName: user.last_name,
    firstName: user.first_name,
    isAdmin: Boolean(user.is_admin)
  };
}

function adminUser(user) {
  return {
    id: user.id,
    login: user.login,
    lastName: user.last_name,
    firstName: user.first_name,
    partnerParam: user.partner_param,
    isAdmin: Boolean(user.is_admin),
    createdAt: user.created_at,
    updatedAt: user.updated_at
  };
}

function sendJson(res, statusCode, payload) {
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store'
  });
  res.end(JSON.stringify(payload));
}

function sendError(res, statusCode, message, details) {
  sendJson(res, statusCode, { error: message, details });
}

function readJson(req) {
  return new Promise((resolve, reject) => {
    let body = '';
    req.on('data', (chunk) => {
      body += chunk;
      if (body.length > 1024 * 1024) {
        reject(new Error('Request body is too large'));
        req.destroy();
      }
    });
    req.on('end', () => {
      if (!body) {
        resolve({});
        return;
      }

      try {
        resolve(JSON.parse(body));
      } catch (error) {
        reject(error);
      }
    });
    req.on('error', reject);
  });
}

function requireAuth(req, res) {
  const user = getSessionUser(req);
  if (!user) {
    sendError(res, 401, 'Требуется авторизация');
    return null;
  }

  return user;
}

function requireAdmin(req, res) {
  const user = requireAuth(req, res);
  if (!user) {
    return null;
  }

  if (!user.is_admin) {
    sendError(res, 403, 'Недостаточно прав');
    return null;
  }

  return user;
}

function validateUserPayload(payload, { requirePassword }) {
  const login = String(payload.login || '').trim();
  const firstName = String(payload.firstName || '').trim();
  const lastName = String(payload.lastName || '').trim();
  const partnerParam = String(payload.partnerParam || '').trim();
  const password = String(payload.password || '');

  if (!login || !firstName || !lastName) {
    return { error: 'Заполните логин, фамилию и имя' };
  }

  if (requirePassword && password.length < 6) {
    return { error: 'Пароль должен быть не короче 6 символов' };
  }

  if (!payload.isAdmin && !partnerParam) {
    return { error: 'Для партнера нужно указать параметр привязки' };
  }

  return {
    value: {
      login,
      firstName,
      lastName,
      partnerParam,
      password,
      isAdmin: Boolean(payload.isAdmin)
    }
  };
}

function notifyDealsUpdated() {
  const payload = JSON.stringify({ type: 'deals-updated', updatedAt: new Date().toISOString() });
  for (const client of sseClients) {
    client.write(`event: deals-updated\ndata: ${payload}\n\n`);
  }
}

async function handleApi(req, res, parsedUrl) {
  if (req.method === 'POST' && parsedUrl.pathname === '/api/login') {
    const payload = await readJson(req);
    const user = getUserByLogin(String(payload.login || '').trim());
    if (!user || !verifyPassword(String(payload.password || ''), user.password_hash)) {
      sendError(res, 401, 'Неверный логин или пароль');
      return;
    }

    res.writeHead(200, {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      'Set-Cookie': `${cookieName}=${encodeURIComponent(createSessionCookie(user.id))}; HttpOnly; SameSite=Lax; Path=/; Max-Age=43200`
    });
    res.end(JSON.stringify({ user: publicUser(user) }));
    return;
  }

  if (req.method === 'POST' && parsedUrl.pathname === '/api/logout') {
    res.writeHead(204, {
      'Set-Cookie': `${cookieName}=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0`
    });
    res.end();
    return;
  }

  if (req.method === 'GET' && parsedUrl.pathname === '/api/me') {
    const user = getSessionUser(req);
    sendJson(res, 200, { user: publicUser(user) });
    return;
  }

  if (req.method === 'GET' && parsedUrl.pathname === '/api/deals') {
    const user = requireAuth(req, res);
    if (!user) {
      return;
    }

    sendJson(res, 200, { deals: listDealsForUser(user) });
    return;
  }

  if (req.method === 'GET' && parsedUrl.pathname === '/api/events') {
    const user = requireAuth(req, res);
    if (!user) {
      return;
    }

    res.writeHead(200, {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no'
    });
    res.write('event: ready\ndata: {"type":"ready"}\n\n');
    sseClients.add(res);
    req.on('close', () => sseClients.delete(res));
    return;
  }

  if (req.method === 'GET' && parsedUrl.pathname === '/api/admin/users') {
    if (!requireAdmin(req, res)) {
      return;
    }

    sendJson(res, 200, { users: listUsers().map(adminUser) });
    return;
  }

  if (req.method === 'POST' && parsedUrl.pathname === '/api/admin/users') {
    if (!requireAdmin(req, res)) {
      return;
    }

    const validation = validateUserPayload(await readJson(req), { requirePassword: true });
    if (validation.error) {
      sendError(res, 400, validation.error);
      return;
    }

    try {
      const user = createUser(validation.value);
      sendJson(res, 201, { user: adminUser(user) });
    } catch (error) {
      sendError(res, 409, 'Не удалось создать пользователя', error.message);
    }
    return;
  }

  const userRoute = parsedUrl.pathname.match(/^\/api\/admin\/users\/(\d+)$/);
  if (userRoute && req.method === 'PATCH') {
    if (!requireAdmin(req, res)) {
      return;
    }

    const id = Number(userRoute[1]);
    const current = getUserById(id);
    if (!current) {
      sendError(res, 404, 'Пользователь не найден');
      return;
    }

    const payload = await readJson(req);
    const validation = validateUserPayload(
      {
        login: payload.login,
        firstName: payload.firstName,
        lastName: payload.lastName,
        partnerParam: payload.partnerParam,
        isAdmin: Boolean(payload.isAdmin)
      },
      { requirePassword: false }
    );
    if (validation.error) {
      sendError(res, 400, validation.error);
      return;
    }

    if (payload.password && String(payload.password).length < 6) {
      sendError(res, 400, 'Пароль должен быть не короче 6 символов');
      return;
    }

    try {
      const updated = updateUser(id, validation.value);
      if (payload.password) {
        updateUserPassword(id, String(payload.password));
      }
      sendJson(res, 200, { user: adminUser(updated) });
    } catch (error) {
      sendError(res, 409, 'Не удалось обновить пользователя', error.message);
    }
    return;
  }

  if (userRoute && req.method === 'DELETE') {
    const admin = requireAdmin(req, res);
    if (!admin) {
      return;
    }

    const id = Number(userRoute[1]);
    if (admin.id === id) {
      sendError(res, 400, 'Нельзя удалить текущую учетную запись администратора');
      return;
    }

    const result = deleteUser(id);
    if (result.changes === 0) {
      sendError(res, 404, 'Пользователь не найден или защищен от удаления');
      return;
    }

    sendJson(res, 200, { ok: true });
    return;
  }

  sendError(res, 404, 'API endpoint not found');
}

function serveStatic(req, res, parsedUrl) {
  const requestedPath = parsedUrl.pathname === '/' ? '/index.html' : parsedUrl.pathname;
  const normalizedPath = path.normalize(decodeURIComponent(requestedPath)).replace(/^(\.\.[/\\])+/, '');
  const filePath = path.join(publicDir, normalizedPath);

  if (!filePath.startsWith(publicDir)) {
    sendError(res, 400, 'Некорректный путь');
    return;
  }

  fs.readFile(filePath, (error, content) => {
    if (error) {
      fs.readFile(path.join(publicDir, 'index.html'), (fallbackError, fallbackContent) => {
        if (fallbackError) {
          sendError(res, 404, 'Страница не найдена');
          return;
        }
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end(fallbackContent);
      });
      return;
    }

    res.writeHead(200, {
      'Content-Type': mimeTypes[path.extname(filePath)] || 'application/octet-stream',
      'Cache-Control': 'no-cache'
    });
    res.end(content);
  });
}

function createServer() {
  initDatabases();

  return http.createServer((req, res) => {
    const parsedUrl = new URL(req.url, `http://${req.headers.host || 'localhost'}`);

    if (parsedUrl.pathname.startsWith('/api/')) {
      handleApi(req, res, parsedUrl).catch((error) => {
        sendError(res, 500, 'Внутренняя ошибка сервера', error.message);
      });
      return;
    }

    serveStatic(req, res, parsedUrl);
  });
}

function startServer() {
  const port = Number(process.env.PORT || 3000);
  const server = createServer();

  server.listen(port, () => {
    console.log(`Partner cabinet is available at http://localhost:${port}`);
  });

  if (process.env.ENABLE_DEAL_SIMULATOR !== 'false') {
    setInterval(() => {
      simulateDealChange();
      notifyDealsUpdated();
    }, Number(process.env.DEAL_UPDATE_INTERVAL_MS || 15000));
  }

  return server;
}

if (require.main === module) {
  startServer();
}

module.exports = {
  createServer,
  notifyDealsUpdated,
  startServer
};
