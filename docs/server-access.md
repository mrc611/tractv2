# Доступ к серверу (для любого агента)

Как подключаться к серверу Tract. Инструкция только про доступ: ничего не
менять без явной просьбы владельца.

Защита, VPS-релей и контроль целостности — `docs/security-hardening.md`,
скрипты — `deploy/security/`.

## 1. Сеть

Сервер в домашней сети `192.168.0.0/24`, снаружи закрыт. Нужен VPN
владельца: AmneziaWG, профиль «militia» (`~/Downloads/militia.conf`).
Проверка, что VPN работает:

```sh
scutil --nc list | grep -i connected
ifconfig utun5 | grep 'inet 10.66.66.'
ping -c 2 192.168.0.200
```

Без VPN `pve.611.su` (198.20.1.250) отвечает и сразу закрывает SSH.

## 2. SSH

На машине владельца уже есть ключ `~/.ssh/id_ed25519_pve611` и запись
`pve611` в `~/.ssh/config` (`192.168.0.200`, user `root`).

```sh
ssh pve611          # Proxmox, root по ключу
ssh pve611 'pct list'
```

Если ключа нет, вход по паролю: пользователь `root` или `admin`.
Пароль спрашивать у владельца; в репозиторий его не писать.

Из интернета без VPN SSH недоступен. Не открывать порты и не менять
firewall без просьбы.

## 3. Где живёт приложение

| Что | Где |
|---|---|
| Proxmox VE 9.3 | `pve.611.su` = `192.168.0.200` |
| LXC 105 «tract» | `192.168.0.50`, 4 ядра, 4 ГБ, 30 ГБ |
| Docker-стек | внутри LXC 105, каталог `/opt/tract` |
| База | контейнер `tract-db-1` (Postgres 16) |
| Приложение | `tract-app-1` на `127.0.0.1:3000` |
| TURN | `tract-turn-1`, сеть хоста |
| Бот | `tract-telegram-bot-1` |
| Бэкапы | `/opt/tract-backups`, дампы `*.sql` |

Полезные команды (только чтение):

```sh
ssh pve611 'pct exec 105 -- docker ps'
ssh pve611 'pct exec 105 -- docker logs --tail 50 tract-app-1'
ssh pve611 'pct exec 105 -- bash -lc "cd /opt/tract && docker compose ps"'
ssh pve611 'pct exec 105 -- bash -lc "curl -s localhost:3000/api/health"'
```

## 4. Теневая проверка Go рядом с Node

Go-сервер можно поднять отдельно и не трогать Node. Схема: код в
`/opt/tract-go`, образ `tract-api:shadow`, контейнер только на
`127.0.0.1:8080`, точка входа без init/канала.

```sh
# код на сервер (с машины, где есть репозиторий)
cd tractv2 && tar -cf /tmp/tract-go-src.tar server
scp /tmp/tract-go-src.tar pve611:/tmp/
ssh pve611 'pct push 105 /tmp/tract-go-src.tar /tmp/tract-go-src.tar'
ssh pve611 'pct exec 105 -- bash -c "mkdir -p /opt/tract-go && tar -xf /tmp/tract-go-src.tar -C /opt/tract-go"'

# образ
ssh pve611 'pct exec 105 -- bash -c "cd /opt/tract-go/server && docker build -t tract-api:shadow ."'

# env как у app, без node-переменных
ssh pve611 'pct exec 105 -- bash -c "docker inspect tract-app-1 --format \'{{range .Config.Env}}{{println .}}{{end}}\' | grep -vE \'^(NODE_ENV|HOSTNAME|PORT|PATH)=\' > /tmp/api.env && echo API_PORT=8080 >> /tmp/api.env && chmod 600 /tmp/api.env"'

# запуск: отдельное имя, сеть та же, порт только локальный, без init
ssh pve611 'pct exec 105 -- bash -c "docker run -d --name tract-api-shadow --restart no --network tract-internal -p 127.0.0.1:8080:8080 --env-file /tmp/api.env --entrypoint /usr/local/bin/tract-api tract-api:shadow"'
```

Проверка чтения: `curl 127.0.0.1:3000/api/...` против `127.0.0.1:8080/api/...`.
Для снапшота нужна сессия: временная строка в `tract_sessions`
(agent `parity-check`), потом её удалить.

После проверки:

```sh
ssh pve611 'pct exec 105 -- bash -c "docker stop tract-api-shadow && docker rm tract-api-shadow && rm -f /tmp/api.env"'
```

## 5. Прод сейчас: API на Go

Вход: Caddy на LXC 100 (`192.168.0.201:443`, домен `tract.611.su`).
С 2026-12-14 `/api/*` идёт в Go, остальное — в Next:

```
tract.611.su {
	encode zstd gzip
	handle /api/* { reverse_proxy 192.168.0.50:8080 { flush_interval -1 } }
	handle        { reverse_proxy 192.168.0.50:3000 }
}
```

- Go: контейнер `tract-api` на LXC 105, образ `tract-api:prod`, код в
  `/opt/tract-go`, env в `/opt/tract-go/api.env` (chmod 600), порт
  `192.168.0.50:8080`.
- Node: контейнер `tract-app-1` на `:3000`, не менялся.
- `BUILD_ID` и `APP_VERSION` у Go равны значениям Node, иначе установленное
  PWA покажет ложное обновление.

Бэкап конфига Caddy: `/etc/caddy/Caddyfile.bak-go-switch-*`.

### Откат на Node

```sh
ssh pve611 "pct exec 100 -- bash -s" <<'EOF'
cp /etc/caddy/Caddyfile.bak-go-switch-20261214-2041 /etc/caddy/Caddyfile
caddy validate --config /etc/caddy/Caddyfile && systemctl reload caddy
EOF
```

Даунтайма нет: Caddy перечитывает конфиг без разрыва соединений.

### Обновить Go-сервер

```sh
cd tractv2 && tar -cf /tmp/tract-go-src.tar server && scp /tmp/tract-go-src.tar pve611:/tmp/
ssh pve611 'pct push 105 /tmp/tract-go-src.tar /tmp/tract-go-src.tar && pct exec 105 -- bash -c "tar -xf /tmp/tract-go-src.tar -C /opt/tract-go && cd /opt/tract-go/server && docker build --build-arg APP_VERSION=... --build-arg BUILD_ID=... -t tract-api:prod . && docker rm -f tract-api && docker run -d --name tract-api --restart unless-stopped --network tract-internal -p 192.168.0.50:8080:8080 --env-file /opt/tract-go/api.env tract-api:prod"'
```

## 6. Правила для агента

- Сначала чтение: `docker ps`, логи, `/api/health`, `/api/version`.
- Любая запись (деплой, рестарт, миграция, правка `.env`) — только после
  явного «да» владельца.
- Не запускать `drizzle-kit push`, `docker compose down -v`, `git push`,
  не удалять бэкапы и тома.
- Пароли и ключи не печатать в чат и не коммитить.
- Перед изменениями делать дамп базы в `/opt/tract-backups`.
