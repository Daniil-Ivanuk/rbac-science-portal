import 'bootstrap/dist/css/bootstrap.min.css';
import './style.css';
import { startSession, stopSession } from './session';

import { initArticles, clearArticles } from './articles';
import { initUpload, clearUpload } from './upload';
import { initAdmin, clearAdmin } from './admin';

interface User {
  userId: string;
  username: string;
  fullName: string | null;
  roles: string[];
  permissions: string[];
}

interface LoginResponse {
  accessToken: string;
  user: User;
}

const form = document.querySelector<HTMLFormElement>(
  '#login-form',
)!;

const username = document.querySelector<HTMLInputElement>(
  '#username',
)!;

const password = document.querySelector<HTMLInputElement>(
  '#password',
)!;

const fullName = document.querySelector<HTMLInputElement>(
  '#fullname',
)!;

const confirmPassword = document.querySelector<HTMLInputElement>(
  '#confirm-password',
)!;

const fullNameGroup = document.querySelector<HTMLElement>(
  '#fullname-group',
)!;

const confirmGroup = document.querySelector<HTMLElement>(
  '#confirm-group',
)!;

const authTitle = document.querySelector<HTMLElement>(
  '#auth-title',
)!;

const authSubmit = document.querySelector<HTMLButtonElement>(
  '#auth-submit',
)!;

const authToggle = document.querySelector<HTMLButtonElement>(
  '#auth-toggle',
)!;

const message = document.querySelector<HTMLElement>(
  '#message',
)!;

const profile = document.querySelector<HTMLElement>(
  '#profile',
)!;

const profileName = document.querySelector<HTMLElement>(
  '#profile-name',
)!;

const profileRoles = document.querySelector<HTMLElement>(
  '#profile-roles',
)!;

const logout = document.querySelector<HTMLButtonElement>(
  '#logout',
)!;

let accessToken: string | null = null;
let registrationMode = false;

function showMessage(
  text: string,
  type: 'success' | 'danger' | 'warning',
): void {
  message.className = `alert alert-${type} mt-3`;
  message.textContent = text;
}

function clearMessage(): void {
  message.className = 'mt-3';
  message.textContent = '';
}

function setRegistrationMode(enabled: boolean): void {
  registrationMode = enabled;

  fullNameGroup.hidden = !enabled;
  confirmGroup.hidden = !enabled;

  fullName.required = enabled;
  confirmPassword.required = enabled;

  username.minLength = enabled ? 3 : 1;
  password.minLength = enabled ? 6 : 1;

  password.autocomplete = enabled
    ? 'new-password'
    : 'current-password';

  authTitle.textContent = enabled
    ? 'Регистрация'
    : 'Вход в личный кабинет';

  authSubmit.textContent = enabled
    ? 'Зарегистрироваться'
    : 'Войти';

  authToggle.textContent = enabled
    ? 'Уже есть аккаунт? Войти'
    : 'Зарегистрироваться';

  password.value = '';
  confirmPassword.value = '';

  clearMessage();
}

authToggle.addEventListener('click', () => {
  setRegistrationMode(!registrationMode);
});

async function register(): Promise<void> {
  if (!fullName.value.trim()) {
    throw new Error('Введите ФИО.');
  }

  if (username.value.trim().length < 3) {
    throw new Error('Логин должен содержать минимум 3 символа.');
  }

  if (password.value.length < 6) {
    throw new Error('Пароль должен содержать минимум 6 символов.');
  }

  if (password.value !== confirmPassword.value) {
    throw new Error('Пароли не совпадают.');
  }

  const response = await fetch('/api/auth/register', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      username: username.value.trim(),
      password: password.value,
      fullName: fullName.value.trim(),
    }),
  });

  if (!response.ok) {
    if (response.status === 409) {
      throw new Error('Пользователь с таким логином уже существует.');
    }

    throw new Error('Не удалось зарегистрировать пользователя.');
  }

  setRegistrationMode(false);

  fullName.value = '';

  showMessage(
    'Регистрация прошла успешно. Войдите в личный кабинет.',
    'success',
  );
}

async function login(): Promise<void> {
  const response = await fetch('/api/auth/login', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      username: username.value.trim(),
      password: password.value,
    }),
  });

  if (!response.ok) {
    if (response.status === 401) {
      throw new Error('Неверный логин или пароль.');
    }

    if (response.status === 403) {
      throw new Error('Учётная запись заблокирована.');
    }

    throw new Error('Не удалось выполнить вход.');
  }

  const data: LoginResponse = await response.json();

  accessToken = data.accessToken;
  startSession(data.accessToken);

  profileName.textContent =
    data.user.fullName || data.user.username;

  const translatedRoles = data.user.roles.map((role) => {
    if (role === 'Admin') return 'Администратор';
    if (role === 'Researcher') return 'Исследователь';

    return role;
  });

  profileRoles.textContent =
    `Роли: ${translatedRoles.join(', ') || 'Нет назначенных ролей'}`;

  form.hidden = true;
  profile.hidden = false;
  logout.disabled = true;

  try {
    initUpload(data.accessToken);

    await initArticles(
      data.accessToken,
      data.user.roles,
    );

    await initAdmin(
      data.accessToken,
      data.user.roles,
      data.user.userId,
    );
  } finally {
    logout.disabled = false;
  }
}

form.addEventListener('submit', async (event) => {
  event.preventDefault();

  clearMessage();

  authSubmit.disabled = true;
  authToggle.disabled = true;

  try {
    if (registrationMode) {
      await register();
    } else {
      await login();
    }
  } catch (error) {
    showMessage(
      error instanceof Error
        ? error.message
        : 'Произошла ошибка.',
      'danger',
    );
  } finally {
    password.value = '';
    confirmPassword.value = '';

    authSubmit.disabled = false;
    authToggle.disabled = false;
  }
});

logout.addEventListener('click', async () => {
  logout.disabled = true;

  let logoutFailed = false;

  try {
    if (accessToken) {
      const response = await fetch('/api/auth/logout', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${accessToken}`,
        },
      });

      if (!response.ok) {
        logoutFailed = true;
      }
    }
  } catch {
    logoutFailed = true;
  } finally {
    stopSession();
    accessToken = null;

    clearArticles();
    clearUpload();
    clearAdmin();

    profile.hidden = true;
    form.hidden = false;

    profileName.textContent = '';
    profileRoles.textContent = '';

    form.reset();

    setRegistrationMode(false);

    logout.disabled = false;

    if (logoutFailed) {
      showMessage(
        'Локальный выход выполнен. Сервер не подтвердил отзыв токена.',
        'warning',
      );
    }
  }
});
