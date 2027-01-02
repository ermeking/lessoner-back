# Архитектура бэкенда (`edu-api`)

> Бизнес-правила (доступ, прогресс, роли, коды ошибок) описаны в `docs/DOMAIN-SHARED.md`: этот документ на них опирается и их не повторяет.
> Формат контента для импорта — `docs/CONTENT-FORMAT-SHARED.md`. План работ — `docs/ROADMAP-BACKEND.md`.

---

## 1. Назначение и границы

`edu-api` — единственный владелец данных и бизнес-логики. Он хранит пользователей, контент, переводы, прогресс и доступы, проверяет все правила доступа, отдаёт REST API для `edu-web`, отправляет письма и импортирует контент из `edu-content`.

Чего `edu-api` не делает: не рендерит HTML, не выполняет код учеников (это делает браузер) и в v1 не принимает загрузку файлов через API. Картинки уроков попадают на сервер только через CLI-импорт.

## 2. Стек

| Назначение | Библиотеки |
|---|---|
| Фреймворк | NestJS (`@nestjs/core`, `@nestjs/platform-express`) |
| Конфигурация | `@nestjs/config` + zod (схема env) |
| БД и ORM | PostgreSQL, Prisma 7 (`prisma`, `@prisma/client`, `@prisma/adapter-pg`, `pg`) |
| Валидация | `class-validator`, `class-transformer` |
| OpenAPI | `@nestjs/swagger` с CLI-плагином |
| Безопасность | `helmet`, `cookie-parser`, `@nestjs/throttler`, `argon2` |
| Логи | `nestjs-pino` (`pino-pretty` только в dev) |
| Письма | `nodemailer` |
| OAuth | `openid-client` |
| CLI | `nest-commander` |
| Импорт контента | `zod`, `yaml`, `gray-matter` |
| Тесты | Jest + `supertest` (стандарт NestJS) |

Версии — последние стабильные на момент старта; зафиксированы в `package.json` и `pnpm-lock.yaml`.

## 3. Структура папок

```
edu-api/
├─ src/
│  ├─ main.ts                    bootstrap: логгер, Swagger; общая настройка приложения — в configure-app.ts (helmet, cookie-parser, префикс /api, версия v1, пайпы, фильтры)
│  ├─ app.module.ts
│  ├─ config/                    env.schema.ts (zod), config.module.ts
│  ├─ prisma/                    prisma.service.ts, prisma.module.ts
│  ├─ generated/prisma/          сгенерированный Prisma Client — не редактировать
│  ├─ common/
│  │  ├─ error-codes.ts          коды из DOMAIN.md, раздел 6
│  │  ├─ app-exception.ts        AppException(code, status, details?)
│  │  ├─ filters/                AllExceptionsFilter → { code, message, details? }
│  │  ├─ guards/                 SessionGuard, RolesGuard
│  │  ├─ middleware/             OriginMiddleware
│  │  ├─ decorators/             @Public, @OptionalAuth, @Roles, @CurrentUser, @ApiErrors
│  │  ├─ translations.ts         pickTranslation — выбор перевода с откатом на ru
│  │  └─ pagination.ts           PageQueryDto, PageResponse<T>
│  ├─ modules/
│  │  ├─ health/
│  │  ├─ auth/                   регистрация, вход, сессии, письма-токены, Google
│  │  ├─ users/                  профиль и пароль
│  │  ├─ mail/                   отправка и шаблоны писем (ru/ky/en)
│  │  ├─ access/                 AccessService + чистые функции правил
│  │  ├─ catalog/                публичное чтение
│  │  ├─ learning/               сдачи, прогресс, подсказки, эталоны, дашборд
│  │  ├─ reports/                обращения учеников
│  │  ├─ admin-content/          CRUD контента, переводы, статусы, порядок
│  │  ├─ admin-users/            пользователи, блокировка, ручная выдача доступа
│  │  └─ stats/                  статистика застреваний и обзор
│  └─ cli/
│     └─ content-import/         команда импорта
├─ prisma/
│  ├─ schema.prisma
│  ├─ migrations/
│  └─ seed.ts
├─ prisma.config.ts
├─ test/                         e2e: *.e2e-spec.ts, factories.ts, helpers.ts
├─ deploy/                       docker-compose.prod.yml, Caddyfile, backup.sh, README.md
├─ docs/                         DOMAIN.md, ARCHITECTURE.md, ROADMAP.md, CONTENT_FORMAT.md
└─ .claude/                      rules/ и skills/ для агентов
```

Каждый модуль устроен одинаково: `<name>.module.ts`, `<name>.controller.ts`, `<name>.service.ts`, `dto/`, `<name>.service.spec.ts`. Модуль `admin-content` для удобства может быть разбит на несколько контроллеров (по сущностям).

## 4. Жизненный цикл запроса

```
запрос
 → pino-http          логирование с requestId; cookie и пароли скрыты
 → helmet, cookie-parser
 → OriginMiddleware   для POST/PUT/PATCH/DELETE: Origin должен совпадать с APP_URL, иначе 403 ORIGIN_FORBIDDEN
 → ThrottlerGuard     лимиты запросов (строже на /auth/* и сдачах)
 → SessionGuard       кука sid → сессия → пользователь
                      @Public — пускает всех; @OptionalAuth — пользователь или null; по умолчанию нужен вход
 → RolesGuard         @Roles('REVIEWER', 'ADMIN')
 → ValidationPipe     whitelist + forbidNonWhitelisted; ошибки → VALIDATION_ERROR с details
 → Controller         только HTTP: параметры, вызов сервиса, маппинг в DTO ответа
 → Service            бизнес-логика; все проверки доступа — через AccessService
 → Prisma
ошибка на любом шаге → AllExceptionsFilter → { code, message, details? }
```

Контроллер не содержит бизнес-логики и не обращается к Prisma напрямую. Сервис никогда не возвращает контроллеру объект, который уйдёт наружу как есть: ответ всегда собирается функцией маппинга в DTO.

## 5. Модули и их зависимости

```
auth ──────▶ mail, users
catalog ───▶ access
learning ──▶ access
admin-users, admin-content, stats ──▶ только prisma и common
reports ───▶ access
cli/content-import ──▶ только prisma и common (запускается отдельным процессом)
```

`access` вынесен в отдельный модуль, чтобы `catalog` и `learning` не зависели друг от друга. Внутри он разделён на две части:

- **чистые функции** в `access.rules.ts`: на вход — уже загруженные данные (порядок уроков, завершённые уроки, есть ли доступ, бесплатный ли курс), на выход — состояния и решения. Никакого Prisma, поэтому их легко проверять табличными юнит-тестами по `DOMAIN.md`;
- **`AccessService`**: загружает данные через Prisma и вызывает чистые функции.

**Модуль `learning`** (сдачи, прогресс, подсказки, эталоны, кабинет) решений о доступе сам не принимает: загружает контекст урока через `AccessService.getLessonContext` и спрашивает `assertCanRead` / `assertCanSubmit` / `assertCanSeeSolution`. Его чистые правила (`learning.rules.ts`): завершение урока, допустимый уровень подсказки, процент прогресса, выбор урока для продолжения, лимит размера кода. Эндпоинты `learning` не принимают `?locale=` (кроме `dashboard`), поэтому «виден ли урок или задание» здесь решает русский оригинал: без опубликованного русского текста сущность скрыта и не блокирует порядок. Сдачи одного пользователя в одном уроке выполняются по одной (advisory-lock в транзакции), иначе два одновременных задания не увидели бы друг друга и урок остался бы незавершённым.

**Модуль `admin-content`** (CRUD контента, порядок, переводы, дерево) зависит только от Prisma и `common`: решений о доступе учеников он не принимает, права проверяет `@Roles('REVIEWER', 'ADMIN')` на классах контроллеров. Контроллеров шесть: по одному на `tracks`, `courses`, `modules`, `lessons`, `exercises` и общий (`content/tree`, порядок, переводы любой сущности). Чистые правила — `admin-content.rules.ts`: переходы статуса перевода, цена и доступ курса (`resolveCoursePricing`), состав полей перевода по сущностям, проверка нового порядка. Ответы собираются функциями `toAdmin…Response` (у задания — с `solution` и `tests`); дерево контента собирает сам сервис. Переводы лежат в пяти разных таблицах, поэтому у каждой сущности свой небольшой адаптер (`translation-stores.ts`), а проверки и переходы — общие (`AdminTranslationsService`).

**Модуль `admin-users`** (пользователи и ручные доступы, только `ADMIN`) зависит от Prisma и `common`. Чистые правила — `admin-users.rules.ts`: кого можно заблокировать (не себя) и на какие курсы выдаётся доступ (только платные). Блокировка в одной транзакции ставит `blockedAt` и удаляет все сессии пользователя. Ручной доступ — всегда `source = MANUAL`, `grantedById` — администратор из сессии, остальное из тела запроса не принимается. Решений «может ли пользователь читать» модуль не принимает: выданный доступ читает `AccessService`.

**Модуль `reports`** (обращения учеников и их разбор) единственный из админских зависит от `access`: сообщить можно только о том уроке, который пользователь вправе читать, а это решает `AccessService.getLessonContext` + `assertCanRead`. Лимит «5 обращений в час на пользователя» считается по таблице `ProblemReport` внутри транзакции под `pg_advisory_xact_lock` на пользователя (как сдачи в `learning`): без блокировки пачка одновременных запросов прошла бы мимо лимита. Чистые правила — `reports.rules.ts`: лимит и окно, кто и когда закрыл обращение (`resolutionFor`).

**Модуль `stats`** (статистика заданий и обзор, `REVIEWER` и `ADMIN`) зависит только от Prisma и `common`. Числа по заданиям считает один параметризованный `$queryRaw` (раздел 11); сортировка по доле успеха и «задания без попыток в конце» — чистая функция в `stats.rules.ts`.

## 6. Каталог эндпоинтов v1

Все пути начинаются с `/api/v1`. У каждого эндпоинта `operationId` вида `<модуль>_<действие>`: из него Kubb генерирует имена функций и хуков во фронтенде, поэтому менять `operationId` без согласования нельзя.

**Доступ:** «публичный» — `@Public`; «опц.» — `@OptionalAuth` (работает и для гостя, но учитывает пользователя); «вход» — нужна сессия; роли указаны явно.

### Служебное и аутентификация

| Метод и путь | Доступ | operationId |
|---|---|---|
| `GET /health` | публичный | `health_check` |
| `POST /auth/register` | публичный | `auth_register` |
| `POST /auth/login` | публичный | `auth_login` |
| `POST /auth/logout` | вход | `auth_logout` |
| `POST /auth/logout-all` | вход | `auth_logoutAll` |
| `GET /auth/me` | вход | `auth_me` |
| `POST /auth/verify-email/send` | вход | `auth_sendVerifyEmail` |
| `POST /auth/verify-email` | публичный | `auth_verifyEmail` |
| `POST /auth/password/forgot` | публичный | `auth_forgotPassword` |
| `POST /auth/password/reset` | публичный | `auth_resetPassword` |
| `GET /auth/google` | публичный | `auth_googleStart` (редирект) |
| `GET /auth/google/callback` | публичный | `auth_googleCallback` (редирект) |
| `PATCH /users/me` | вход | `users_updateMe` |
| `POST /users/me/password` | вход | `users_changePassword` |
| `POST /users/me/delete` | вход, кроме `ADMIN` | `users_deleteMe` |

### Каталог и учёба

| Метод и путь | Доступ | operationId |
|---|---|---|
| `GET /catalog/tracks` | опц. | `catalog_listTracks` |
| `GET /catalog/tracks/:slug` | опц. | `catalog_getTrack` |
| `GET /catalog/courses/:slug` | опц. | `catalog_getCourse` |
| `GET /catalog/courses/:courseSlug/lessons/:lessonSlug` | опц. | `catalog_getLesson` |
| `GET /catalog/sitemap` | публичный | `catalog_getSitemap` |
| `POST /learning/exercises/:id/submissions` | вход | `learning_submit` |
| `POST /learning/lessons/:id/complete` | вход | `learning_completeLesson` |
| `POST /learning/exercises/:id/hints` | вход | `learning_openHint` |
| `GET /learning/exercises/:id/solution` | вход | `learning_getSolution` |
| `GET /learning/lessons/:id/state` | вход | `learning_getLessonState` |
| `GET /learning/dashboard` | вход | `learning_getDashboard` |
| `POST /reports` | вход | `reports_create` |

Все эндпоинты каталога принимают `?locale=ru|ky|en`.

### Админка

`<entity>` — одно из `tracks`, `courses`, `modules`, `lessons`, `exercises`. В `…/translations/:locale` то же значение приходит параметром пути `entity` (перечисление `ContentEntity`), в `PUT /admin/<parent>/:id/order` родитель — `courses` (упорядочивает модули), `modules` (уроки) или `lessons` (задания), перечисление `ReorderParent`.

| Метод и путь | Доступ | operationId |
|---|---|---|
| `GET /admin/content/tree` | REVIEWER, ADMIN | `adminContent_getTree` |
| `GET, POST /admin/<entity>` | REVIEWER, ADMIN | `adminContent_list<Entity>`, `adminContent_create<Entity>` |
| `GET, PATCH, DELETE /admin/<entity>/:id` | REVIEWER, ADMIN | `adminContent_get<Entity>`, `…_update<Entity>`, `…_delete<Entity>` |
| `PUT /admin/tracks/:id/courses` | REVIEWER, ADMIN | `adminContent_setTrackCourses` (состав и порядок) |
| `PUT /admin/<parent>/:id/order` | REVIEWER, ADMIN | `adminContent_reorder` (`{ ids: [] }`) |
| `GET, PUT /admin/<entity>/:id/translations/:locale` | REVIEWER, ADMIN | `adminContent_getTranslation`, `adminContent_upsertTranslation` |
| `PATCH /admin/<entity>/:id/translations/:locale/status` | REVIEWER, ADMIN | `adminContent_setTranslationStatus` |
| `GET /admin/reports` | REVIEWER, ADMIN | `adminReports_list` |
| `PATCH /admin/reports/:id` | REVIEWER, ADMIN | `adminReports_update` |
| `GET /admin/stats/exercises` | REVIEWER, ADMIN | `adminStats_exercises` |
| `GET /admin/stats/overview` | REVIEWER, ADMIN | `adminStats_overview` |
| `GET /admin/users` | ADMIN | `adminUsers_list` |
| `GET /admin/users/:id` | ADMIN | `adminUsers_get` |
| `POST /admin/users/:id/block`, `/unblock` | ADMIN | `adminUsers_block`, `adminUsers_unblock` |
| `POST /admin/users/:id/grants` | ADMIN | `adminUsers_grantCourse` |
| `DELETE /admin/users/:id/grants/:grantId` | ADMIN | `adminUsers_revokeGrant` |

Подробности админского API контента:

- Списки `GET /admin/modules`, `/admin/lessons`, `/admin/exercises` принимают необязательный фильтр `?courseId=`, `?moduleId=`, `?lessonId=` и отдают элементы по порядку; пагинации нет, навигацию по структуре даёт `GET /admin/content/tree`.
- `POST` отвечает 201 с созданным элементом, `PATCH` — 200 с элементом, `DELETE` и `PUT …/order` — 204. Новый элемент встаёт в конец родителя, порядок меняется только через `…/order` (тело `{ ids }` — все дети родителя, ровно по одному разу).
- Занятый `slug` и ссылка в теле на несуществующего родителя — `VALIDATION_ERROR` с `details` (`{ field: 'slug', rule: 'unique' }`, `{ field: 'courseId', rule: 'notFound' }`); `NOT_FOUND` — только когда не найден `:id` из пути.
- Переводы: `PUT` создаёт перевод как `DRAFT`, статус существующего не меняет; `GET` несуществующего — `NOT_FOUND`. Состав полей зависит от сущности (направление: `title`, `description`; курс: `title`, `shortDescription`, `description`; модуль: `title`; урок: `title`, `body`; задание: `title`, `statement` и ровно три `hints`), недостающее поле — `VALIDATION_ERROR` (`required`), лишнее — `notAllowed`.

Подробности пользователей, обращений и статистики:

- Списки `GET /admin/users` и `GET /admin/reports` постраничные: `?page=` (с 1) и `?pageSize=` (по умолчанию 20, не больше 100), ответ `{ items, total, page, pageSize }`. Пользователей можно искать `?search=` по части email или имени без учёта регистра; обращения фильтруются `?status=OPEN|RESOLVED|DISMISSED`, новые первыми.
- `POST /admin/users/:id/block` и `/unblock` отвечают 200 с пользователем; себя заблокировать нельзя (403 `FORBIDDEN`). `POST …/grants` отвечает 201 с доступом, `DELETE …/grants/:grantId` — 204. Выдача: курс должен существовать и быть платным, повторная выдача запрещена — `VALIDATION_ERROR` с `details` (`{ field: 'courseId', rule: 'notFound' | 'notPaid' | 'alreadyGranted' }`); чужой `grantId` по пути другого пользователя — `NOT_FOUND`.
- `POST /reports` отвечает 201 `{ id }`. Ошибки: `NOT_FOUND` (урока нет или он не опубликован), `COURSE_NOT_PURCHASED` (урок платного курса без доступа), `VALIDATION_ERROR` с `{ field: 'exerciseId', rule: 'notInLesson' }` (задание не из этого урока), `RATE_LIMITED` (шестое обращение за час). Автор — всегда пользователь из сессии.
- `PATCH /admin/reports/:id` принимает только `{ status }`. `RESOLVED` и `DISMISSED` запоминают, кто и когда решил; `OPEN` стирает это; повтор того же статуса ничего не перезаписывает.
- `GET /admin/stats/exercises` отдаёт массив без страниц: по каждому заданию `attemptedUsers`, `succeededUsers`, `successRate` (0–1 или `null`, пока никто не пытался), `medianAttemptsToSuccess` (число сдач до первой успешной включительно, медиана по тем, кто справился), `totalSubmissions`, а также `exerciseTitle` (любой доступный перевод: ru, затем ky, затем en; `null`, если переводов нет). `?courseId=` оставляет один курс, `?order=asc|desc` (по умолчанию `asc`: сначала самые трудные); задания без попыток всегда в конце.

Когда задача добавляет или меняет эндпоинт, эта таблица обновляется в том же PR.

## 7. Аутентификация и сессии

- **Пароли.** argon2id, минимальная длина 8 символов. Email приводится к нижнему регистру при записи и поиске.
- **Заблокированный пользователь.** Любой запрос с его сессией получает 403 `USER_BLOCKED`, все его сессии удаляются, кука сбрасывается; вход блокируется после проверки пароля.
- **Сессия.** Случайный токен (32 байта, base64url) хранится в куке `sid`: httpOnly, Secure (в dev — без Secure), SameSite=Lax, срок 30 дней. В таблице `Session` лежит только SHA-256 хеш. Если с `lastUsedAt` прошло больше суток, срок продлевается.
- **Выход.** `logout` удаляет текущую сессию, `logout-all` — все. Смена или сброс пароля удаляет остальные сессии, блокировка — все.
- **Письма-токены.** `UserToken`: хеш токена, одноразовый; подтверждение email действует 24 часа, сброс пароля — 1 час. `password/forgot` всегда отвечает 204.
- **Google.** Authorization code flow через `openid-client` с PKCE (S256) и `nonce`; `state`, `nonce`, проверочная строка PKCE, `redirect` и язык лежат в куке `oauth_google` на 10 минут (httpOnly, путь `/api/v1/auth/google`), по завершении попытки кука удаляется. Email от Google должен быть подтверждён, иначе `OAUTH_FAILED`. Существующий аккаунт с тем же email привязывается. Если его email не был подтверждён, он помечается подтверждённым, `passwordHash` обнуляется, а все его сессии и неиспользованные токены писем удаляются: защита от захвата через заранее созданную регистрацию. Заблокированный пользователь не входит (`USER_BLOCKED`). Параметр `redirect` принимает только относительный путь. Результат callback — всегда редирект: успех на `APP_URL` + `redirect` с кукой `sid`, ошибка на `APP_URL/login?error=<код>`, отмена у Google на `/login`. `redirect_uri` в консоли Google: `<APP_URL>/api/v1/auth/google/callback`. Пока не заданы оба `GOOGLE_CLIENT_ID` и `GOOGLE_CLIENT_SECRET`, оба эндпоинта отвечают 404.
- **Профиль и пароль.** `PATCH /users/me` меняет только `name` и `locale` (остальные поля в теле отклоняются как `VALIDATION_ERROR`). `POST /users/me/password` требует `currentPassword`, если у пользователя есть пароль (неверный или отсутствующий — `INVALID_CREDENTIALS`); у пользователя без пароля (вход только через Google) текущий не нужен, и он задаёт первый. Затем все сессии, кроме текущей, и неиспользованные ссылки сброса пароля удаляются. Есть ли пароль, фронтенд узнаёт из поля `hasPassword` в `MeResponseDto`; лимит 10 в минуту с IP.
- **Подтверждение email.** В v1 не обязательно для учёбы. В v2 оно станет условием покупки.

## 8. Данные

Схема — `prisma/schema.prisma`, Prisma 7: строка подключения задаётся в `prisma.config.ts`, клиент создаётся с `@prisma/adapter-pg` и генерируется в `src/generated/prisma`.

Соглашения:

- **Типы.** Идентификаторы — UUID, даты — UTC, деньги — целые сомы (`Int`).
- **Тексты контента** живут только в таблицах `*Translation`, у самих сущностей текстовых полей нет.
- **`Lesson.courseId`** — осознанная денормализация: slug урока уникален в пределах курса, потому что входит в URL. Сервисы следят, чтобы `courseId` урока совпадал с курсом его модуля.
- **Удаление.** У `Submission` и `LessonProgress` связи `onDelete: Restrict`, поэтому урок или задание со сдачами удалить нельзя (`HAS_SUBMISSIONS`).
- **`contentHash`** в переводах и заданиях нужен импорту, чтобы пропускать неизменённое.
- **Порядок элементов** задаётся полем `position`; при изменении порядка позиции переписываются целиком в одной транзакции.

## 9. Ошибки и логирование

Ошибки бросаются как `AppException(code, httpStatus, details?)` с кодами из `common/error-codes.ts`; этот список повторяет `DOMAIN.md`, раздел 6. `AllExceptionsFilter` превращает любую ошибку в `{ code, message, details? }`. Неизвестные ошибки становятся `INTERNAL_ERROR` и логируются со стеком, но стек никогда не уходит в ответ.

Логи пишет pino в JSON, в dev — в читаемом виде. Каждый запрос получает `requestId`. Заголовок `cookie`, поле `password` и токены из логов вырезаются.

## 10. Импорт контента

Команда: `pnpm content:import <путь> [--course <slug>] [--dry-run] [--force]`, на сервере — `node dist/src/cli/main.js <путь> …`. Реализована на `nest-commander` (`src/cli/`) и работает отдельным процессом с тем же `PrismaService`.

Алгоритм:

1. Прочитать и провалидировать весь пакет (`content-files.ts`): структура папок и zod-схемы по `CONTENT_FORMAT.md`. При любой ошибке остановиться и вывести список ошибок с путями к файлам. Прогон решений через тесты и список разрешённых элементов Markdown не повторяются: это делает `npm run check` в `edu-content`.
2. Для каждого курса открыть транзакцию и сделать upsert сущностей по slug; порядок взять из числовых префиксов `NN-`. Урок ищется по курсу и slug, поэтому при переезде в другой модуль прогресс сохраняется.
3. Для переводов: новый или изменённый (по `contentHash`) получает статус `REVIEW`. Изменённый опубликованный перевод без `--force` пропускается с предупреждением; с `--force` перезаписывается и остаётся `PUBLISHED`.
4. Скопировать `assets/` в `MEDIA_DIR/<курс>/<урок>/` и переписать ссылки в Markdown на `/media/...`. В имя файла добавляется хеш содержимого (`flow-1a2b3c4d.svg`): изменённая картинка меняет адрес, а значит и `contentHash` текста, и её можно кешировать навсегда.
5. После курсов — направления и порядок курсов в них, отдельной транзакцией.
6. Ничего не удалять. Вывести отчёт: создано, обновлено, без изменений, пропущено, «есть в БД, но нет в файлах».

Уточнения:

- **`contentHash` — отпечаток файлов на момент последнего импорта.** Поэтому правка в админке не затирается, пока сам файл не изменился. Если он изменился, неопубликованный текст перезаписывается вместе с правкой.
- **Защита без `--force` действует не только на тексты:** код задания, у которого опубликован хоть один перевод; `access` и `price` опубликованного курса (цену меняют и в админке); `isPreview` его уроков. Порядок, уровень и длительность обновляются всегда.
- **Служебные курсы** (папка с `_`, например `courses/_example`) импортируются только по имени: `--course example`.
- **`--course`** импортирует один курс и не трогает направления; проверяется всё равно весь пакет.
- Новые направления и курсы создаются с `isPublished = false`. `--dry-run` выполняет те же шаги в транзакции и откатывает её, картинки не копируются.
- Одновременные импорты выполняются по очереди (advisory-lock).

### Публикация курса целиком

`node dist/src/cli/main.js publish <course> [--locale ru]` переводит в `PUBLISHED` все тексты курса со статусом `REVIEW`, делает видимыми курс и его направления. Черновики (`DRAFT`) не трогает. Команда не заменяет вычитку: её запускают после неё, вместо сотни нажатий в админке.

## 11. Статистика

Считается SQL-запросами (`$queryRaw` с типизацией результата) по таблице `Submission`. По каждому заданию: сколько пользователей пытались, сколько сдали, доля успеха и медиана попыток до первой успешной сдачи (`percentile_cont(0.5)`). Для обзора: пользователи всего и за 7 дней, сдачи за 7 дней, завершённые уроки. Каждый пользователь учитывается по заданию один раз, сколько бы сдач он ни сделал; «попытки до успеха» — номер первой успешной сдачи пользователя по времени, последующие сдачи не в счёт. Запрос идёт от `Exercise` (`LEFT JOIN`), поэтому задания без сдач попадают в список с пустой долей и медианой. В v1 кеш не нужен; если запросы станут медленными, перейдём на материализованное представление.

## 12. Безопасность

- `helmet`, строгие флаги куки, проверка `Origin` для изменяющих запросов.
- Лимиты запросов: эндпоинты, принимающие пароль или отправляющие письма (`/auth/register`, `/auth/login`, позже `verify-email/send`, `password/forgot`, `password/reset`) — 10 в минуту с одного IP, сдачи — 60 в минуту на пользователя (считается по таблице сдач: глобальный лимитер срабатывает раньше сессии и пользователя не знает), обращения — 5 в час. `GET /auth/me` и выход не ограничиваются строго: сайт вызывает их при каждой загрузке страницы. Остальным эндпоинтам задан общий потолок 300 в минуту с IP. За обратным прокси нужен `trust proxy`, иначе IP у всех один (INFRA-01).
- Защита от mass assignment: DTO с `whitelist` и `forbidNonWhitelisted`.
- Любой запрос к данным пользователя фильтруется по `userId` из сессии, никогда по `id` из тела запроса (защита от IDOR).
- `passwordHash`, `tokenHash` и `Exercise.solution` не уходят наружу; эталон — только через `learning_getSolution` после проверки `AccessService`.
- Параметры редиректа принимают только относительные пути (защита от open redirect).
- Сырые SQL-запросы — только через параметризованный `$queryRaw` с шаблонной строкой, никогда через `$queryRawUnsafe`.

## 13. Тестирование

| Уровень | Что покрываем | Как |
|---|---|---|
| Юнит | `access.rules.ts`, `pickTranslation`, парсинг и валидация импорта, переходы статусов | Jest, без БД; табличные тесты по `DOMAIN.md` |
| e2e | Аутентификация, права ролей, сдачи и прогресс, импорт | Jest + supertest, реальный PostgreSQL (база `edu_test`), таблицы очищаются перед каждым тестом, запуск последовательный (`--runInBand`) |

Хелперы в `test/`: фабрики (`createUser`, `createCourse`, …) и `loginAs(role)`, который возвращает куку. Все изменяющие e2e-запросы отправляются с заголовком `Origin: APP_URL`.

## 14. Конфигурация

| Переменная | Назначение |
|---|---|
| `DATABASE_URL` | Подключение к PostgreSQL |
| `APP_URL` | Публичный адрес сайта: проверка `Origin`, ссылки в письмах |
| `MEDIA_DIR` | Куда импорт кладёт картинки; по умолчанию `./media` |
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS`, `MAIL_FROM` | Отправка писем |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | Вход через Google; задаются только вместе, без них вход через Google выключен |
| `ADMIN_EMAIL`, `ADMIN_PASSWORD` | Только для сида |

Все переменные описаны в zod-схеме и в `.env.example`.

## 15. Развёртывание

Один VPS с Docker Compose: Caddy (HTTPS и маршрутизация), `web`, `api`, `postgres`, том `media`. Caddy отправляет `/api/*` в `api`, `/media/*` раздаёт из тома, всё остальное — в `web`. При старте `api` выполняется `prisma migrate deploy`. Бэкап — `pg_dump` раз в сутки с ротацией 14 дней и выгрузкой за пределы сервера. Файлы лежат в `deploy/`, подробности — в задаче INFRA-01.

## 16. Заделы под следующие версии

| Версия | Что добавится в бэкенде |
|---|---|
| v2 | Модуль `payments` (модель `Payment`, вебхуки провайдера, выдача `AccessGrant` с источником `PURCHASE`), модуль `quizzes` (квизы, тест на уровень, тесты на пропуск, поле `LessonProgress.skipped`), обязательное подтверждение email перед покупкой |
| v3 | Модуль `projects` (`Project`, `ProjectSubmission`, проверка через GitHub API), режим собеседования (`Exercise.isInterview`, `timeLimitSec` уже в схеме) |
| Позже | Модуль `assistant` (AI-помощник на базе Akylai), новые значения `Runtime` (уже есть `JS`, `SQL`, `PYTHON` и `TEXT`, все выполняются в браузере) и серверная песочница |
