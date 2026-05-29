const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { DatabaseSync } = require('node:sqlite');

const dataDir = process.env.DATA_DIR || path.join(__dirname, '..', 'data');
const usersDbPath = path.join(dataDir, 'users.db');
const dealsDbPath = path.join(dataDir, 'deals.db');

let usersDb;
let dealsDb;

function openUsersDb() {
  if (!usersDb) {
    fs.mkdirSync(dataDir, { recursive: true });
    usersDb = new DatabaseSync(usersDbPath);
    usersDb.exec('PRAGMA foreign_keys = ON;');
  }

  return usersDb;
}

function openDealsDb() {
  if (!dealsDb) {
    fs.mkdirSync(dataDir, { recursive: true });
    dealsDb = new DatabaseSync(dealsDbPath);
  }

  return dealsDb;
}

function hashPassword(password, salt = crypto.randomBytes(16).toString('hex')) {
  const hash = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${hash}`;
}

function verifyPassword(password, storedHash) {
  if (!storedHash || !storedHash.includes(':')) {
    return false;
  }

  const [salt, hash] = storedHash.split(':');
  const candidate = hashPassword(password, salt).split(':')[1];
  return crypto.timingSafeEqual(Buffer.from(candidate, 'hex'), Buffer.from(hash, 'hex'));
}

function nowIso() {
  return new Date().toISOString();
}

function initDatabases({ reset = false } = {}) {
  fs.mkdirSync(dataDir, { recursive: true });

  if (reset) {
    closeDatabases();
    for (const dbPath of [usersDbPath, dealsDbPath]) {
      if (fs.existsSync(dbPath)) {
        fs.rmSync(dbPath);
      }
    }
  }

  const users = openUsersDb();
  const deals = openDealsDb();

  users.exec(`
    CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      login TEXT NOT NULL UNIQUE,
      password_hash TEXT NOT NULL,
      last_name TEXT NOT NULL,
      first_name TEXT NOT NULL,
      partner_param TEXT NOT NULL DEFAULT '',
      is_admin INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
  `);

  deals.exec(`
    CREATE TABLE IF NOT EXISTS deals (
      deal_id TEXT PRIMARY KEY,
      created_at TEXT NOT NULL,
      status TEXT NOT NULL,
      address TEXT NOT NULL,
      partner_param TEXT NOT NULL,
      comment TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
  `);

  seedUsers(users);
  seedDeals(deals);
}

function seedUsers(db) {
  const count = db.prepare('SELECT COUNT(*) AS count FROM users').get().count;
  if (count > 0) {
    return;
  }

  const createdAt = nowIso();
  const insert = db.prepare(`
    INSERT INTO users (login, password_hash, last_name, first_name, partner_param, is_admin, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `);

  const users = [
    ['admin', 'admin123', 'Администратор', 'Системный', '', 1],
    ['partner-alpha', 'partner123', 'Иванов', 'Алексей', 'ALPHA-LEADS', 0],
    ['partner-beta', 'partner123', 'Петрова', 'Мария', 'BETA-SALES', 0],
    ['partner-gamma', 'partner123', 'Смирнов', 'Денис', 'GAMMA-CRM', 0]
  ];

  for (const [login, password, lastName, firstName, partnerParam, isAdmin] of users) {
    insert.run(login, hashPassword(password), lastName, firstName, partnerParam, isAdmin, createdAt, createdAt);
  }
}

function seedDeals(db) {
  const count = db.prepare('SELECT COUNT(*) AS count FROM deals').get().count;
  if (count > 0) {
    return;
  }

  const insert = db.prepare(`
    INSERT INTO deals (deal_id, created_at, status, address, partner_param, comment, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `);

  const statuses = ['Новый лид', 'В работе', 'Показ назначен', 'Бронь', 'Сделка закрыта', 'Отказ'];
  const addresses = [
    'ЖК Северный квартал, корпус 2',
    'ЖК Зеленая линия, дом 7',
    'ЖК Речной, секция А',
    'ЖК Центральный, башня 1',
    'КП Лесной, участок 14',
    'ЖК Южный парк, литер 3'
  ];
  const partnerParams = ['ALPHA-LEADS', 'BETA-SALES', 'GAMMA-CRM'];
  const comments = [
    'Клиент интересуется ипотекой',
    'Запрошена планировка двухкомнатной квартиры',
    'Нужен повторный звонок вечером',
    'Передан менеджеру отдела продаж',
    'Ожидаем документы от клиента',
    'Клиент сравнивает несколько объектов'
  ];

  for (let i = 1; i <= 36; i += 1) {
    const createdAt = new Date(Date.now() - i * 86400000).toISOString();
    const partnerParam = partnerParams[i % partnerParams.length];
    insert.run(
      `AMO-${String(1000 + i)}`,
      createdAt,
      statuses[i % statuses.length],
      addresses[i % addresses.length],
      partnerParam,
      comments[i % comments.length],
      createdAt
    );
  }
}

function getUserByLogin(login) {
  return openUsersDb().prepare('SELECT * FROM users WHERE login = ?').get(login);
}

function getUserById(id) {
  return openUsersDb().prepare('SELECT * FROM users WHERE id = ?').get(id);
}

function listUsers() {
  return openUsersDb()
    .prepare(`
      SELECT id, login, last_name, first_name, partner_param, is_admin, created_at, updated_at
      FROM users
      ORDER BY is_admin DESC, last_name COLLATE NOCASE, first_name COLLATE NOCASE
    `)
    .all();
}

function createUser({ login, password, lastName, firstName, partnerParam, isAdmin = false }) {
  const timestamp = nowIso();
  const result = openUsersDb()
    .prepare(`
      INSERT INTO users (login, password_hash, last_name, first_name, partner_param, is_admin, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `)
    .run(
      login,
      hashPassword(password),
      lastName,
      firstName,
      partnerParam || '',
      isAdmin ? 1 : 0,
      timestamp,
      timestamp
    );

  return getUserById(result.lastInsertRowid);
}

function updateUser(id, { login, lastName, firstName, partnerParam, isAdmin }) {
  const timestamp = nowIso();
  openUsersDb()
    .prepare(`
      UPDATE users
      SET login = ?, last_name = ?, first_name = ?, partner_param = ?, is_admin = ?, updated_at = ?
      WHERE id = ?
    `)
    .run(login, lastName, firstName, partnerParam || '', isAdmin ? 1 : 0, timestamp, id);

  return getUserById(id);
}

function updateUserPassword(id, password) {
  openUsersDb()
    .prepare('UPDATE users SET password_hash = ?, updated_at = ? WHERE id = ?')
    .run(hashPassword(password), nowIso(), id);
}

function deleteUser(id) {
  return openUsersDb().prepare('DELETE FROM users WHERE id = ? AND is_admin = 0').run(id);
}

function listDealsForUser(user) {
  if (user.is_admin) {
    return openDealsDb()
      .prepare(`
        SELECT deal_id, created_at, status, address, partner_param, comment, updated_at
        FROM deals
        ORDER BY datetime(created_at) DESC
      `)
      .all();
  }

  return openDealsDb()
    .prepare(`
      SELECT deal_id, created_at, status, address, comment, updated_at
      FROM deals
      WHERE partner_param = ?
      ORDER BY datetime(created_at) DESC
    `)
    .all(user.partner_param);
}

function simulateDealChange() {
  const deals = openDealsDb();
  const statuses = ['Новый лид', 'В работе', 'Показ назначен', 'Бронь', 'Сделка закрыта', 'Отказ'];
  const partnerParams = ['ALPHA-LEADS', 'BETA-SALES', 'GAMMA-CRM'];
  const randomParam = partnerParams[Math.floor(Math.random() * partnerParams.length)];
  const timestamp = nowIso();

  if (Math.random() > 0.45) {
    const nextId = deals.prepare('SELECT COUNT(*) + 1001 AS next_id FROM deals').get().next_id;
    deals
      .prepare(`
        INSERT INTO deals (deal_id, created_at, status, address, partner_param, comment, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?)
      `)
      .run(
        `AMO-${nextId}`,
        timestamp,
        'Новый лид',
        `Новый объект, заявка ${nextId}`,
        randomParam,
        'Автоматически добавленная тестовая сделка',
        timestamp
      );

    return;
  }

  const row = deals
    .prepare('SELECT deal_id FROM deals WHERE partner_param = ? ORDER BY RANDOM() LIMIT 1')
    .get(randomParam);

  if (!row) {
    return;
  }

  deals
    .prepare('UPDATE deals SET status = ?, comment = ?, updated_at = ? WHERE deal_id = ?')
    .run(
      statuses[Math.floor(Math.random() * statuses.length)],
      'Тестовое обновление из потока данных АМО-CRM',
      timestamp,
      row.deal_id
    );
}

function closeDatabases() {
  if (usersDb) {
    usersDb.close();
    usersDb = undefined;
  }

  if (dealsDb) {
    dealsDb.close();
    dealsDb = undefined;
  }
}

module.exports = {
  closeDatabases,
  createUser,
  dataDir,
  deleteUser,
  getUserById,
  getUserByLogin,
  hashPassword,
  initDatabases,
  listDealsForUser,
  listUsers,
  simulateDealChange,
  updateUser,
  updateUserPassword,
  usersDbPath,
  dealsDbPath,
  verifyPassword
};
