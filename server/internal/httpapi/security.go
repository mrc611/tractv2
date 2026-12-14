package httpapi

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"sort"
	"strings"
	"time"

	"tract/server/internal/apierr"
	"tract/server/internal/snapshot"
	"tract/server/internal/store"
)

type labelCount struct {
	Label string `json:"label"`
	Count int    `json:"count"`
}

type kindCount struct {
	Kind  string `json:"kind"`
	Count int    `json:"count"`
}

type anomaly struct {
	Level  string `json:"level"`
	Title  string `json:"title"`
	Detail string `json:"detail"`
}

type overviewStats struct {
	TotalUsers          int `json:"totalUsers"`
	OnlineNow           int `json:"onlineNow"`
	Admins              int `json:"admins"`
	ActiveCalls         int `json:"activeCalls"`
	RingingCalls        int `json:"ringingCalls"`
	ConnectedCalls      int `json:"connectedCalls"`
	Calls24h            int `json:"calls24h"`
	FailedCalls24h      int `json:"failedCalls24h"`
	SecretChats         int `json:"secretChats"`
	Channels            int `json:"channels"`
	Groups              int `json:"groups"`
	Envelopes6112       int `json:"envelopes611_2"`
	Envelopes6111Legacy int `json:"envelopes611_1legacy"`
	SessionsLive        int `json:"sessionsLive"`
	Sessions24h         int `json:"sessions24h"`
	Lockouts            int `json:"lockouts"`
	FailedLogins24h     int `json:"failedLogins24h"`
	FailedLogins7d      int `json:"failedLogins7d"`
	Logins24h           int `json:"logins24h"`
	Events24h           int `json:"events24h"`
	Events7d            int `json:"events7d"`
	InviteFailures24h   int `json:"inviteFailures24h"`
	BadEnvelopes24h     int `json:"badEnvelopes24h"`
}

type activeCallOut struct {
	ID        string  `json:"id"`
	Caller    *string `json:"caller"`
	Callee    *string `json:"callee"`
	Video     bool    `json:"video"`
	Status    string  `json:"status"`
	Duration  int     `json:"duration"`
	CreatedAt string  `json:"createdAt"`
}

type recentSessionOut struct {
	User      *string `json:"user"`
	Agent     string  `json:"agent"`
	CreatedAt string  `json:"createdAt"`
	Expires   string  `json:"expires"`
}

type lockoutOut struct {
	Scope string `json:"scope"`
	Count int    `json:"count"`
	Since string `json:"since"`
}

type recentEventOut struct {
	Kind      string  `json:"kind"`
	User      *string `json:"user"`
	IPHash    *string `json:"ipHash"`
	Detail    *string `json:"detail"`
	CreatedAt string  `json:"createdAt"`
}

// actionSecurityOverview ports the admin security console from route.ts.
func (s *Server) actionSecurityOverview(ctx context.Context, w http.ResponseWriter, ip string, u store.User) error {
	if u.Role != "admin" {
		action := "security-overview"
		s.Store.LogSecurity(ctx, "admin_forbidden", &u.ID, ip, &action)
		return apierr.Api("Нужны права администратора", 403)
	}
	now := time.Now()
	since24 := now.Add(-24 * time.Hour)
	data, err := s.Store.SecurityOverviewData(ctx, u.Workspace, now)
	if err != nil {
		return err
	}

	wsIDs := map[string]bool{}
	byID := map[string]store.OverviewUser{}
	for _, usr := range data.Users {
		wsIDs[usr.ID] = true
		byID[usr.ID] = usr
	}
	personLabel := func(id *string) *string {
		if id == nil {
			return nil
		}
		usr, ok := byID[*id]
		if !ok {
			return nil
		}
		var label string
		if usr.Handle != nil && *usr.Handle != "" {
			label = "@" + *usr.Handle
		} else {
			label = usr.Name
		}
		return &label
	}
	inWorkspace := func(c store.OverviewCall) bool {
		return wsIDs[c.Caller] || wsIDs[c.Callee]
	}
	activeCalls := filterCalls(data.ActiveCalls, inWorkspace)
	calls24 := filterCalls(data.Calls24, inWorkspace)

	var wsSessions []store.OverviewSession
	for _, sess := range data.Sessions {
		if wsIDs[sess.UserID] {
			wsSessions = append(wsSessions, sess)
		}
	}
	var liveSessions []store.OverviewSession
	sessions24h := 0
	for _, sess := range wsSessions {
		if sess.Expires.After(now) {
			liveSessions = append(liveSessions, sess)
		}
		if !sess.CreatedAt.Before(since24) {
			sessions24h++
		}
	}
	var lockouts []store.LockoutRow
	for _, row := range data.Lockouts {
		if row.Count >= 5 && !row.Starts.Before(now.Add(-15*time.Minute)) {
			lockouts = append(lockouts, row)
		}
	}

	var failedLogins7 []store.OverviewEvent
	for _, e := range data.Events7 {
		if e.Kind == "login_failed" {
			failedLogins7 = append(failedLogins7, e)
		}
	}
	groupCount := func(values []*string) []labelCount {
		order := []string{}
		counts := map[string]int{}
		for _, v := range values {
			if v == nil || *v == "" {
				continue
			}
			if _, seen := counts[*v]; !seen {
				order = append(order, *v)
			}
			counts[*v]++
		}
		out := make([]labelCount, 0, len(order))
		for _, label := range order {
			out = append(out, labelCount{Label: label, Count: counts[label]})
		}
		sort.SliceStable(out, func(i, j int) bool { return out[i].Count > out[j].Count })
		return out
	}
	failureByIPValues := make([]*string, 0, len(failedLogins7))
	failureByTargetValues := make([]*string, 0, len(failedLogins7))
	for _, e := range failedLogins7 {
		failureByIPValues = append(failureByIPValues, e.IPHash)
		target := personLabel(e.UserID)
		if target == nil {
			target = e.Detail
		}
		failureByTargetValues = append(failureByTargetValues, target)
	}
	failureByIp := groupCount(failureByIPValues)
	failureByTarget := groupCount(failureByTargetValues)

	sortedLive := append([]store.OverviewSession(nil), liveSessions...)
	sort.SliceStable(sortedLive, func(i, j int) bool {
		return sortedLive[i].CreatedAt.After(sortedLive[j].CreatedAt)
	})
	recentSessions := []recentSessionOut{}
	for i, sess := range sortedLive {
		if i >= 10 {
			break
		}
		uid := sess.UserID
		recentSessions = append(recentSessions, recentSessionOut{
			User:      personLabel(&uid),
			Agent:     sess.Agent,
			CreatedAt: snapshot.ISO(sess.CreatedAt),
			Expires:   snapshot.ISO(sess.Expires),
		})
	}

	countKind := func(kind string) int {
		n := 0
		for _, e := range data.Events7 {
			if e.Kind == kind {
				n++
			}
		}
		return n
	}
	countKind24 := func(kind string) int {
		n := 0
		for _, e := range data.Events7 {
			if e.Kind == kind && !e.CreatedAt.Before(since24) {
				n++
			}
		}
		return n
	}
	distinctIPs := func(kind string) int {
		set := map[string]bool{}
		for _, e := range data.Events7 {
			if e.Kind == kind && !e.CreatedAt.Before(since24) && e.IPHash != nil && *e.IPHash != "" {
				set[*e.IPHash] = true
			}
		}
		return len(set)
	}

	failedCalls24 := 0
	for _, c := range calls24 {
		if c.Status == "missed" || c.Status == "cancelled" || c.Status == "declined" {
			failedCalls24++
		}
	}

	anomalies := []anomaly{}
	pushAnomaly := func(level, title, detail string) {
		anomalies = append(anomalies, anomaly{Level: level, Title: title, Detail: detail})
	}
	failedLogins := countKind24("login_failed")
	if failedLogins >= 20 {
		pushAnomaly("alert", "Перебор паролей", fmt.Sprintf("%d неудачных входов за 24 часа", failedLogins))
	} else if failedLogins >= 5 {
		pushAnomaly("warn", "Много неудачных входов", fmt.Sprintf("%d неудачных входов за 24 часа", failedLogins))
	}
	if loginIps := distinctIPs("login_failed"); loginIps >= 3 {
		pushAnomaly("warn", "Входы с нескольких адресов", fmt.Sprintf("%d разных источника неудачных входов за 24 часа", loginIps))
	}
	recoveryFailed := countKind24("recovery_failed")
	if recoveryFailed >= 3 {
		pushAnomaly("alert", "Атака на восстановление доступа", fmt.Sprintf("%d неудачных попыток по кодам восстановления за 24 часа", recoveryFailed))
	} else if recoveryFailed > 0 {
		pushAnomaly("warn", "Неудачное восстановление доступа", fmt.Sprintf("%d неудачных попыток по кодам восстановления за 24 часа", recoveryFailed))
	}
	if rateLimited := countKind24("rate_limited"); rateLimited >= 5 {
		pushAnomaly("warn", "Частые срабатывания лимитов", fmt.Sprintf("%d блокировок по лимиту попыток за 24 часа", rateLimited))
	}
	if forbidden := countKind24("admin_forbidden"); forbidden > 0 {
		pushAnomaly("warn", "Запрещённые действия", fmt.Sprintf("%d попыток действий вне прав за 24 часа", forbidden))
	}
	badInvites := countKind24("invite_failed")
	if badInvites >= 3 {
		pushAnomaly("warn", "Перебор ссылок-приглашений", fmt.Sprintf("%d неудачных попыток регистрации по приглашению за 24 часа", badInvites))
	}
	badEnvelopes := countKind24("secret_bad_envelope")
	if badEnvelopes > 0 {
		pushAnomaly("warn", "Битые конверты секретных чатов", fmt.Sprintf("%d пакетов с неверным форматом за 24 часа — возможна подмена на канале", badEnvelopes))
	}
	if len(calls24) >= 5 && float64(failedCalls24)/float64(maxInt(1, len(calls24))) > 0.5 {
		pushAnomaly("warn", "Сбои соединений звонков", fmt.Sprintf("%d из %d звонков за 24 часа не дошли до разговора. Сервер видит только косвенный признак: провайдеру доступен лишь зашифрованный трафик, прямой «прослушки» он не даёт, а вмешательство ломает соединение", failedCalls24, len(calls24)))
	}

	onlineNow := 0
	admins := 0
	for _, usr := range data.Users {
		if usr.Role == "admin" {
			admins++
		}
		prefs := map[string]any{}
		if len(usr.Preferences) > 0 {
			_ = json.Unmarshal(usr.Preferences, &prefs)
		}
		onlineOff := false
		if v, ok := prefs["onlineStatus"].(bool); ok && !v {
			onlineOff = true
		}
		if !onlineOff && usr.LastSeen.After(now.Add(-180*time.Second)) {
			onlineNow++
		}
	}
	ringing, connected := 0, 0
	activeOut := []activeCallOut{}
	for _, c := range activeCalls {
		if c.Status == "ringing" {
			ringing++
		} else if c.Status == "connected" {
			connected++
		}
		caller, callee := c.Caller, c.Callee
		activeOut = append(activeOut, activeCallOut{
			ID: c.ID, Caller: personLabel(&caller), Callee: personLabel(&callee),
			Video: c.Video, Status: c.Status, Duration: c.Duration,
			CreatedAt: snapshot.ISO(c.CreatedAt),
		})
	}
	kindCounts := func(use24 bool) []kindCount {
		order := []string{}
		seen := map[string]bool{}
		for _, e := range data.Events7 {
			if !seen[e.Kind] {
				seen[e.Kind] = true
				order = append(order, e.Kind)
			}
		}
		out := []kindCount{}
		for _, kind := range order {
			n := countKind(kind)
			if use24 {
				n = countKind24(kind)
			}
			if n > 0 {
				out = append(out, kindCount{Kind: kind, Count: n})
			}
		}
		sort.SliceStable(out, func(i, j int) bool { return out[i].Count > out[j].Count })
		return out
	}
	lockoutKeys := []lockoutOut{}
	for _, row := range lockouts {
		lockoutKeys = append(lockoutKeys, lockoutOut{
			Scope: strings.Split(row.Key, ":")[0],
			Count: row.Count,
			Since: snapshot.ISO(row.Starts),
		})
	}
	recentEvents := []recentEventOut{}
	for _, e := range data.RecentEvents {
		recentEvents = append(recentEvents, recentEventOut{
			Kind: e.Kind, User: personLabel(e.UserID), IPHash: e.IPHash,
			Detail: e.Detail, CreatedAt: snapshot.ISO(e.CreatedAt),
		})
	}
	events24h := 0
	for _, e := range data.Events7 {
		if !e.CreatedAt.Before(since24) {
			events24h++
		}
	}
	secretChats, channels, groups := 0, 0, 0
	for _, kind := range data.ChatKinds {
		switch kind {
		case "secret":
			secretChats++
		case "channel":
			channels++
		case "group":
			groups++
		}
	}

	s.writeTractJSON(w, http.StatusOK, map[string]any{
		"stats": overviewStats{
			TotalUsers:          len(data.Users),
			OnlineNow:           onlineNow,
			Admins:              admins,
			ActiveCalls:         len(activeCalls),
			RingingCalls:        ringing,
			ConnectedCalls:      connected,
			Calls24h:            len(calls24),
			FailedCalls24h:      failedCalls24,
			SecretChats:         secretChats,
			Channels:            channels,
			Groups:              groups,
			Envelopes6112:       data.Env2,
			Envelopes6111Legacy: data.Env1,
			SessionsLive:        len(liveSessions),
			Sessions24h:         sessions24h,
			Lockouts:            len(lockouts),
			FailedLogins24h:     failedLogins,
			FailedLogins7d:      len(failedLogins7),
			Logins24h:           countKind24("login_ok"),
			Events24h:           events24h,
			Events7d:            len(data.Events7),
			InviteFailures24h:   badInvites,
			BadEnvelopes24h:     badEnvelopes,
		},
		"activeCalls":     activeOut,
		"eventsByKind24h": kindCounts(true),
		"eventsByKind7d":  kindCounts(false),
		"failureByIp":     failureByIp,
		"failureByTarget": failureByTarget,
		"recentSessions":  recentSessions,
		"lockoutKeys":     lockoutKeys,
		"events7dTotal":   len(data.Events7),
		"recentEvents":    recentEvents,
		"anomalies":       anomalies,
		"generatedAt":     snapshot.ISO(now),
	})
	return nil
}

func filterCalls(calls []store.OverviewCall, keep func(store.OverviewCall) bool) []store.OverviewCall {
	out := []store.OverviewCall{}
	for _, c := range calls {
		if keep(c) {
			out = append(out, c)
		}
	}
	return out
}

func maxInt(a, b int) int {
	if a > b {
		return a
	}
	return b
}
