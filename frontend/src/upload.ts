import { protectedFetch } from './session';
import { loadArticles } from './articles';

const form = document.querySelector<HTMLFormElement>(
  '#upload-form',
)!;

const title = document.querySelector<HTMLInputElement>(
  '#article-title',
)!;

const file = document.querySelector<HTMLInputElement>(
  '#article-file',
)!;

const message = document.querySelector<HTMLElement>(
  '#upload-message',
)!;

const button = form.querySelector<HTMLButtonElement>(
  'button[type="submit"]',
)!;

let token: string | null = null;

export function initUpload(accessToken: string): void {
  token = accessToken;
}

export function clearUpload(): void {
  token = null;
  form.reset();
  message.textContent = '';
}

form.addEventListener('submit', async (event) => {
  event.preventDefault();

  const currentToken = token;
  const document = file.files?.[0];

  if (!currentToken || !document) return;

  if (document.size > 10 * 1024 * 1024) {
    message.className = 'alert alert-danger mt-3';
    message.textContent = 'Размер файла превышает 10 МиБ.';
    return;
  }

  if (!/\.(pdf|docx)$/i.test(document.name)) {
    message.className = 'alert alert-danger mt-3';
    message.textContent = 'Допускаются только PDF и DOCX.';
    return;
  }

  const data = new FormData();

  data.append('title', title.value.trim());
  data.append('file', document);

  button.disabled = true;

  try {
    const response = await protectedFetch('/api/articles/upload', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${currentToken}`,
      },
      body: data,
    });

    const result = await response.json();

    if (!response.ok) {
      throw new Error(result.error || 'Ошибка загрузки');
    }

    if (token !== currentToken) return;

    message.className = 'alert alert-success mt-3';
    message.textContent =
      'Работа успешно загружена.';

    title.value = '';
    file.value = '';

    await loadArticles(currentToken, 'mine');
  } catch (error) {
    if (token !== currentToken) return;

    message.className = 'alert alert-danger mt-3';
    message.textContent =
      error instanceof Error ? error.message : 'Ошибка загрузки';
  } finally {
    button.disabled = false;
  }
});
