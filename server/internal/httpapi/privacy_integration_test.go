package httpapi

import (
	"context"
	"encoding/json"
	"net/http/httptest"
	"os"
	"testing"
	"time"

	"github.com/jackc/pgx/v5"
	"tract/server/internal/migrate"
	"tract/server/internal/store"
)

// Only use a fresh, disposable test database.
func TestPrivatePolicyAndNotices(t *testing.T) {
	dsn := os.Getenv("TRACT_EMPTY_TEST_DATABASE")
	if dsn == "" {
		t.Skip("needs isolated empty PostgreSQL")
	}
	ctx := context.Background()
	db, err := pgx.Connect(ctx, dsn)
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close(ctx)
	var tables int
	if err = db.QueryRow(ctx, "select count(*) from pg_tables where schemaname='public'").Scan(&tables); err != nil || tables != 0 {
		t.Fatal("requires empty db")
	}
	if err = migrate.Up(ctx, dsn, t.Logf); err != nil {
		t.Fatal(err)
	}
	st, err := store.New(ctx, dsn)
	if err != nil {
		t.Fatal(err)
	}
	defer st.Close()
	srv := Server{Store: st}
	_, err = db.Exec(ctx, `insert into tract_users(id,workspace,name) values('a','test','a'),('b','test','b'),('x','test','x');
 insert into tract_chats(id,name,kind,avatar,owner) select k,k,k,'','a' from unnest(array['direct','group','saved','secret','channel']) k;
 insert into tract_members(chat_id,user_id) select id,'a' from tract_chats;
 insert into tract_members(chat_id,user_id) values ('direct','b');`)
	if err != nil {
		t.Fatal(err)
	}
	for _, kind := range []string{"direct", "group", "secret", "saved", "channel"} {
		_, err = db.Exec(ctx, "insert into tract_messages(id,chat_id,sender_id,text) values($1,$1,'a','test')", kind)
		if (err == nil) != (kind == "channel") {
			t.Fatalf("%s: %v", kind, err)
		}
	}
	a := store.User{ID: "a", Workspace: "test", Role: "admin"}
	b := store.User{ID: "b", Workspace: "test", Role: "user"}
	for _, id := range []string{"a", "b", "x"} {
		if _, err := st.RegisterDevice(ctx, id, id, "key"+id, "", nil); err != nil {
			t.Fatal(err)
		}
	}
	payload := map[string]any{"chatId": "direct", "device": "a", "target": "b", "to": "b", "id": newUUID(), "cipher": "plaintext"}
	send := func() error { return srv.privateTransport(ctx, httptest.NewRecorder(), payload, "private-send", a) }
	if send() == nil {
		t.Fatal("plaintext accepted")
	}
	payload["cipher"] = "611.2.AAA.BBB.CCC"
	if err := send(); err != nil {
		t.Fatal(err)
	}
	payload["target"] = "x"
	payload["to"] = "x"
	if send() == nil {
		t.Fatal("nonmember accepted")
	}
	body := map[string]any{"title": "Test", "items": []any{map[string]any{"title": "One", "text": "Hello", "icon": "bell"}}}
	save := func(u store.User) error {
		w := httptest.NewRecorder()
		err := srv.notices(ctx, w, body, "notice-save", u)
		if err == nil {
			var n store.Notice
			if err := json.Unmarshal(w.Body.Bytes(), &n); err != nil {
				t.Fatal(err)
			}
			body["id"] = n.ID
		}
		return err
	}
	if save(b) == nil {
		t.Fatal("user saved announcement")
	}
	for i, v := range []any{nil, time.Now().Add(time.Hour).Format(time.RFC3339), time.Now().Add(-time.Minute).Format(time.RFC3339)} {
		body["publishAt"] = v
		if err := save(a); err != nil {
			t.Fatal(err)
		}
		rows, err := st.Notices(ctx, "test", false)
		if err != nil || (len(rows) == 1) != (i == 2) {
			t.Fatalf("unexpected visibility %d: %v %v", i, rows, err)
		}
	}
	if rows, err := st.Notices(ctx, "other", true); err != nil || len(rows) > 0 {
		t.Fatal("workspace leak")
	}
}
