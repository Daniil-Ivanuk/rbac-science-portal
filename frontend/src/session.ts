// Токен хранится только в памяти вкладки.
let activeToken: string | null = null;
let timer: number | undefined;

export function stopSession(): void {
  window.clearTimeout(timer);
  activeToken = null;
}

function expireSession(token: string): void {
  if (activeToken !== token) return;
  stopSession();
  // Сброс всех форм, закрытых данных и выполняющихся запросов.
  window.location.reload();
}

export function startSession(token: string): void {
  stopSession();
  activeToken = token;
  // exp нужен только для интерфейса. Проверку подписи выполняет сервер.
  try {
    const payload = token.split('.')[1]!;
    const { exp } = JSON.parse(atob(payload.replace(/-/g, '+').replace(/_/g, '/')));
    if (typeof exp === 'number') {
      timer = window.setTimeout(
        () => expireSession(token),
        Math.max(0, exp * 1000 - Date.now()),
      );
    }
  } catch {
    // Если exp прочитать нельзя, остаётся проверка ответа API.
  }
}

export async function protectedFetch(url: string, init: RequestInit): Promise<Response> {
  const token = activeToken;
  const response = await fetch(url, init);
  if (response.status === 401 && token) expireSession(token);
  return response;
}
