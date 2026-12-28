# Развёртывание

Один сервер с Docker: Caddy (HTTPS), сайт, API, PostgreSQL. Всё лежит в `/opt/edu`.

Эти файлы проверяет GitHub Actions («Image»): поднимает стек, импортирует пример курса, делает бэкап и восстанавливает из него базу. На настоящем сервере инструкция ещё не проверялась.

## Что понадобится

- Сервер с Ubuntu 24.04, от 2 ГБ памяти, открыты порты 80 и 443.
- Домен с записью A на адрес сервера.
- SMTP для писем.
- В `lessoner-front` на GitHub: Settings → Secrets and variables → Actions → Variables → `APP_URL` = `https://домен`. Адрес вшивается в сайт при сборке, поэтому нужен до неё.

Образы собираются сами после слияния в `main`. Чтобы сервер скачивал их без входа, сделайте пакеты `lessoner-back` и `lessoner-front` публичными (GitHub → Packages → Package settings). В образах нет ни секретов, ни уроков. Иначе выполните на сервере `docker login ghcr.io` с токеном `read:packages`.

## Первый запуск

```bash
curl -fsSL https://get.docker.com | sh
mkdir -p /opt/edu && cd /opt/edu
# скопировать сюда содержимое папки deploy/
cp .env.example .env && chmod 600 .env
nano .env                       # домен, пароль базы, SMTP
alias dc='docker compose'
dc up -d --wait
curl https://домен/api/v1/health   # {"status":"ok","db":"ok"}
```

Миграции применяются сами при старте API.

**Администратор.** Зарегистрируйтесь на сайте и подтвердите email, затем:

```bash
dc exec postgres psql -U edu -c "UPDATE \"User\" SET role = 'ADMIN' WHERE email = 'you@example.kg'"
```

`prisma db seed` на сервере не запускается: он создаёт демо-курсы.

## Если на сервере уже есть другой сайт

Порты 80 и 443 заняты, поэтому Lessoner слушает только `127.0.0.1:8190`, а наружу его выводит уже работающий прокси. Память контейнеров ограничена, чтобы не мешать соседям.

Команда запускается на своём компьютере, с которого открыт SSH:

```bash
git clone https://github.com/ermeking/lessoner-back /tmp/lessoner-deploy
/tmp/lessoner-deploy/deploy/remote-deploy.sh root@сервер домен
```

Скрипт сначала только смотрит на сервер и спрашивает разрешение. Он пишет в `/opt/lessoner` и не меняет чужие контейнеры и настройки прокси. Повторный запуск обновляет установку, `.env` при этом сохраняется.

Письма в этом режиме никуда не уходят, их показывает Mailpit: `ssh -L 8191:127.0.0.1:8191 root@сервер`, затем http://localhost:8191. Для настоящей почты впишите SMTP в `.env` и уберите `docker-compose.test-mail.yml` из `COMPOSE_FILE`.

Если прокси на сервере — Caddy, домен подключает ещё одна команда. Она сохраняет старые настройки и возвращает их, если что-то пошло не так:

```bash
ssh root@сервер 'sh -s домен' < /tmp/lessoner-deploy/deploy/connect-caddy.sh
```

Любой другой прокси должен передавать `Host`, `X-Forwarded-Proto` и `X-Forwarded-For`.

## Уроки

```bash
git clone git@github.com:ermeking/lessoner-content.git   # нужен ключ с доступом на чтение
dc run --rm -v /opt/edu/lessoner-content:/content:ro api node dist/src/cli/main.js /content --dry-run
dc run --rm -v /opt/edu/lessoner-content:/content:ro api node dist/src/cli/main.js /content
```

Импортированные тексты ждут публикации в админке, раздел «На проверке». Опубликовать весь курс сразу:

```bash
dc exec api node dist/src/cli/main.js publish intro-to-programming
```

## Обновление

```bash
./backup.sh
dc pull && dc up -d --wait
```

## Откат

В `.env` укажите хеш прошлого коммита в `API_TAG` или `WEB_TAG` и выполните `dc up -d --wait`. Миграции назад не откатываются: если новая версия изменила базу, восстановите ещё и бэкап, сделанный перед обновлением.

## Бэкапы

`backup.sh` сохраняет базу в `backups/`, хранит 14 дней и выгружает копию командой из `BACKUP_UPLOAD_CMD`. Пока команда пуста, копия есть только на этом же сервере.

```bash
crontab -e
0 21 * * * /opt/edu/backup.sh >> /opt/edu/backups/backup.log 2>&1   # 03:00 по Бишкеку, если сервер в UTC
```

Картинки уроков в бэкап не входят: их возвращает повторный импорт с `--force`, а он перезаписывает опубликованные тексты версией из файлов. Если уроки правились в админке, копируйте ещё и том `edu_media`.

**Восстановление** заменяет всю базу:

```bash
./restore.sh backups/edu-20270101-210000.dump --yes
```

Проверьте его один раз до запуска и потом раз в несколько месяцев.

## Если что-то не работает

- `dc ps` и `dc logs --tail 100 api` — состояние и последние записи.
- Нет HTTPS: проверьте запись A и порты 80 и 443, затем `dc logs caddy`.
- API не стартует: в журнале будет имя переменной с ошибкой или неудачная миграция.
