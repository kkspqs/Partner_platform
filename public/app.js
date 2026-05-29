const app = document.querySelector('#app');

const state = {
  user: null,
  currentPage: 'deals',
  deals: [],
  users: [],
  search: '',
  filters: {},
  events: null
};

const dealColumns = [
  ['deal_id', 'ID сделки'],
  ['created_at', 'Дата создания'],
  ['status', 'Статус'],
  ['address', 'Адрес'],
  ['comment', 'Комментарий']
];

const adminDealColumns = [...dealColumns.slice(0, 4), ['partner_param', 'Параметр'], dealColumns[4]];

function api(path, options = {}) {
  return fetch(path, {
    credentials: 'same-origin',
    headers: {
      'Content-Type': 'application/json',
      ...(options.headers || {})
    },
    ...options,
    body: options.body ? JSON.stringify(options.body) : undefined
  }).then(async (response) => {
    if (response.status === 204) {
      return null;
    }

    const payload = await response.json().catch(() => ({}));
    if (!response.ok) {
      throw new Error(payload.error || 'Ошибка запроса');
    }
    return payload;
  });
}

function escapeHtml(value) {
  return String(value ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#039;');
}

function formatDate(value) {
  if (!value) {
    return '';
  }

  return new Intl.DateTimeFormat('ru-RU', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit'
  }).format(new Date(value));
}

function showToast(message) {
  let toast = document.querySelector('.toast');
  if (!toast) {
    toast = document.createElement('div');
    toast.className = 'toast';
    document.body.appendChild(toast);
  }

  toast.textContent = message;
  toast.classList.add('show');
  window.setTimeout(() => toast.classList.remove('show'), 2600);
}

function renderLogin() {
  app.innerHTML = `
    <section class="auth-screen">
      <form class="auth-card" id="login-form">
        <div class="brand-mark">СК</div>
        <h1>Личный кабинет партнера</h1>
        <p>Войдите, чтобы увидеть продажи по вашим лидам.</p>
        <label>
          Логин
          <input name="login" autocomplete="username" required />
        </label>
        <label>
          Пароль
          <input name="password" type="password" autocomplete="current-password" required />
        </label>
        <button type="submit">Войти</button>
        <p class="hint">
          Тестовые доступы: <b>partner-alpha / partner123</b> или <b>admin / admin123</b>.
        </p>
        <p class="form-message" id="login-message" role="alert"></p>
      </form>
    </section>
  `;

  document.querySelector('#login-form').addEventListener('submit', onLogin);
}

async function onLogin(event) {
  event.preventDefault();
  const form = event.currentTarget;
  const message = document.querySelector('#login-message');
  const button = form.querySelector('button');
  button.disabled = true;
  message.textContent = '';

  try {
    const payload = Object.fromEntries(new FormData(form));
    const result = await api('/api/login', { method: 'POST', body: payload });
    state.user = result.user;
    state.currentPage = 'deals';
    await loadDeals();
    if (state.user.isAdmin) {
      await loadUsers();
    }
    connectEvents();
    renderApp();
  } catch (error) {
    message.textContent = error.message;
  } finally {
    button.disabled = false;
  }
}

async function logout() {
  await api('/api/logout', { method: 'POST' });
  if (state.events) {
    state.events.close();
    state.events = null;
  }
  state.user = null;
  state.deals = [];
  state.users = [];
  renderLogin();
}

function connectEvents() {
  if (state.events) {
    state.events.close();
  }

  state.events = new EventSource('/api/events');
  state.events.addEventListener('deals-updated', async () => {
    await loadDeals();
    renderCurrentPage();
    showToast('Данные по сделкам обновлены');
  });
}

function renderApp() {
  app.innerHTML = `
    <div class="layout">
      <aside class="sidebar">
        <div class="brand-mark">СК</div>
        <div class="profile-card">
          <strong>${escapeHtml(state.user.lastName)} ${escapeHtml(state.user.firstName)}</strong>
          <span>${escapeHtml(state.user.login)}</span>
          <span>${state.user.isAdmin ? 'Администратор' : 'Партнер'}</span>
        </div>
        <nav class="nav">
          <button data-page="deals" class="${state.currentPage === 'deals' ? 'active' : ''}">Сделки</button>
          ${
            state.user.isAdmin
              ? `<button data-page="admin" class="${state.currentPage === 'admin' ? 'active' : ''}">Админ-панель</button>`
              : ''
          }
          <button class="secondary" id="logout-button">Выйти</button>
        </nav>
      </aside>
      <main class="main">
        <div class="topbar">
          <div class="page-title">
            <h1>${state.currentPage === 'admin' ? 'Админ-панель' : 'Сделки партнеров'}</h1>
            <p>${
              state.currentPage === 'admin'
                ? 'Управление учетными записями и параметрами привязки.'
                : 'Срез сделок обновляется автоматически при поступлении новых данных.'
            }</p>
          </div>
          <div class="status-pill"><span class="status-dot"></span> Real-time подключен</div>
        </div>
        <section id="page"></section>
      </main>
    </div>
  `;

  document.querySelectorAll('[data-page]').forEach((button) => {
    button.addEventListener('click', async () => {
      state.currentPage = button.dataset.page;
      if (state.currentPage === 'admin') {
        await loadUsers();
      }
      renderApp();
    });
  });
  document.querySelector('#logout-button').addEventListener('click', logout);
  renderCurrentPage();
}

function renderCurrentPage() {
  const page = document.querySelector('#page');
  if (!page) {
    return;
  }

  if (state.currentPage === 'admin') {
    page.innerHTML = renderAdmin();
    bindAdmin();
    return;
  }

  page.innerHTML = renderDeals();
  bindDeals();
}

async function loadDeals() {
  const result = await api('/api/deals');
  state.deals = result.deals || [];
}

async function loadUsers() {
  if (!state.user?.isAdmin) {
    return;
  }

  const result = await api('/api/admin/users');
  state.users = result.users || [];
}

function renderDeals() {
  const columns = state.user.isAdmin ? adminDealColumns : dealColumns;
  const filteredDeals = getFilteredDeals(columns);
  const filterInputs = columns
    .map(
      ([key, label]) => `
        <th>
          ${label}
          <input data-column-filter="${key}" value="${escapeHtml(state.filters[key] || '')}" placeholder="Фильтр" />
        </th>
      `
    )
    .join('');

  const rows = filteredDeals
    .map(
      (deal) => `
        <tr>
          ${columns
            .map(([key, label]) => {
              const value = key === 'created_at' ? formatDate(deal[key]) : deal[key];
              const rendered = key === 'status' ? `<span class="badge">${escapeHtml(value)}</span>` : escapeHtml(value);
              return `<td data-label="${label}">${rendered}</td>`;
            })
            .join('')}
        </tr>
      `
    )
    .join('');

  return `
    <article class="panel">
      <div class="panel-header">
        <h2>Список сделок</h2>
        <span class="status-pill">${filteredDeals.length} из ${state.deals.length}</span>
      </div>
      <div class="toolbar">
        <input id="global-search" value="${escapeHtml(state.search)}" placeholder="Поиск по всем колонкам" />
        <button class="secondary" id="reset-filters">Сбросить фильтры</button>
      </div>
      <div class="table-wrap">
        <table>
          <thead><tr>${filterInputs}</tr></thead>
          <tbody>${rows}</tbody>
        </table>
        ${filteredDeals.length ? '' : '<div class="empty">Нет сделок по текущим условиям.</div>'}
      </div>
    </article>
  `;
}

function bindDeals() {
  document.querySelector('#global-search').addEventListener('input', (event) => {
    state.search = event.target.value;
    renderCurrentPage();
    restoreInputFocus('#global-search');
  });
  document.querySelectorAll('[data-column-filter]').forEach((input) => {
    input.addEventListener('input', (event) => {
      const column = event.target.dataset.columnFilter;
      state.filters[column] = event.target.value;
      renderCurrentPage();
      restoreInputFocus(`[data-column-filter="${column}"]`);
    });
  });
  document.querySelector('#reset-filters').addEventListener('click', () => {
    state.search = '';
    state.filters = {};
    renderCurrentPage();
  });
}

function restoreInputFocus(selector) {
  const input = document.querySelector(selector);
  if (!input) {
    return;
  }

  input.focus();
  input.setSelectionRange(input.value.length, input.value.length);
}

function getFilteredDeals(columns) {
  const search = state.search.trim().toLowerCase();
  const activeFilters = Object.entries(state.filters)
    .map(([key, value]) => [key, String(value).trim().toLowerCase()])
    .filter(([, value]) => value);

  return state.deals.filter((deal) => {
    const values = columns.map(([key]) => String(key === 'created_at' ? formatDate(deal[key]) : deal[key] ?? '').toLowerCase());
    const matchesSearch = !search || values.some((value) => value.includes(search));
    const matchesFilters = activeFilters.every(([key, value]) => {
      const rawValue = key === 'created_at' ? formatDate(deal[key]) : deal[key];
      return String(rawValue ?? '').toLowerCase().includes(value);
    });
    return matchesSearch && matchesFilters;
  });
}

function renderAdmin() {
  const users = state.users
    .map(
      (user) => `
        <form class="user-row" data-user-id="${user.id}">
          <div class="user-row-fields">
            <label>Логин<input name="login" value="${escapeHtml(user.login)}" required /></label>
            <label>Фамилия<input name="lastName" value="${escapeHtml(user.lastName)}" required /></label>
            <label>Имя<input name="firstName" value="${escapeHtml(user.firstName)}" required /></label>
            <label>Параметр партнера<input name="partnerParam" value="${escapeHtml(user.partnerParam)}" /></label>
            <label>Новый пароль<input name="password" type="password" placeholder="Оставьте пустым" /></label>
            <label class="checkbox-label">
              <input name="isAdmin" type="checkbox" ${user.isAdmin ? 'checked' : ''} />
              Администратор
            </label>
          </div>
          <div class="user-row-actions">
            <button type="submit">Сохранить</button>
            <button type="button" class="danger" data-delete-user="${user.id}" ${user.isAdmin ? 'disabled' : ''}>Удалить</button>
          </div>
        </form>
      `
    )
    .join('');

  return `
    <article class="panel">
      <div class="panel-header">
        <h2>Партнеры и администраторы</h2>
        <span class="status-pill">${state.users.length} учетных записей</span>
      </div>
      <div class="admin-grid">
        <form class="admin-form" id="create-user-form">
          <h3>Регистрация партнера</h3>
          <label>Логин<input name="login" required /></label>
          <label>Пароль<input name="password" type="password" minlength="6" required /></label>
          <label>Фамилия<input name="lastName" required /></label>
          <label>Имя<input name="firstName" required /></label>
          <label>Параметр партнера<input name="partnerParam" placeholder="Например, ALPHA-LEADS" required /></label>
          <label class="checkbox-label">
            <input name="isAdmin" type="checkbox" />
            Администратор
          </label>
          <button type="submit">Создать учетную запись</button>
        </form>
        <div class="users-list">${users}</div>
      </div>
    </article>
  `;
}

function bindAdmin() {
  document.querySelector('#create-user-form').addEventListener('submit', async (event) => {
    event.preventDefault();
    const form = event.currentTarget;
    const payload = formToUserPayload(form);
    try {
      await api('/api/admin/users', { method: 'POST', body: payload });
      form.reset();
      await loadUsers();
      renderCurrentPage();
      showToast('Учетная запись создана');
    } catch (error) {
      showToast(error.message);
    }
  });

  document.querySelectorAll('.user-row').forEach((form) => {
    form.addEventListener('submit', async (event) => {
      event.preventDefault();
      const payload = formToUserPayload(form);
      if (!payload.password) {
        delete payload.password;
      }

      try {
        await api(`/api/admin/users/${form.dataset.userId}`, { method: 'PATCH', body: payload });
        await loadUsers();
        renderCurrentPage();
        showToast('Учетная запись обновлена');
      } catch (error) {
        showToast(error.message);
      }
    });
  });

  document.querySelectorAll('[data-delete-user]').forEach((button) => {
    button.addEventListener('click', async () => {
      if (!window.confirm('Удалить эту учетную запись?')) {
        return;
      }

      try {
        await api(`/api/admin/users/${button.dataset.deleteUser}`, { method: 'DELETE' });
        await loadUsers();
        renderCurrentPage();
        showToast('Учетная запись удалена');
      } catch (error) {
        showToast(error.message);
      }
    });
  });
}

function formToUserPayload(form) {
  const data = Object.fromEntries(new FormData(form));
  return {
    login: data.login,
    password: data.password,
    lastName: data.lastName,
    firstName: data.firstName,
    partnerParam: data.partnerParam,
    isAdmin: form.querySelector('[name="isAdmin"]')?.checked || false
  };
}

async function bootstrap() {
  try {
    const result = await api('/api/me');
    state.user = result.user;
    if (!state.user) {
      renderLogin();
      return;
    }

    await loadDeals();
    if (state.user.isAdmin) {
      await loadUsers();
    }
    connectEvents();
    renderApp();
  } catch {
    renderLogin();
  }
}

bootstrap();
