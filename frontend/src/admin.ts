import { protectedFetch } from './session';
import { loadArticles } from './articles';

interface User {
  id: string;
  username: string;
  fullName: string | null;
  isActive: boolean;
}

interface Role {
  id: number;
  name: string;
}

interface AcademicProfile {
  hasAcademicDegree: boolean;
  isPostgraduate: boolean;
  supervisorId: string | null;
}

const section = document.querySelector<HTMLElement>(
  '#admin-section',
)!;

const userSelect = document.querySelector<HTMLSelectElement>(
  '#admin-user',
)!;

const roleSelect = document.querySelector<HTMLSelectElement>(
  '#admin-role',
)!;

const supervisorSelect = document.querySelector<HTMLSelectElement>(
  '#supervisor',
)!;

const degree = document.querySelector<HTMLInputElement>(
  '#academic-degree',
)!;

const postgraduate = document.querySelector<HTMLInputElement>(
  '#postgraduate',
)!;

const active = document.querySelector<HTMLInputElement>(
  '#user-active',
)!;

const academicForm = document.querySelector<HTMLFormElement>(
  '#academic-form',
)!;

const currentRoles = document.querySelector<HTMLElement>(
  '#current-roles',
)!;

const message = document.querySelector<HTMLElement>(
  '#admin-message',
)!;

const saveStatus = document.querySelector<HTMLButtonElement>(
  '#save-status',
)!;

const assignRole = document.querySelector<HTMLButtonElement>(
  '#assign-role',
)!;

const revokeRole = document.querySelector<HTMLButtonElement>(
  '#revoke-role',
)!;

let token: string | null = null;
let adminId = '';
let users: User[] = [];
let roles: Role[] = [];
let profileVersion = 0;

async function request<T>(
  path: string,
  method = 'GET',
  body?: unknown,
): Promise<T> {
  const headers: Record<string, string> = {
    Authorization: `Bearer ${token}`,
  };

  if (body !== undefined) {
    headers['Content-Type'] = 'application/json';
  }

  const response = await protectedFetch(`/api${path}`, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });

  const result = await response.json();

  if (!response.ok) {
    throw new Error(result.error || 'Ошибка запроса');
  }

  return result as T;
}

function notify(text: string, success: boolean): void {
  message.className = success
    ? 'alert alert-success mt-3'
    : 'alert alert-danger mt-3';

  message.textContent = text;
}

function notifyError(error: unknown): void {
  notify(
    error instanceof Error ? error.message : 'Произошла ошибка',
    false,
  );
}

export async function initAdmin(
  accessToken: string,
  userRoles: string[],
  userId: string,
): Promise<void> {
  if (!userRoles.includes('Admin')) return;

  token = accessToken;
  adminId = userId;
  section.hidden = false;

  try {
    await loadUsers();

    const result = await request<{ roles: Role[] }>('/roles');
    roles = result.roles;

    roleSelect.replaceChildren();

    for (const role of roles) {
      roleSelect.add(new Option(role.name, String(role.id)));
    }

    await loadProfile();
  } catch (error) {
    notifyError(error);
  }
}

async function loadUsers(): Promise<void> {
  const selected = userSelect.value;

  const result = await request<{ users: User[] }>('/users');
  users = result.users;

  userSelect.replaceChildren();

  for (const user of users) {
    userSelect.add(
      new Option(
        `${user.fullName || user.username} (${user.username})`,
        user.id,
      ),
    );
  }

  if (users.some((user) => user.id === selected)) {
    userSelect.value = selected;
  }
}

async function loadProfile(): Promise<void> {
  const userId = userSelect.value;
  const version = ++profileVersion;

  if (!userId) return;

  const [academic, access] = await Promise.all([
    request<{ user: AcademicProfile }>(
      `/users/${userId}/academic`,
    ),
    request<{ roles: string[]; isActive: boolean }>(
      `/users/${userId}/access`,
    ),
  ]);

  if (version !== profileVersion || userSelect.value !== userId) {
    return;
  }

  degree.checked = academic.user.hasAcademicDegree;
  postgraduate.checked = academic.user.isPostgraduate;
  active.checked = access.isActive;

  currentRoles.textContent =
    `Текущие роли: ${access.roles.join(', ') || 'Нет ролей'}`;

  supervisorSelect.replaceChildren(
    new Option('Не назначен', ''),
  );

  for (const user of users) {
    if (
      user.id !== userId &&
      (user.isActive || user.id === academic.user.supervisorId)
    ) {
      supervisorSelect.add(
        new Option(user.fullName || user.username, user.id),
      );
    }
  }

  supervisorSelect.value = academic.user.supervisorId || '';
  supervisorSelect.disabled = !postgraduate.checked;

  // Не позволяем случайно заблокировать текущего администратора.
  active.disabled = userId === adminId;
  saveStatus.disabled = userId === adminId;
}

userSelect.addEventListener('change', async () => {
  try {
    message.textContent = '';
    message.className = 'mt-3';

    await loadProfile();
  } catch (error) {
    notifyError(error);
  }
});

postgraduate.addEventListener('change', () => {
  supervisorSelect.disabled = !postgraduate.checked;

  if (!postgraduate.checked) {
    supervisorSelect.value = '';
  }
});

academicForm.addEventListener('submit', async (event) => {
  event.preventDefault();

  try {
    await request(
      `/users/${userSelect.value}/academic`,
      'PATCH',
      {
        hasAcademicDegree: degree.checked,
        isPostgraduate: postgraduate.checked,
        supervisorId: postgraduate.checked
          ? supervisorSelect.value || null
          : null,
      },
    );

    notify('Академический профиль сохранён.', true);

    await loadProfile();

    if (token) {
      await loadArticles(token);
    }
  } catch (error) {
    notifyError(error);
  }
});

saveStatus.addEventListener('click', async () => {
  try {
    if (userSelect.value === adminId) return;

    await request(
      `/users/${userSelect.value}/status`,
      'PATCH',
      {
        isActive: active.checked,
      },
    );

    notify('Статус пользователя обновлён.', true);

    await loadUsers();
    await loadProfile();
  } catch (error) {
    notifyError(error);
  }
});

assignRole.addEventListener('click', async () => {
  try {
    await request(
      `/users/${userSelect.value}/roles`,
      'POST',
      {
        roleId: Number(roleSelect.value),
      },
    );

    notify('Роль назначена.', true);
    await loadProfile();
  } catch (error) {
    notifyError(error);
  }
});

revokeRole.addEventListener('click', async () => {
  const role = roles.find(
    (item) => item.id === Number(roleSelect.value),
  );

  if (userSelect.value === adminId && role?.name === 'Admin') {
    notify('Нельзя снять собственную роль администратора.', false);
    return;
  }

  if (!confirm('Снять выбранную роль у пользователя?')) return;

  try {
    await request(
      `/users/${userSelect.value}/roles/${roleSelect.value}`,
      'DELETE',
    );

    notify('Роль снята.', true);
    await loadProfile();
  } catch (error) {
    notifyError(error);
  }
});

export function clearAdmin(): void {
  profileVersion++;
  token = null;
  adminId = '';
  users = [];
  roles = [];

  section.hidden = true;
  userSelect.replaceChildren();
  roleSelect.replaceChildren();
  supervisorSelect.replaceChildren();

  academicForm.reset();
  currentRoles.textContent = '';
  message.textContent = '';
}
