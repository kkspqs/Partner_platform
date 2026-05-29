const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'partner-cabinet-'));
process.env.SESSION_SECRET = 'test-secret';
process.env.ENABLE_DEAL_SIMULATOR = 'false';

const { createServer } = require('../src/server');
const { closeDatabases } = require('../src/db');

function listen(server) {
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => resolve(server.address().port));
  });
}

async function request(baseUrl, pathName, { method = 'GET', body, cookie } = {}) {
  const response = await fetch(`${baseUrl}${pathName}`, {
    method,
    headers: {
      'Content-Type': 'application/json',
      ...(cookie ? { Cookie: cookie } : {})
    },
    body: body ? JSON.stringify(body) : undefined
  });
  const payload = response.status === 204 ? null : await response.json();
  return {
    response,
    payload,
    cookie: response.headers.get('set-cookie')
  };
}

(async () => {
  const server = createServer();
  const port = await listen(server);
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    const partnerLogin = await request(baseUrl, '/api/login', {
      method: 'POST',
      body: { login: 'partner-alpha', password: 'partner123' }
    });
    assert.equal(partnerLogin.response.status, 200);
    assert.equal(partnerLogin.payload.user.isAdmin, false);

    const partnerDeals = await request(baseUrl, '/api/deals', {
      cookie: partnerLogin.cookie
    });
    assert.equal(partnerDeals.response.status, 200);
    assert.ok(partnerDeals.payload.deals.length > 0);
    assert.equal(Object.hasOwn(partnerDeals.payload.deals[0], 'partner_param'), false);

    const adminLogin = await request(baseUrl, '/api/login', {
      method: 'POST',
      body: { login: 'admin', password: 'admin123' }
    });
    assert.equal(adminLogin.response.status, 200);
    assert.equal(adminLogin.payload.user.isAdmin, true);

    const users = await request(baseUrl, '/api/admin/users', {
      cookie: adminLogin.cookie
    });
    assert.equal(users.response.status, 200);
    assert.ok(users.payload.users.some((user) => user.login === 'partner-alpha'));

    const createUser = await request(baseUrl, '/api/admin/users', {
      method: 'POST',
      cookie: adminLogin.cookie,
      body: {
        login: 'partner-delta',
        password: 'partner123',
        firstName: 'Олег',
        lastName: 'Новиков',
        partnerParam: 'DELTA-LEADS',
        isAdmin: false
      }
    });
    assert.equal(createUser.response.status, 201);
    assert.equal(createUser.payload.user.partnerParam, 'DELTA-LEADS');

    console.log('Smoke test passed');
  } finally {
    await new Promise((resolve) => server.close(resolve));
    closeDatabases();
    fs.rmSync(process.env.DATA_DIR, { recursive: true, force: true });
  }
})().catch((error) => {
  console.error(error);
  process.exit(1);
});
