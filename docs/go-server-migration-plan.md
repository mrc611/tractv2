# План перехода серверной части Tract на Go

Статус: в работе (ветка `feature/go-server-migration`). Фазы 0–3 реализованы:
инвентарь действий и baseline (`server/contracts/`), ADR-001/002
(`docs/go-migration-adr.md`), каркас Go-сервера в `server/` (health/version
с паритетом TS, pgx-пул, тесты, Dockerfile, compose-профиль `go`, CI job),
read-path `GET /api/tract` (snapshot целиком: sweeps, visibility, редакция
каналов, backfill контактов) — shadow-сравнение с TS по трём пользователям
даёт идентичные снапшоты, латентность ~5 мс против ~26 мс TS-dev;
auth на запись (`login/register/logout/change-password`, recovery-коды,
handoffs, sessions-list/end-others, device-key/revoke, profile,
preferences, push-config, security-overview) с кросс-проверкой Go↔TS
на одной БД (`server/contracts/auth_shadow.py`, 29 проверок):
сессии и scrypt-пароли взаимно совместимы, обзор безопасности совпадает
байт-в-байт (кроме `generatedAt`).
Фаза 4 (ядро) реализована на ветке в объёме write-path: `create-chat`,
`chat-edit/chat-delete/chat-timer/chat-pin/chat-mute/chat-unread/read`,
`typing`, каналы (`channel-join/channel-leave`, `create-channel` — 403 как
в TS), `send/edit-message/delete-message/delete-messages/react/pin-message/
forward-message/save-message`, `mark-views`, контакты (`add-contact`,
`remove-contact`, `lookup`, `search`). Rich-текст и «Статья»
(`internal/richtext`, `internal/richdoc`) портированы с allowlist-санитайзером;
на них добавлены юнит-тесты. Теневое сравнение фазы 4 выполнено на
локальном Postgres 16: `server/contracts/phase4_shadow.py` прогоняет
54 шага (логин, поиск, контакты, чат, отправка/правка/удаление/пересылка,
реакции, закрепление, каналы, mark-views) и сравнивает ответы и строки БД —
0 расхождений (31 строка, включая `edited`/`forwarded_from` копий и порядок
`ids` в mark-views). Не перенесено: `push-subscribe/-unsubscribe` и
SSE-пublish (фаза 5), ручной прогон двумя живыми аккаунтами в UI.
Фаза 5 в работе: SSE `GET /api/events` с hub в памяти, лимиты 4/юзер и
1000 всего, `retry: 3000`, heartbeat 25 с, publish по 34 mutating-действиям —
паритет с TS проверен на живых потоках (401 без куки, заголовки, `event: sync`
после записи, 429 на пятом потоке). `push-subscribe/-unsubscribe` с той же
валидацией и лимитом 10 устройств — паритет по ответам и строкам БД (0
расхождений). Отправка WebPush через `webpush-go` (RFC 8291/8292, VAPID из
`tract_app_keys`/env) и payload с бейджем непрочитанных: собрано, но на
реальном push-сервисе не проверено — нужен живой браузер/устройство.
Фаза 6 выполнена: сигналинг звонков (`call-start/status/answer/end/ice/
delete`, `ice-config` с TURN REST HMAC) и секретный релей (`secret-send/
fetch/ack`: RAM-only очереди по (пользователь, устройство), TTL 5 минут /
7 дней для chat-delete, лимиты 200/5000, округление времени). Паритет с TS
на живых серверах: 35 шагов, 0 расхождений, строки `tract_calls` совпали,
секретные конверты в PostgreSQL не пишутся (0 строк). Не проверено на живом
TURN-сервере: время установки звонка, MOS и relay через coturn.
Фаза 7 выполнена: отдача `GET /api/media/<id>` (фото, голосовые с
ffmpeg-конвертацией в MP3 и RAM-кэшем 32 МБ, файлы с учётом доставки и
Range/206/416) и `GET /api/avatar/<id>` (те же правила видимости, ETag/304,
годовой приватный кэш), бот (`POST /api/bot/invite` и `/api/bot/stats` с
общим секретом и приглашениями от Telegram), админка (`invite-create`,
`admin-edit`, `admin-delete`, только суперюзер @611) и каналы-сид
(`internal/channels`, `cmd/channel ensure|publish`). Паритет с TS на одной
БД: 32 шага, 0 расхождений, 14 строк совпали (медиа/аватар/инвайты/
админка/бот); сид канала отдельно: 29 строк совпали (6 постов, подписки,
леджер), повторный запуск ничего не публикует. Фаза 8 начата: `cmd/tract-init`
(порт `scripts/initialize.ts`: демо-чистка, слияние воркспейсов, перенос
inline-аватаров, «Избранное», первый админ) и `entrypoint.sh` для контейнера
API (init → канал → сервер) готовы; паритет с TS на двух сценариях —
14 и 4 строки, 0 расхождений. Флаг `API_BACKEND=go` в `next.config.ts`
проксирует `/api/*` в Go, по умолчанию всё ещё Node. Миграции goose готовы (`internal/migrate`, базовый снимок схемы;
на существующей БД версия 1 помечается применённой, на пустой —
выполняется). Проверка на проде: Go собран в образ `tract-api:shadow`
в LXC 105 и запущен отдельно от Node (`127.0.0.1:8080`, без init), Node
не тронут. Анонимные ответы совпали (health, version, 401), снапшот
настоящего пользователя — 0 расхождений (порядок `memberIds` в Node =
порядок вставки в БД, поэтому массивы сравнивались без учёта порядка).
Cutover выполнен 2026-12-14 без правки образа Next: Caddy на LXC 100
направил `/api/*` в Go (`192.168.0.50:8080`), остальное осталось на Next.
Go-контейнер `tract-api` (образ `tract-api:prod`, env `/opt/tract-go/api.env`)
сам прогнал миграции, init и канал при старте; бэкап базы снят перед
переключением. Проверено через домен: health/version совпали с Node,
снапшот реального пользователя через Caddy равен ответу Node, SSE отдаёт
`retry: 3000` без буферизации, POST и Set-Cookie проходят. Откат —
вернуть бэкап `/etc/caddy/Caddyfile.bak-go-switch-*` и `systemctl reload caddy`.
Осталось: наблюдение, затем удаление TS-API (фаза 8, финал).

## 1. Цель и границы

Перевести **серверную логику** Tract с TypeScript (Next.js Route Handlers +
Node) на Go, не меняя:

- клиент (React/Next-UI остаётся TypeScript — переписывать интерфейс на Go
  бессмысленно, Go заменяет только API-бэкенд);
- протокол и контракты: `POST /api/tract` (`{action, ...}`), `GET /api/tract`
  (snapshot), SSE `/api/events`, `/api/media/[id]`, `/api/avatar/[id]`,
  `/api/health`, `/api/version`, `/api/bot/*`;
- базу данных: PostgreSQL 16, те же таблицы `tract_*` (22 таблицы в
  `src/db/schema.ts`);
- сессии пользователей: существующие логины **не сбрасываются** (см. §4);
- тексты ошибок на русском — клиент показывает их как есть, паритет обязателен.

Не-цели: смена архитектуры на микросервисы, смена БД, WebSocket вместо SSE,
переписывание Telegram-бота в первую очередь (этап 7, опционально).

## 2. Инвентарь текущего сервера (main)

| Файл | Что делает | Перенос |
|---|---|---|
| `src/app/api/tract/route.ts` (2578 строк, 60 действий) | единый RPC-вход: auth, чаты, сообщения, контакты, звонки, каналы, секретный релей, push, админка, recovery, устройства | разбивается по доменам на таблице маршрутов (§5) |
| `src/lib/server.ts` (677) | snapshot read-model + sweeps, сессии, `currentUser`, рейт-лимиты, публичные пользователи | `internal/snapshot`, `internal/auth`, `internal/store` |
| `src/lib/events.ts` (31) | in-process pub/sub по воркспейсам для SSE | `internal/realtime` (hub) |
| `src/app/api/events/route.ts` | SSE-стрим, лимиты 4/юзер, 1000 всего | Go `GET /api/events` |
| `src/lib/push.ts` (205) | WebPush/VAPID, ключи в `tract_app_keys` | `internal/push` |
| `src/lib/channels.ts` (171) + `scripts/publish-channel-posts.ts` | seed-посты официального канала, паблишер | `internal/channels` + `cmd` worker |
| `src/lib/password.ts` (29) | scrypt `saltHex:hashHex` (64 байта) | Go `x/crypto/scrypt`, тот же формат (§4) |
| `src/lib/secret*.ts` | клиентская криптография секретных чатов; сервер видит только конверты | серверно меняется лишь релей действий `secret-*` |
| `src/db/schema.ts` (420) + `drizzle-kit push` в `container-start.sh` | схема и авто-миграции при старте | версионированные SQL-миграции (goose) + sqlc (§6) |
| `scripts/initialize.ts`, `ensure-tract-channel.ts`, миграции | первый запуск, сид канала | `cmd/tract-init` |
| `src/app/api/media/[id]`, `avatar/[id]` | отдача байтов из bytea с проверкой видимости | `internal/media` |
| `src/app/api/bot/*`, `scripts/telegram-bot.mjs` | бот API + отдельный поллер (сервис `telegram-bot` в compose) | этап 7 |
| `Dockerfile`, `compose.yaml`, `scripts/deploy.sh` | Next standalone, rollback-образ `tract-messenger:rollback` | добавляется сервис `api` (Go), деплой/откат (§8) |

Действия `/api/tract` по доменам (60): auth — `login/register/logout/
change-password/recovery-*/handoff-*/sessions-*/device-key/device-revoke/
security-overview`; чаты и сообщения — `create-chat/chat-*/send/edit-message/
delete-message(s)/forward-message/save-message/pin-message/read/mark-views/
react/search/typing`; контакты — `lookup/add-contact/remove-contact/
preferences/profile`; звонки — `call-start/answer/end/delete/status/
ice-config`; каналы — `create-channel/channel-join/channel-leave`;
секретный релей — `secret-send/secret-fetch/secret-ack`; push —
`push-config/push-subscribe/push-unsubscribe`; админ — `admin-edit/
admin-delete/invite-create`.

## 3. Целевая архитектура

```
Браузер ──► Next.js (только UI, как сейчас) ──rewrites/proxy──► Go api (internal)
                                                                   │
                                              PostgreSQL 16 ◄──────┘
                              coturn (без изменений) · telegram-bot (до этапа 7)
```

- Go — отдельный контейнер `api` во внутренней сети compose; наружу ходит
  только через прокси Next (тот же домен, куки и пути не меняются).
  Альтернатива «Go раздаёт API напрямую + nginx» — ADR-002, решение до фазы 2.
- HTTP — стандартный `net/http` (роутинг по шаблонам Go 1.22+), минимум
  внешних зависимостей. БД — `pgx/v5` + сгенерированные sqlc-запросы.
- Один инстанс Go (как сейчас один Node): SSE-hub в памяти процесса;
  при появлении второй реплики — мост через `LISTEN/NOTIFY` (этап 8+).
- Логи — `log/slog` (structured JSON), трейсинг по необходимости позже.

Структура Go-репозитория (внутри того же монорепо, каталог `server/`):

```
server/
  cmd/api/main.go            # точка входа, graceful shutdown
  cmd/tract-init/main.go     # initialize + ensure channel (бывш. tsx-скрипты)
  cmd/migrate/main.go        # goose-обёртка (или отдельный бинарь goose)
  internal/auth/             # сессии, scrypt, recovery, handoffs, устройства
  internal/chats/            # чаты, участники, контакты, папки/закрепления
  internal/messages/         # send/edit/delete/react/views/search
  internal/calls/            # сигналинг, SDP-валидация, ICE-конфиг
  internal/secret_relay/     # конверты secret-* (без расшифровки)
  internal/channels/         # каналы и подписки
  internal/push/             # подписки, VAPID, отправка WebPush
  internal/media/            # media/avatar отдача и заливка
  internal/snapshot/         # GET /api/tract read-model (паритет с server.ts)
  internal/realtime/         # SSE hub + publish после записей
  internal/store/            # sqlc-пул, транзакции, rate-limit
  internal/httpapi/          # роутер-table по действиям + middleware
  migrations/                # версионированные SQL (стартуем с дампа схемы)
  contracts/                 # golden-фикстуры ответов (фаза 0)
```

## 4. Совместимость, которую нельзя сломать

1. **Сессии.** Кука `tract_session` — opaque-токен; в БД лежит
   `sha256(token)` hex (`tract_sessions.token`, `src/lib/server.ts:135-156`).
   Go проверяет точно так же → после переключения все логины живы.
   Флаги куки (HttpOnly, SameSite, Secure по политике заголовков) Go-код
   обязан повторять один в один (фаза 0 — тест на заголовки).
2. **Пароли.** Формат `saltHex:scryptHex`, scrypt N=16384 r=8 p=1, 64 байта
   (`src/lib/password.ts`). Go `x/crypto/scrypt` с теми же параметрами
   верифицирует старые хеши; новые пишем в том же формате (переход на
   argon2id — отдельной задачей с rehash-on-login, не в этой миграции).
3. **Контракт ошибок.** Русские строки `ApiError` и HTTP-статусы — часть
   контракта; golden-тесты фиксируют их до переноса (фаза 0).
4. **Секретные чаты.** Сервер хранит/пересылает только зашифрованные
   конверты; клиентская крипта (`src/lib/secret.ts`) не меняется вообще.
5. **SSE.** Событие — просто сигнал «перечитай snapshot»: порядок и
   частота `publish(workspace)` после записей повторяем, протокол не трогаем.
6. **Snapshot-sweeps.** `snapshot()` сейчас заодно чистит просроченные
   вызовы/медиа (`src/lib/server.ts`). В Go sweeps выносятся в фоновые
   джобы под Postgres advisory lock — по отдельному шагу, не «в нагрузку»
   к чтению (фаза 2 включает снятие sweeps с read-path).

## 5. Фазы (каждая заканчивается рабочим откатом)

### Фаза 0 — Заморозка контракта и страховка
- Golden-фикстуры: прогнать ключевых пользователей по всем 60 действиям на
  TS-сервере, сохранить запросы/ответы/статусы в `server/contracts/`.
- Снять базовые метрики: p95 `GET /api/tract` (snapshot), `/api/events`
  живучесть, размер образа, RSS Node-процесса.
- ADR-001 (Go рядом, Next проксирует), ADR-002 (проксирование vs прямой порт).
- Приёмка: фикстуры зелёные на текущем сервере; список env-переменных собран.

### Фаза 1 — Скелет и инфраструктура
- `server/` модуль, `cmd/api` с `/api/health` и `/api/version` паритетом,
  `Dockerfile` (multi-stage, distroless/scratch + CA), CI: `gofmt/vet/lint/test`.
- compose: сервис `api` под профилем, `deploy.sh` умеет собирать Go-образ.
- Приёмка: health-check Go проходит в контейнере; локально рядом с Next.

### Фаза 2 — Read-path: snapshot
- Go `GET /api/tract`: `currentUser` по куке (тот же digest) + snapshot
  целиком (все 22 таблицы чтения) на sqlc-запросах; порядок сортировок —
  по фикстурам.
- Теневое сравнение: Go отвечает в фоне, расхождения только логируются.
- Приёмка: 0 расхождений с фикстурами на теневом прогоне; p95 не хуже TS.

### Фаза 3 — Auth и сессии
- Действия: `login/register/logout/change-password`, recovery-*, handoff-*,
  sessions-*, device-key/revoke, `security-overview`, `profile`,
  `push-config` (чтение VAPID). Scrypt-совместимость (§4.2) тестом.
- Приёмка: старая кука работает на Go; старый пароль логинится; новый
  пароль логинится и на TS (обратная совместимость периода перехода).

### Фаза 4 — Ядро: чаты, сообщения, контакты
- `create-chat/chat-*`, `send/edit-message/delete-message(s)/forward/
  save-message/pin-message/read/mark-views/react/search/typing`, контакты.
- Рейт-лимиты `limit()` — та же семантика upsert-окна в Go-store.
- Приёмка: контрактные тесты по домену зелёные; ручной прогон кабинета
  двумя аккаунтами (chat + второй девайс) без падений.

### Фаза 5 — Realtime и push
- SSE `/api/events` (лимиты 4/юзер, 1000 всего), publish после каждой
  записи как в TS; WebPush подписки+отправка (библиотеку выбрать в фазе 5
  по критерию «RFC 8291/8292, maintained»), VAPID-ключи те же из БД.
- Приёмка:enabled второй девайс обновляется мгновенно; push доходит;
  лимит стримов держится под нагрузкой соединениями.

### Фаза 6 — Звонки и секретный релей
- `call-*`, `ice-config`, SDP-валидация (та же замена CRLF, fuzz-тест
  парсинга), `secret-send/fetch/ack` как прозрачная релейная таблица.
- Приёмка: звонок между двумя браузерами через coturn; секретное сообщение
  доставляется, сервер конверт не читает (проверка фикстурой).

### Фаза 7 — Периферия (выполнено)
- `media/avatar` отдача, `bot/*` маршруты, каналы/сид-паблишер →
  `cmd`-джоба, `admin-*`, `invite-create`.
- Telegram-бот: оставить Node-сервис как есть, либо переписать последним
  (отдельное решение; на работу мессенджера не влияет). Серверные
  эндпоинты бота уже в Go; сам поллер `telegram-bot` остался Node-сервисом.
- Приёмка: паритет по фикстурам всех оставшихся действий — `phase7_shadow.py`
  (32 шага, 14 строк) и режим `channel` (29 строк), плюс `go test ./...`.

### Фаза 8 — Cutover и чистка (в работе)

Сделано: `cmd/tract-init` (`phase8_init.py`), `entrypoint.sh`, флаг
`API_BACKEND=go` + `API_BACKEND_URL` в Next (прокси API в Go, UI остаётся
на Next), goose-миграции (`cmd/migrate`, базовый снимок схемы) и
инструкция по доступу к серверу — `docs/server-access.md`.

Теневая проверка на LXC 105 (2026-12-15): образ `tract-api:shadow`,
контейнер отдельно от Node на `127.0.0.1:8080`, точка входа — только API
(без init и канала). Анонимные ответы совпали, снапшот реального
пользователя — 0 расхождений. Временная сессия удалена, контейнер снят,
Node работал без перезапуска.

Осталось: прогон стека с `API_BACKEND=go`, наблюдение, удаление TS-API.
- Переключить прокси Next `/api/* → Go` одним флагом окружения; окно —
  минуты, сессии сохраняются (§4.1), даунтайма нет (приём запросов не
  прерывается: сначала прогреть Go, потом переключить).
- `container-start.sh`: `goose up` вместо `drizzle-kit push`, `tract-init`
  вместо tsx; удалить TS-сервер (`src/lib/server*.ts`, route-handlers API,
  drizzle) одним коммитом после периода наблюдения.
- Rollback-образ для Go по аналогии с `tract-messenger:rollback`;
  откат cutover = вернуть флаг прокси на Node (код ещё на месте).
- Приёмка: 2 недели без инцидентов → удалить Node API-путь и schema-DSL.

## 6. Данные и миграции

- Стартовое состояние миграций = фактическая схема продакшена (дамп
  `tract_*`), далее только версионированные SQL (goose), без
  `drizzle-kit push` в проде. Схема в `src/db/schema.ts` остаётся
  источником правды до фазы 8, после — SQL-миграции.
- Слои: `pgxpool` → sqlc (запросы рядом с доменами), запрет сырого
  конкатенированного SQL вне store.
- Ветка `feature/stories` (свои таблицы сторис) мигрирует после слияния
  в main отдельным мини-планом; в Go она не блокирует фазы 0–8.

## 7. Тестирование и observability

- Контрактные golden-тесты (фаза 0) гоняются на каждый домен своей фазы.
- Интеграционные — testcontainers PostgreSQL 16; юнит — `-race` для hub.
- Fuzz: SDP-парсинг, cookie/token digest, scrypt-проверка кривых хешей.
- Нагрузочный smoke: snapshot/login под конкуренцией (k6 или Go `hey`-подобный
  сценарий), сравнение с базой фазы 0.
- Логи формата slog JSON с `workspace/user/action` полями; метрики `/metrics`
  (Prometheus) — фаза 5+, наружу не публикуем.

## 8. Деплой на сервер (pve, LXC 105)

- Новые образы: `tract-api:<version>` (Go, ~20–40 МБ) рядом с текущим app.
- `scripts/deploy.sh`: сборка Go опционально, прокси-флаг `API_BACKEND=go|node`
  в env app-контейнера; откат — флажок + перезапуск, сессии не трогаем.
- Ресурсы: Go-инстанс на порядок легче Node — лимиты контейнера не повышаем;
  на переходный период оба процесса в пределах текущих ресурсов хоста.

## 9. Риски и митигации

| Риск | Митигация |
|---|---|
| Куки/сессии разойдутся → массовый logout | §4.1 + тест заголовков куки в фазе 0; проверка вручную на стейдже |
| Scrypt-параметры не совпадут → нельзя войти | кросс-тест векторов Node↔Go в фазе 3 до cutover |
| Snapshot расходится в сортировке/полях | golden-фикстуры, теневое сравнение фазы 2 |
| SSE-write виден только своему процессу при dual-run | dual-run только shadow-read; cutover одним флагом (фаза 8) |
| Русские тексты ошибок разъезжаются | фикстуры фиксируют строки; ревью по ним |
| Sweeps в snapshot — скрытая логика | отдельный шаг фазы 2 с advisory lock и тестами |
| Параллельные фичи на TS (сторис) | после фазы 2 новые серверные фичи — только при необходимости, с зеркалированием в Go-план |

## 10. Оценка и порядок работ

Грубо (один разработчик, с учётом тестов): фаза 0 — 2–3 дня; фаза 1 — 2 дня;
фаза 2 — 4–6 дней; фаза 3 — 3–4 дня; фаза 4 — 6–8 дней; фаза 5 — 3–4 дня;
фаза 6 — 3–4 дня; фаза 7 — 3–5 дней (бот опционально +3); фаза 8 — 2–3 дня.
Итого ~5–7 недель неспешной работы вечерами — либо 2–3 недели плотно.
Каждая фаза коммитится и мержится в main независимо: Go-код растёт рядом,
прод переключаем только в фазе 8.

## 11. Открытые вопросы (закрыть до соответствующих фаз)

- ADR-002: проксирование через Next или отдельный публичный порт Go + nginx
  (нужно решение до фазы 2).
- Библиотека WebPush: кандидат + спайк совместимости с существующими
  подписками (фаза 5).
- Telegram-бот: переписываем на Go или оставляем Node-сервисом (фаза 7).
- Argon2id для новых паролей: делать ли rehash-on-login после миграции.
