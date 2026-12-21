import { protectedFetch } from './session';
type ArticleScope = 'published' | 'mine' | 'postgraduates' | 'all';

interface Article {
  id: number;
  title: string;
  content: string;
  isPublished: boolean;
  authorFullName: string | null;
  authorUsername: string;
  createdAt: string;
  fileName: string | null;
  fileSize: number | null;
  supervisor: {
    username: string;
    fullName: string | null;
  } | null;
}

interface ArticlesResponse {
  count: number;
  data: Article[];
}

interface Person {
  username: string;
  fullName: string | null;
}

const authorField = document.querySelector<HTMLInputElement>('#upload-author')!;
const supervisorField = document.querySelector<HTMLInputElement>('#upload-supervisor')!;

interface AcademicResponse {
  user: Person & {
    supervisor: Person | null;
    hasAcademicDegree: boolean;
  };
}

const section = document.querySelector<HTMLElement>(
  '#articles-section',
)!;

const list = document.querySelector<HTMLElement>(
  '#articles-list',
)!;

const message = document.querySelector<HTMLElement>(
  '#articles-message',
)!;

const scopeSelect = document.querySelector<HTMLSelectElement>(
  '#articles-scope',
)!;

const allOption = document.querySelector<HTMLOptionElement>(
  '#all-articles-option',
)!;

let currentToken: string | null = null;
let roles: string[] = [];
let requestVersion = 0;

export async function initArticles(
  token: string,
  userRoles: string[],
): Promise<void> {
  currentToken = token;
  roles = userRoles;

  const isAdmin = roles.includes('Admin');

  allOption.hidden = !isAdmin;
  allOption.disabled = !isAdmin;

  await loadArticles(token, 'mine');
}

scopeSelect.addEventListener('change', async () => {
  if (currentToken) {
    await loadArticles(
      currentToken,
      scopeSelect.value as ArticleScope,
    );
  }
});

export async function loadArticles(
  token: string,
  scope: ArticleScope = scopeSelect.value as ArticleScope,
): Promise<void> {
  if (token !== currentToken) return;

  const version = ++requestVersion;

  scopeSelect.value = scope;
  section.hidden = false;
  list.replaceChildren();
  message.textContent = 'Загрузка публикаций...';

  const headers = {
    Authorization: `Bearer ${token}`,
  };

  try {
    const [response, academicResponse] = await Promise.all([
      protectedFetch(`/api/articles?scope=${scope}`, { headers }),
      protectedFetch('/api/auth/me/academic', { headers }),
    ]);

    if (!response.ok || !academicResponse.ok) {
      throw new Error('Не удалось получить данные');
    }

    const result: ArticlesResponse = await response.json();
    const academic: AcademicResponse = await academicResponse.json();

    if (version !== requestVersion) return;

    const { fullName, username, supervisor } = academic.user;
    authorField.value = fullName || username;
    supervisorField.value = supervisor ? supervisor.fullName || supervisor.username : '';

    message.textContent = result.count === 0
      ? 'В этой категории нет работ.'
      : `Найдено работ: ${result.count}`;

    const canPublish =
      academic.user.hasAcademicDegree &&
      roles.some((role) => role === 'Admin' || role === 'Researcher');

    for (const article of result.data) {
      list.append(
        createArticleCard(article, token, scope, canPublish),
      );
    }
  } catch {
    if (version === requestVersion) {
      message.textContent = 'Ошибка загрузки публикаций.';
    }
  }
}

function createArticleCard(
  article: Article,
  token: string,
  scope: ArticleScope,
  canPublish: boolean,
): HTMLElement {
  const column = document.createElement('div');
  column.className = 'col-12 col-md-6';

  const card = document.createElement('article');
  card.className = 'card portal-card h-100';

  const body = document.createElement('div');
  body.className = 'card-body p-4';

  const title = document.createElement('h3');
  title.className = 'h5 mb-3';
  title.textContent = article.title;

  const status = document.createElement('span');
  status.className = article.isPublished
    ? 'badge text-bg-success mb-3'
    : 'badge text-bg-secondary mb-3';

  status.textContent = article.isPublished
    ? 'Опубликована'
    : 'Загружена';

  const author = document.createElement('p');
  author.className = 'text-secondary mb-2';
  author.textContent =
    `Автор: ${article.authorFullName || article.authorUsername}`;

  const date = document.createElement('p');
  date.className = 'text-secondary small';
  date.textContent =
    new Date(article.createdAt).toLocaleDateString('ru-RU');

  const content = document.createElement('p');
  content.textContent = article.content;

  body.append(title, status, author, date, content);

  if (article.supervisor) {
    const supervisor = document.createElement('p');
    supervisor.className = 'small';

    supervisor.textContent = `Научный руководитель: ${
      article.supervisor.fullName || article.supervisor.username
    }`;

    body.append(supervisor);
  }

  if (article.fileName) {
    const fileName = document.createElement('p');
    fileName.textContent = `Файл: ${article.fileName}`;

    const download = document.createElement('button');
    download.className = 'btn btn-outline-primary me-2 mb-2';
    download.textContent = 'Скачать';

    download.addEventListener('click', async () => {
      download.disabled = true;

      try {
        await downloadArticle(article, token);
      } catch {
        message.textContent = 'Не удалось скачать документ.';
      } finally {
        download.disabled = false;
      }
    });

    body.append(fileName, download);
  }

  if (scope === 'mine' && !article.isPublished) {
    if (canPublish) {
      const publish = document.createElement('button');
      publish.className = 'btn btn-success mb-2';
      publish.textContent = 'Опубликовать';

      publish.addEventListener('click', async () => {
        if (!confirm('Опубликовать научную работу?')) return;

        publish.disabled = true;

        try {
          const response = await protectedFetch(
            `/api/articles/${article.id}/publish`,
            {
              method: 'POST',
              headers: {
                Authorization: `Bearer ${token}`,
              },
            },
          );

          if (!response.ok) {
            const result = await response.json();
            throw new Error(result.error || 'Ошибка публикации');
          }

          await loadArticles(token, 'mine');
        } catch (error) {
          message.textContent = error instanceof Error
            ? error.message
            : 'Не удалось опубликовать статью';
        } finally {
          publish.disabled = false;
        }
      });

      body.append(publish);
    } else {
      const notice = document.createElement('p');
      notice.className = 'text-secondary small mt-3';
      notice.textContent =
        'Самостоятельная публикация доступна автору с учёной степенью и необходимыми правами.';

      body.append(notice);
    }
  }
  
    if (roles.includes('Admin')) {
    const actions = document.createElement('div');

    actions.className =
        'd-flex flex-wrap gap-2 mt-3 pt-3 border-top';

    const edit = document.createElement('button');

    edit.type = 'button';
    edit.className = 'btn btn-outline-primary btn-sm';
    edit.textContent = 'Изменить название';

    edit.addEventListener('click', async () => {
        const newTitle = prompt(
        'Введите новое название статьи:',
        article.title,
        );

        if (newTitle === null) return;

        const trimmedTitle = newTitle.trim();

        if (!trimmedTitle || trimmedTitle.length > 255) {
        alert('Название должно содержать от 1 до 255 символов.');
        return;
        }

        if (trimmedTitle === article.title) return;

        edit.disabled = true;

        try {
        const response = await protectedFetch(
            `/api/articles/${article.id}`,
            {
            method: 'PATCH',
            headers: {
                Authorization: `Bearer ${token}`,
                'Content-Type': 'application/json',
            },
            body: JSON.stringify({
                title: trimmedTitle,
            }),
            },
        );

        if (!response.ok) {
            throw new Error('Не удалось изменить название статьи.');
        }

        if (token === currentToken) {
            await loadArticles(token);
        }
        } catch (error) {
        alert(
            error instanceof Error
            ? error.message
            : 'Ошибка изменения статьи.',
        );
        } finally {
        edit.disabled = false;
        }
    });

    const remove = document.createElement('button');

    remove.type = 'button';
    remove.className = 'btn btn-outline-danger btn-sm';
    remove.textContent = 'Удалить';

    remove.addEventListener('click', async () => {
        const confirmed = confirm(
        `Удалить статью «${article.title}»?\n\n` +
        'Прикреплённый файл также будет удалён. ' +
        'Восстановить статью через портал будет невозможно.',
        );

        if (!confirmed) return;

        remove.disabled = true;

        try {
        const response = await protectedFetch(
            `/api/articles/${article.id}`,
            {
            method: 'DELETE',
            headers: {
                Authorization: `Bearer ${token}`,
            },
            },
        );

        if (!response.ok) {
            throw new Error('Не удалось удалить статью.');
        }

        if (token === currentToken) {
            await loadArticles(token);
        }
        } catch (error) {
        alert(
            error instanceof Error
            ? error.message
            : 'Ошибка удаления статьи.',
        );
        } finally {
        remove.disabled = false;
        }
    });

    actions.append(edit, remove);
    body.append(actions);
    }

  card.append(body);
  column.append(card);

  return column;
}

async function downloadArticle(
  article: Article,
  token: string,
): Promise<void> {
  const response = await protectedFetch(
    `/api/articles/${article.id}/download`,
    {
      headers: {
        Authorization: `Bearer ${token}`,
      },
    },
  );

  if (!response.ok) {
    throw new Error('Ошибка скачивания');
  }

  const blob = await response.blob();
  const url = URL.createObjectURL(blob);

  const link = document.createElement('a');
  link.href = url;
  link.download = article.fileName || 'article';

  document.body.append(link);
  link.click();
  link.remove();

  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function clearArticles(): void {
  requestVersion++;
  authorField.value = '';
  supervisorField.value = '';
  currentToken = null;
  roles = [];
  section.hidden = true;
  list.replaceChildren();
  message.textContent = '';
  scopeSelect.value = 'published';
  allOption.hidden = true;
  allOption.disabled = true;
}
