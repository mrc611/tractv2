# Защита Tract: VPS-релей, контроль целостности, мониторинг

Коротко о границах: абсолютной защиты нет. Задача — сделать взлом дорогим и
заметным. Свою криптографию не пишем: E2E только на готовом протоколе
(MLS или Signal), звонки — через свой TURN.

Сейчас `tract.611.su` указывает прямо на домашний IP: провайдер видит, что
сервер принимает соединения. Шаг 1 меняет это без переделки приложения.

## 1. VPS-релей через WireGuard

Схема:

```
клиент ──TLS──▶ VPS (публичный IP) ══WireGuard══▶ домашний Proxmox ──▶ LXC 100 (Caddy) ──▶ app/api
                 DNAT tcp/443, 80                  10.9.0.2              192.168.0.201
```

VPS пересылает TCP как есть: TLS заканчивается дома, VPS видит только
шифрованные байты. Провайдер дома видит один UDP-туннель до VPS.

### 1.1. Ключи и адреса

На VPS и на Proxmox:

```sh
apt install -y wireguard-tools
umask 077
wg genkey | tee /etc/wireguard/wg0.key | wg pubkey > /etc/wireguard/wg0.pub
```

Адреса туннеля: VPS `10.9.0.1/24`, дом `10.9.0.2/24`. Порт `51820/udp`.

### 1.2. VPS

`/etc/wireguard/wg0.conf`:

```ini
[Interface]
Address = 10.9.0.1/24
ListenPort = 51820
PrivateKey = <ключ VPS>
# Релей должен уметь пересылать пакеты из туннеля и в туннель.
PostUp = sysctl -w net.ipv4.ip_forward=1
# MSS под MTU туннеля, иначе крупные ответы зависают.
PostUp = nft add table inet tract; nft add chain inet tract fwd '{ type filter hook forward priority 0; }'
PostUp = nft add rule inet tract fwd tcp flags syn tcp option maxseg size set rt mtu

[Peer]
PublicKey = <ключ дома>
AllowedIPs = 10.9.0.2/32
```

`/etc/nftables.conf` (DNAT на домашний Caddy и на почтовый/ACME порт):

```ini
table ip nat {
  chain prerouting {
    type nat hook prerouting priority -100;
    iifname "eth0" tcp dport { 80, 443 } dnat to 10.9.0.2
  }
}
table ip filter {
  chain forward {
    type filter hook forward priority 0; policy drop;
    iifname "wg0" oifname "eth0" accept
    iifname "eth0" oifname "wg0" ct state new,established accept
  }
}
```

```sh
systemctl enable --now wg-quick@wg0
nft -f /etc/nftables.conf && systemctl enable --now nftables
```

### 1.3. Домашний Proxmox

`/etc/wireguard/wg0.conf`:

```ini
[Interface]
Address = 10.9.0.2/24
PrivateKey = <ключ дома>
MTU = 1420

[Peer]
PublicKey = <ключ VPS>
Endpoint = <IP VPS>:51820
AllowedIPs = 10.9.0.1/32
PersistentKeepalive = 25
```

```sh
systemctl enable --now wg-quick@wg0
```

Пересылка с Proxmox на Caddy (LXC 100):

```sh
sysctl -w net.ipv4.ip_forward=1
iptables -t nat -A PREROUTING -i wg0 -p tcp --dport 443 -j DNAT --to 192.168.0.201:443
iptables -t nat -A PREROUTING -i wg0 -p tcp --dport 80  -j DNAT --to 192.168.0.201:80
iptables -A FORWARD -i wg0 -o vmbr0 -p tcp -m multiport --dports 80,443 -j ACCEPT
```

Сохранить: `apt install iptables-persistent && netfilter-persistent save`.
Постоянная пересылка: `net.ipv4.ip_forward=1` в `/etc/sysctl.d/99-tract.conf`.

### 1.4. Роутер и DNS

- Убрать проброс 443/80 с домашнего WAN на LXC 100. Наружу остаётся только
  исходящий UDP 51820 к VPS (NAT сам откроет обратный путь).
- A-запись `tract.611.su` перевести на IP VPS. TTL заранее уменьшить до 300.
- Сертификаты остаются у Caddy дома. Если выпуск через HTTP-01, порт 80
  должен идти через туннель (в примерах выше он уже проброшен). Надёжнее
  перевести Caddy на DNS-01: тогда 80 наружу не нужен.

### 1.5. Ограничение: реальные IP

После DNAT Caddy видит адрес туннеля, а не клиента. Что делать:

- просто принять: `TRUST_PROXY=false`, лимиты считаются общим ведром
  (поднять значения, если начнут срабатывать зря);
- либо включить PROXY protocol: на VPS `nginx stream` с `proxy_protocol on`,
  в Caddy задать `listener_wrappers { proxy_protocol }` и `trusted_proxies`.
  Это сложнее, и версию Caddy 2.6.2 надо проверить в тесте.

Для приватности первый вариант лучше: сервер не хранит IP клиентов.

### 1.6. TURN для звонков

Лучше поставить coturn на сам VPS и не пускать медиа домой: тогда
собеседники видят только VPS. В клиенте — `iceTransportPolicy: "relay"`,
TLS на 443, DTLS-отпечатки сверять в E2E-канале. Если coturn остаётся дома,
через туннель пробрасывать `3478/udp` и `49160-49200/udp`; диапазон лучше
сузить до 10 портов, иначе DNAT тяжёлый.

## 2. Контроль целостности (хеши)

Два готовых скрипта в `deploy/security/`. Запускать с отдельной машины
(VPS, ноутбук), не с самого Tract. Baseline хранить там же, обновлять
только после деплоя.

### 2.1. Файлы, которые сервер отдаёт браузеру

```sh
cd deploy/security
./watch.sh https://tract.611.su ./hashwatch.state      # создать baseline
ALERT_WEBHOOK=https://... ./watch.sh https://tract.611.su ./hashwatch.state
```

Скрипт берёт `/`, все `/_next/static/*` из HTML и `/api/version`, считает
sha256 и сравнивает с прошлым прогоном. Код выхода: `0` — без изменений,
`2` — изменения (алерт), `1` — сервер недоступен.

### 2.2. Образ, бинарник и порты сервера

```sh
cd deploy/security
./check-server.sh ./server.state          # baseline (SSH на pve611)
./check-server.sh ./server.state          # сравнение, 2 = изменение
```

Пишет id образа `tract-api:prod`, sha256 бинарника внутри контейнера,
список контейнеров и открытые порты LXC 105. Новый порт или другой хеш =
взгляд человека.

### 2.3. Расписание и алерты

`/etc/systemd/system/tract-watch.service`:

```ini
[Unit]
Description=Tract integrity watch
[Service]
Type=oneshot
WorkingDirectory=/opt/tract-watch
Environment=ALERT_WEBHOOK=https://example.invalid/hook
ExecStart=/opt/tract-watch/watch.sh https://tract.611.su /opt/tract-watch/hashwatch.state
ExecStartPost=/opt/tract-watch/check-server.sh /opt/tract-watch/server.state
```

`tract-watch.timer`: `OnCalendar=*:0/10`, `Persistent=true`.
Код `2` от systemd даёт failed unit — этого достаточно для алерта.

Правило работы: любой деплой заканчивается обновлением baseline. Изменение
без деплоя = разбор.

Что это не даёт: взломанный сервер может отдавать поддельные хеши. Поэтому
сравнение идёт по времени и с внешней машины, а не «спросить сервер, всё ли
хорошо».

## 3. Остальные пункты

- **Proxmox**: 2FA для root и admin, вход только по ключам, панель 8006 не
  публиковать (сейчас `pve.611.su` открыт наружу с Basic Auth — лучше
  закрыть и ходить через VPN), отдельные API-токены с правами на чтение,
  `fail2ban`, журнал входов.
- **Сеть LXC 105**: список разрешённых исходящих (пуш-серверы, ACME, VPS),
  остальное в лог и дроп; `check-server.sh` ловит новые порты.
- **Домен**: мониторить DNS (например, `dnsmon`) и Certificate Transparency
  (`crt.sh` по домену) — новый сертификат без деплоя это сигнал.
- **Приложение**: метрики только суммарные — входы, ошибки 4xx/5xx, число
  SSE-потоков, горутины, память, паники. Без IP и ID пользователей.
  `client_golang` в `tract-api`, Prometheus/Alertmanager/Grafana на отдельной
  машине, скрейп через туннель.
- **Уязвимости**: `govulncheck ./...` в CI, `unattended-upgrades` на хостах.

## 4. Что уже применено (2026-12-15)

- На Proxmox: `/opt/tract-watch`, юниты `tract-watch.service` и
  `tract-watch.timer` (каждые 10 минут, `SSH_HOST=local`). Baseline снят,
  повторный прогон — «no change». Алерт = failed unit, лог в journald.
- LXC 105: journald в RAM (`Storage=volatile`, `RuntimeMaxUse=64M`),
  старые журналы удалены, активный файл — `/run/log/journal`.
  Core dumps выключены (`DefaultLimitCORE=0`).
- Бэкапы конфигов: `/etc/systemd/journald.conf.bak-tract`.

Не сделано и почему: swap у контейнера — это swap хоста (1.5 ГБ, 0 Б
занято); выключение (`memory.swap.max=0`) может привести к OOM, нужно
решение. Docker-логи лежат на диске (`/var/lib/docker/containers`, ~1 МБ);
ротация через `daemon.json` требует перезапуска Docker, то есть всех
контейнеров. Сайт после правок journald проверен: health 200, все
контейнеры Up.

## 5. Роли и блокировки (2026-12-15)

- Роль `moderator`: видит только мониторинг. Не может приглашать, править
  аккаунты и блокировать. Ставит её суперюзер @611 в консоли.
- Мониторинг показывает только суммы: кто в сети, сессии, неудачные входы,
  лимиты, короткие хеши IP. Имён, списка аккаунтов, числа чатов и конвертов
  нет ни у кого, включая суперюзера.
- Короткая строка статуса сверху: «Всё спокойно» / «Есть подозрительная
  активность» / «Нужно ваше внимание». Так модератор без подготовки видит
  тревогу.
- Блокировки: таблица `tract_bans` (ветка goose `00002_bans.sql`, она же в
  `src/db/schema.ts`). Три вида: `user` (id аккаунта), `device` (id
  устройства секретного чата), `ip` (короткий хеш из журнала `IP #…`).
  Ставит и снимает только суперюзер @611 (`ban-add`, `ban-remove`).
- Проверка: вход, любой запрос с сессией, снапшот и регистрация ключа
  устройства отвечают 403 «Доступ приостановлен администратором».
- IP `local` не блокируется: это значит, что прокси не передал адрес, и
  блокировка закрыла бы всех.
- Скрипт проверки: `bash server/contracts/phase9_roles_bans.sh` (свой
  временный Postgres, миграция goose, шесть проверок).

## 6. Меньше следов

- Caddy: `log { output discard }` в блоке сайта (вместо access-логов).
- journald: `Storage=volatile`, `RuntimeMaxUse=64M` — логи только в RAM.
- Без swap: `swapoff -a`, убрать из `/etc/fstab`, `vm.swappiness=0`.
- Без дампов: `LimitCORE=0` в unit, `ulimit -c 0`.
- Бэкапы и снапшоты LXC 105 исключить, если «удалённое» должно исчезать
  навсегда. Иначе шифровать: снапшот переживёт удаление.
