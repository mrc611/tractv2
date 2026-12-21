// Package channels ports src/lib/channels.ts: it creates the official Tract
// channel with its subscribers (idempotent, called on container start) and
// publishes the changelog posts on demand. The published seeds are recorded
// in tract_seed_posts so a restart never re-posts anything.
package channels

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"fmt"
	"time"

	"tract/server/internal/store"
)

// Fixed ids so registration paths can subscribe new users without a lookup.
const (
	TractChannelID          = "61100000-0000-4000-8000-000000000611"
	TractChannelName        = "Tract"
	TractChannelDescription = "Официальный канал Tract: новости, журнал изменений и важные уведомления."
)

// Post is one seed publication.
type Post struct {
	Seed string
	ID   string
	Text string
}

// postID mirrors postId(): a UUID-shaped hash of the seed.
func postID(seed string) string {
	sum := sha256.Sum256([]byte(seed))
	h := hex.EncodeToString(sum[:])
	return fmt.Sprintf("%s-%s-4%s-8%s-%s",
		h[0:8], h[8:12], h[13:16], h[17:20], h[20:32])
}

type entry struct {
	id, title, date string
	items           []item
}

type item struct{ icon, title, text string }

// changelog mirrors CHANGELOG in src/lib/changelog.ts (newest first). Keep
// the two lists identical: the channel post ids are hashes of these seeds,
// and the texts are what users read.
var changelog = []entry{
	{
		id: "2026-12-online-status-privacy", title: "Конфиденциальность статуса «онлайн»", date: "Декабрь 2026",
		items: []item{
			{"sparkles", "Скрыть статус «онлайн»", "В настройках конфиденциальности можно выключить показ статуса «онлайн» и выбрать, кто может видеть ваши фото: никто, только контакты, или все."},
		},
	},
	{
		id: "2026-12-id-login-rich-posts", title: "Вход по @ID и богатые посты", date: "Декабрь 2026",
		items: []item{
			{"bell", "Авторизация по ID и паролю", "При входе Tract покажет ваш @ID. Номер телефона больше не нужен, а пароль остался прежним."},
			{"sparkles", "Rich text в каналах", "Создатель канала может оформлять публикации: заголовки, жирный и курсив, списки, цитаты, код, скрытый текст и ссылки."},
		},
	},
	{
		id: "2026-12-signal-reactions", title: "Новый облик Tract", date: "Декабрь 2026",
		items: []item{
			{"sparkles", "Больше контраста", "Цвета чатов, подписи и состояния обновлены: читать сообщения стало проще."},
			{"menu", "Живые реакции", "Нажмите значок реакции рядом с сообщением или зажмите сообщение. Стрелка открывает весь набор Telemoji."},
		},
	},
	{
		id: "2026-12-ios-native-2", title: "Фото с iPhone и отклик на касания", date: "Декабрь 2026",
		items: []item{
			{"sparkles", "Любые фото с камеры", "Снимки HEIC и большие фото больше не отклоняются: Tract сам уменьшает их до отличного качества и отправляет как фото."},
			{"vibrate", "Отклик при зажатии", "Зажмите чат, кнопку или аватар — почувствуете лёгкий отклик, как в приложениях iOS."},
		},
	},
	{
		id: "2026-12-ios-native-1", title: "Tract стал ближе к iPhone", date: "Декабрь 2026",
		items: []item{
			{"vibrate", "Тактильный отклик", "Долгое нажатие на сообщение и звонки теперь отзываются лёгкой вибрацией — и на iPhone тоже."},
			{"badge", "Счётчик на иконке", "Число непрочитанных видно прямо на значке Tract на экране «Домой». Нужны включённые уведомления."},
			{"keyboard", "Клавиатура как в iOS", "Поле ввода прилегает к клавиатуре, экран больше не прыгает и не приближается при наборе."},
			{"sparkles", "Новая заставка и иконки", "Анимированный запуск и скруглённые в стиле iOS иконки по всему приложению."},
			{"menu", "Новое меню сообщения", "Зажмите сообщение: реакции, само сообщение и действия теперь собраны рядом, как в iOS."},
		},
	},
}

// Posts mirrors tractChannelPosts(): chronological changelog entries first,
// then the welcome post, each with a fixed id.
func Posts() []Post {
	posts := make([]Post, 0, len(changelog)+1)
	for i := len(changelog) - 1; i >= 0; i-- {
		e := changelog[i]
		text := e.title + " (" + e.date + ")\n\n"
		for j, it := range e.items {
			if j > 0 {
				text += "\n"
			}
			text += "• " + it.title + " — " + it.text
		}
		seed := "tract-changelog-" + e.id
		posts = append(posts, Post{Seed: seed, ID: postID(seed), Text: text})
	}
	seed := "tract-channel-welcome"
	posts = append(posts, Post{
		Seed: seed,
		ID:   postID(seed),
		Text: "Добро пожаловать в официальный канал Tract.\n\n" +
			"Здесь публикуются журнал изменений, анонсы новых функций и важные уведомления. " +
			"Подписка оформлена автоматически — от канала можно отписаться в любой момент.",
	})
	return posts
}

// Ensure creates the channel, sets its owner and subscribes everyone who
// did not opt out. Returns the channel id, or "" when there is no admin yet.
func Ensure(ctx context.Context, st *store.Store, workspace string, logger func(string)) (string, error) {
	if workspace == "" {
		workspace = "tract-main"
	}
	owner := ""
	byHandle, found, err := st.UserByHandleInWorkspace(ctx, "611", workspace)
	if err != nil {
		return "", err
	}
	if found && byHandle.Role == "admin" {
		owner = byHandle.ID
	} else if found {
		logger(fmt.Sprintf("Account @611 (%s) is not an administrator; not promoting it.", byHandle.ID))
	}
	if owner == "" {
		admin, found, err := st.FirstAdmin(ctx)
		if err != nil {
			return "", err
		}
		if found {
			owner = admin.ID
			logger(fmt.Sprintf("No @611 account found; the Tract channel will be owned by admin %s.", owner))
		}
	}
	if owner == "" {
		logger("No administrator account yet; skipping the Tract channel.")
		return "", nil
	}
	if err := st.UpsertTractChannel(ctx, TractChannelID, TractChannelName, TractChannelDescription, owner); err != nil {
		return "", err
	}
	subscribers, err := st.ChannelSubscriberIDs(ctx, TractChannelID)
	if err != nil {
		return "", err
	}
	if err := st.UpsertMembers(ctx, TractChannelID, subscribers); err != nil {
		return "", err
	}
	return TractChannelID, nil
}

// Publish inserts the changelog posts that are not in the seed ledger yet.
func Publish(ctx context.Context, st *store.Store) (published, total int, err error) {
	posts := Posts()
	seeded, err := st.SeedPostSeeds(ctx)
	if err != nil {
		return 0, len(posts), err
	}
	var pending []store.SeedPost
	for _, p := range posts {
		if seeded[p.Seed] {
			continue
		}
		pending = append(pending, store.SeedPost{Seed: p.Seed, ID: p.ID, Text: p.Text})
	}
	if len(pending) == 0 {
		return 0, len(posts), nil
	}
	owner, found, err := st.ChatOwner(ctx, TractChannelID)
	if err != nil {
		return 0, len(posts), err
	}
	if !found {
		return 0, len(posts), fmt.Errorf("Tract channel does not exist yet")
	}
	if err := st.PublishSeedPosts(ctx, TractChannelID, owner, pending, time.Now()); err != nil {
		return 0, len(posts), err
	}
	return len(pending), len(posts), nil
}
