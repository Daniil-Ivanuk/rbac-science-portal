# RBAC Science Portal

В репозитории есть два способа использовать систему ролевого доступа научного портала.

- [Сервер Fastify](src/server.ts) предоставляет HTTP API для регистрации, входа, управления пользователями и работы со статьями.
- [Библиотека `@kep4yk/rbac-jwt-core`](src/index.ts) позволяет подключить проверку JWT, ролей и разрешений к другому приложению на Node.js.

Данные хранятся в Microsoft SQL Server 2022. Prisma связывает пользователей с ролями, а роли с разрешениями. Redis 7 хранит кэш разрешений и список отозванных токенов. Пароли пользователей хешируются с помощью scrypt и индивидуальной соли.

## Быстрый запуск через Docker Compose

Понадобятся Docker с Compose и свободные порты `3000` (API), `1433` (SQL Server) и `6379` (Redis). Выполняйте команды из корня репозитория.

### 1. Настройте окружение

Создайте файл `.env` до запуска контейнеров. Замените значения в угловых скобках. Для SQL Server выберите сложный пароль и укажите его одинаково в `DB_PASSWORD` и `DATABASE_URL`. Не добавляйте заполненный файл в Git.

```dotenv
DB_SERVER=localhost
DB_PORT=1433
DB_NAME=SciencePortalDb
DB_USER=sa
DB_PASSWORD=<пароль_SQL_Server>
DATABASE_URL="sqlserver://localhost:1433;database=SciencePortalDb;user=sa;password=<пароль_SQL_Server>;encrypt=true;trustServerCertificate=true"
REDIS_HOST=localhost
REDIS_PORT=6379
JWT_SECRET=<случайный_секрет_для_подписи_JWT>
SEED_ADMIN_PASSWORD=<пароль_администратора>
SEED_RESEARCHER_PASSWORD=<пароль_исследователя>
```

Эти адреса подходят для запуска Node.js на компьютере разработчика. В контейнере API [Compose](docker-compose.yml) заменяет адреса на `mssql-db` и `redis-db` и формирует строку подключения к `SciencePortalDb`.

### 2. Запустите сервер и проверьте соединения

```bash
docker compose up -d --build
docker compose logs -f api
```

При старте [скрипт контейнера](docker-entrypoint.sh) генерирует Prisma Client, собирает TypeScript, создаёт базу при её отсутствии, синхронизирует схему через `prisma db push` и загружает начальные данные. После запуска сервера выйдите из просмотра журнала сочетанием Ctrl+C.

```bash
curl http://localhost:3000/health
```

При исправных подключениях ответ выглядит так:

```json
{"status":"ok","database":"connected","redis":"connected"}
```

Проверяйте оба поля подключений. Общий `status` зависит от базы данных. Для остановки контейнеров с сохранением данных выполните `docker compose down`.

### 3. Проверьте права доступа

[Скрипт заполнения базы](prisma/seed.ts) создаёт две учётные записи. Если в базе ещё нет статей, он добавляет две демонстрационные публикации.

| Логин | Роль | Начальные разрешения |
| --- | --- | --- |
| `admin` | `Admin` | `read:articles`, `write:articles`, `manage:roles`, `manage:users` |
| `ivan_researcher` | `Researcher` | `read:articles` |

Пароли из `SEED_ADMIN_PASSWORD` и `SEED_RESEARCHER_PASSWORD` применяются при создании пользователей. Повторный запуск не меняет пароли существующих записей.

В любом HTTP-клиенте отправьте `POST /api/auth/login` с заголовком `Content-Type: application/json` и телом:

```json
{"username":"ivan_researcher","password":"<пароль_исследователя>"}
```

Возьмите `accessToken` из ответа. Передавайте его в заголовке `Authorization: Bearer <accessToken>`. При исходных настройках можно проверить следующий сценарий.

| Запрос | Ожидаемый результат |
| --- | --- |
| `GET /api/auth/me` | Профиль текущего пользователя |
| `GET /api/articles` | Список статей |
| `GET /api/users` | `403 Forbidden`, требуется роль Admin |
| `POST /api/auth/logout` | Токен добавлен в список отозванных в Redis |
| Повторный `GET /api/auth/me` с тем же токеном при работающем Redis | `401 Unauthorized` |

## Маршруты HTTP API

Базовый адрес при локальном запуске — `http://localhost:3000`. Параметры вида `:id` замените идентификаторами записей. Все маршруты с проверкой роли или разрешения требуют действующий JWT.

| Метод и путь | Назначение | Доступ |
| --- | --- | --- |
| `GET /`, `GET /health` | Информация о сервисе и состояние подключений | Открытый |
| `POST /api/auth/register` | Регистрация по `username`, `password` и необязательному `fullName` | Открытый |
| `POST /api/auth/login`, `POST /api/login` | Получение JWT | Открытый |
| `POST /api/auth/logout`, `POST /api/logout` | Отзыв текущего токена | JWT |
| `GET /api/auth/me` | Текущий пользователь | JWT |
| `GET /api/users`, `GET /api/users/:id/access` | Пользователи и права конкретного пользователя | Admin |
| `POST /api/users/:id/roles`, `DELETE /api/users/:id/roles/:roleId` | Назначение и снятие роли | Admin |
| `PATCH /api/users/:id/status` | Изменение поля `isActive` | Admin |
| `GET /api/roles` | Список ролей | JWT |
| `POST /api/roles`, `DELETE /api/roles/:id` | Создание и удаление роли | Admin |
| `GET /api/permissions`, `POST /api/permissions` | Просмотр и создание разрешений | Admin |
| `POST /api/roles/:roleId/permissions`, `DELETE /api/roles/:roleId/permissions/:permissionId` | Назначение и снятие разрешения | Admin |
| `GET /api/articles`, `GET /api/articles/:id` | Список статей и отдельная статья | `read:articles` |
| `POST /api/articles` | Создание статьи | `write:articles` |
| `PATCH /api/articles/:id`, `DELETE /api/articles/:id` | Изменение и удаление статьи | `write:articles` и авторство либо `write:articles` и роль Admin |

При регистрации пользователь получает роль `Researcher`, если она есть в базе. Административные маршруты проверяют роль `Admin` напрямую. Для статей сервер проверяет разрешения через `RbacGuard`.

## Локальная разработка

Для запуска API на компьютере используйте Node.js 24, как в GitHub Actions, и npm. Контейнер API использует Node.js 22. Подготовьте `.env` по примеру выше. Если запущен весь стек, сначала остановите контейнер API командой `docker compose stop api`, чтобы освободить порт 3000.

```bash
docker compose up -d mssql-db redis-db
npm ci
npx prisma generate
npm run prisma:bootstrap
npx prisma db push
npm run prisma:seed
npm run build
node dist/server.js
```

Переменная `PORT` задаёт порт локального сервера. По умолчанию он слушает порт 3000.

## Тестирование и сборка

Выполните команды из корня проекта после подготовки базы. Для интеграционных тестов используйте отдельную учебную базу SQL Server с актуальной схемой. Тесты создают и удаляют записи. В Jest клиент Redis заменяется на `ioredis-mock`.

```bash
npm run lint
npm test
npm run build
```

Для отдельной проверки отката выполните `npm test -- tests/rollback.test.ts`.

В [проверенном запуске GitHub Actions](https://github.com/Daniil-Ivanuk/rbac-science-portal/actions/runs/48995954051/job/150701067402) прошли **34 теста в 7 наборах**. Они охватывают JWT и RBAC, HTTP-обработчики, кэш, репозитории и сервисы, интеграцию модулей, откат миграций и публичные экспорты.

В `tests/cache.test.ts` два сценария имитируют потерю соединения с Redis. Предупреждения `Connection lost` и `Redis connection refused` ожидаемы в этих сценариях. При запуске сервера состояние Redis проверяйте отдельно через `GET /health`.

## Схема базы и откат миграций

`npx prisma db push` синхронизирует схему без записи истории миграций. Для базы, которую ведут через файлы миграций, используйте `npm run prisma:migrate` (`prisma migrate deploy`). Это отдельный способ развёртывания схемы.

**Откат может удалить таблицы и данные.** Используйте учебную копию базы. Перед запуском проверьте `DATABASE_URL` и содержимое `down.sql` выбранной миграции.

| Команда | Что делает [скрипт отката](prisma/rollback.ts) |
| --- | --- |
| `npm run prisma:rollback -- --target ИМЯ_МИГРАЦИИ` | Выполняет `down.sql` из указанного каталога в `prisma/migrations` |
| `npm run prisma:rollback` | Выбирает последнюю применённую миграцию |
| `npm run prisma:rollback -- --all` | Обрабатывает миграции в обратном порядке |

Если таблицы `_prisma_migrations` нет, скрипт без явного имени выбирает каталоги с `down.sql` в обратном лексикографическом порядке. В этом режиме выбор основан на файлах проекта, а не на истории конкретной базы.

Передавайте имя отдельным аргументом после `--target`. Допустимы латинские буквы, цифры, дефис и подчёркивание. Пустое значение, отсутствие значения после флага и недопустимые символы приводят к результату `invalid-target` до начала отката. Команда выводит подсказку и завершается с кодом `1`. При полном отсутствии флага действует выбор последней миграции. Ошибки выполнения SQL по-прежнему прерывают откат.

## Подключение библиотеки

Для подключения пакета к другому проекту с Fastify установите зависимости:

```bash
npm install @kep4yk/rbac-jwt-core fastify@5 @prisma/client@6 ioredis
```

Подготовьте Prisma Client по [схеме проекта](prisma/schema.prisma). В примере приложение передаёт модулю уже созданные подключения и секрет подписи. Маршрут `/admin/panel` приведён для примера интеграции.

```typescript
import Fastify from 'fastify';
import type { PrismaClient } from '@prisma/client';
import type { Redis } from 'ioredis';
import { initRbacModule, verifyTokenHook } from '@kep4yk/rbac-jwt-core';

export async function createApp(dbClient: PrismaClient, redisClient: Redis, jwtSecret: string) {
  await initRbacModule({ dbClient, redisClient, jwtSecret });
  const app = Fastify();

  app.get('/admin/panel', {
    preHandler: verifyTokenHook(['Admin']),
  }, async () => ({ message: 'Доступ разрешён' }));

  return app;
}
```

Для Express-совместимых приложений доступен `expressAuthMiddleware`. Функция `authenticateRequest` проверяет запрос без привязки к фреймворку. Полный список экспортов находится в [src/index.ts](src/index.ts).

## Changelog

### Изменения после 1.0.0

- Добавлена предварительная проверка явно заданного имени миграции. Некорректный ввод обрабатывается до выполнения отката.
- Добавлен тест для пустого имени, обновлены проверки отклонённых имён.

### v1.0.0 — стабильный релиз

- Реализовано ядро генерации и валидации JWT-токенов.
- Добавлен HTTP-хук `verifyTokenHook` для Fastify.
- Интегрировано кэширование ролей через Redis.
- Внедрён механизм Blacklist для мгновенного отзыва токенов.
- Настроена DI-архитектура для безопасной инициализации через `initRbacModule`.

