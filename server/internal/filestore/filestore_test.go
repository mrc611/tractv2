package filestore

import (
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"io"
	"os"
	"path/filepath"
	"testing"
	"time"
)

func TestChunkedUploadAndComplete(t *testing.T) {
	dir := t.TempDir()
	store, err := New(dir)
	if err != nil {
		t.Fatal(err)
	}
	id := "11111111-1111-4111-8111-111111111111"
	meta := Meta{
		ID: id, OwnerID: "user-1", ChatID: "chat-1",
		FileName: "video.mp4", Mime: "video/mp4", Size: 11,
		CreatedAt: time.Now().UTC(),
	}
	if err := store.Init(meta); err != nil {
		t.Fatal(err)
	}
	// First chunk succeeds, then a retry of the same offset overwrites it.
	if n, err := store.WriteChunk(id, 0, []byte("hello")); err != nil || n != 5 {
		t.Fatalf("chunk1 = %d, %v", n, err)
	}
	if n, err := store.WriteChunk(id, 0, []byte("HELLO")); err != nil || n != 5 {
		t.Fatalf("retry = %d, %v", n, err)
	}
	if _, err := store.WriteChunk(id, 6, []byte("world")); !errors.Is(err, nil) {
		// offset 6 is inside the file; WriteChunk truncates to the offset,
		// so the gap byte at 5 is simply zero-filled by the OS.
		t.Fatalf("chunk2: %v", err)
	}
	// A chunk past the declared size is rejected.
	if _, err := store.WriteChunk(id, 10, []byte("toolong")); !errors.Is(err, ErrBadOffset) {
		t.Fatalf("too-large chunk err = %v", err)
	}
	// Fill the missing byte and complete.
	if _, err := store.WriteChunk(id, 5, []byte(" ")); err != nil {
		t.Fatal(err)
	}
	if _, err := store.WriteChunk(id, 6, []byte("world")); err != nil {
		t.Fatal(err)
	}
	done, err := store.Complete(id)
	if err != nil {
		t.Fatal(err)
	}
	want := sha256.Sum256([]byte("HELLO world"))
	if done.SHA256 != hex.EncodeToString(want[:]) {
		t.Fatalf("sha = %s", done.SHA256)
	}
	f, got, err := store.Open(id)
	if err != nil {
		t.Fatal(err)
	}
	defer f.Close()
	if got.FileName != "video.mp4" || got.Mime != "video/mp4" {
		t.Fatalf("meta = %+v", got)
	}
	raw, _ := io.ReadAll(f)
	if string(raw) != "HELLO world" {
		t.Fatalf("body = %q", raw)
	}
	// No temp files remain.
	if _, err := os.Stat(filepath.Join(dir, "tmp", id+".part")); !errors.Is(err, os.ErrNotExist) {
		t.Fatalf("temp part still exists: %v", err)
	}
}

func TestRejectsOversizeAndInvalidID(t *testing.T) {
	store, err := New(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	if err := store.Init(Meta{ID: "bad/id", Size: 1}); !errors.Is(err, ErrBadID) {
		t.Fatalf("bad id err = %v", err)
	}
	if err := store.Init(Meta{ID: "11111111-1111-4111-8111-111111111111", Size: MaxFileSize + 1}); !errors.Is(err, ErrTooLarge) {
		t.Fatalf("oversize err = %v", err)
	}
}
