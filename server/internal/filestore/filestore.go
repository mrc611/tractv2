// Package filestore keeps chat attachments on the data disk instead of
// inline base64 in Postgres. Uploads are chunked so a 4 GB file never has
// to fit in server or browser memory: each chunk is written at its offset
// into a temporary file, then Complete verifies the size and hash and moves
// the file into place. A JSON sidecar next to the file carries the metadata
// (owner, chat, filename, mime, size, sha256).
package filestore

import (
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"os"
	"path/filepath"
	"regexp"
	"sync"
	"time"
)

// MaxFileSize is the per-file upload ceiling (4 GiB).
const MaxFileSize int64 = 4 << 30

var (
	idPattern = regexp.MustCompile(`^[a-f0-9][a-f0-9-]{7,63}$`)

	ErrNotFound    = fs.ErrNotExist
	ErrBadID       = errors.New("bad file id")
	ErrBadOffset   = errors.New("invalid chunk offset")
	ErrIncomplete  = errors.New("upload is incomplete")
	ErrTooLarge    = errors.New("file is too large")
	ErrEmpty       = errors.New("file is empty")
	ErrNotUploaded = errors.New("upload not found")
)

// Meta is the sidecar metadata for one uploaded attachment.
type Meta struct {
	ID        string    `json:"id"`
	OwnerID   string    `json:"ownerId"`
	ChatID    string    `json:"chatId"`
	FileName  string    `json:"fileName"`
	Mime      string    `json:"mime"`
	Size      int64     `json:"size"`
	SHA256    string    `json:"sha256,omitempty"`
	CreatedAt time.Time `json:"createdAt"`
}

// Store is a directory of completed files plus temporary uploads.
type Store struct {
	dir string
	tmp string

	mu    sync.Mutex
	locks map[string]*sync.Mutex
}

func New(dir string) (*Store, error) {
	if dir == "" {
		return nil, fmt.Errorf("file storage directory is empty")
	}
	if err := os.MkdirAll(dir, 0o750); err != nil {
		return nil, fmt.Errorf("create file directory: %w", err)
	}
	tmp := filepath.Join(dir, "tmp")
	if err := os.MkdirAll(tmp, 0o750); err != nil {
		return nil, fmt.Errorf("create upload directory: %w", err)
	}
	return &Store{dir: dir, tmp: tmp, locks: map[string]*sync.Mutex{}}, nil
}

func (s *Store) lock(id string) func() {
	s.mu.Lock()
	l := s.locks[id]
	if l == nil {
		l = &sync.Mutex{}
		s.locks[id] = l
	}
	s.mu.Unlock()
	l.Lock()
	return l.Unlock
}

func (s *Store) valid(id string) bool { return s != nil && idPattern.MatchString(id) }

func (s *Store) finalPath(id string) string { return filepath.Join(s.dir, id) }
func (s *Store) metaPath(id string) string  { return filepath.Join(s.dir, id+".json") }
func (s *Store) partPath(id string) string  { return filepath.Join(s.tmp, id+".part") }
func (s *Store) pendPath(id string) string  { return filepath.Join(s.tmp, id+".json") }

func readMeta(path string) (Meta, error) {
	var m Meta
	raw, err := os.ReadFile(path)
	if err != nil {
		if errors.Is(err, fs.ErrNotExist) {
			return Meta{}, ErrNotFound
		}
		return Meta{}, err
	}
	if err := json.Unmarshal(raw, &m); err != nil {
		return Meta{}, err
	}
	return m, nil
}

func writeJSONAtomic(path string, v any) error {
	raw, err := json.Marshal(v)
	if err != nil {
		return err
	}
	tmp := path + ".tmp"
	if err := os.WriteFile(tmp, raw, 0o640); err != nil {
		return err
	}
	return os.Rename(tmp, path)
}

// Init starts (or restarts) an upload for id. The previous pending temp file
// is discarded; an already completed file is left untouched until the new
// upload replaces it on Complete.
func (s *Store) Init(meta Meta) error {
	if !s.valid(meta.ID) {
		return ErrBadID
	}
	if meta.Size <= 0 {
		return ErrEmpty
	}
	if meta.Size > MaxFileSize {
		return ErrTooLarge
	}
	unlock := s.lock(meta.ID)
	defer unlock()
	_ = os.Remove(s.partPath(meta.ID))
	f, err := os.OpenFile(s.partPath(meta.ID), os.O_CREATE|os.O_EXCL|os.O_WRONLY, 0o600)
	if err != nil {
		return err
	}
	if err := f.Close(); err != nil {
		return err
	}
	if meta.CreatedAt.IsZero() {
		meta.CreatedAt = time.Now().UTC()
	}
	return writeJSONAtomic(s.pendPath(meta.ID), meta)
}

// Pending returns the in-progress upload metadata.
func (s *Store) Pending(id string) (Meta, error) {
	if !s.valid(id) {
		return Meta{}, ErrBadID
	}
	return readMeta(s.pendPath(id))
}

// WriteChunk writes data at offset in the temp file. Re-sending a chunk at
// the same offset is idempotent: the file is truncated to offset first, so a
// connection drop mid-chunk can be retried safely.
func (s *Store) WriteChunk(id string, offset int64, data []byte) (int64, error) {
	if !s.valid(id) {
		return 0, ErrBadID
	}
	if offset < 0 || int64(len(data)) == 0 {
		return 0, ErrBadOffset
	}
	unlock := s.lock(id)
	defer unlock()
	meta, err := readMeta(s.pendPath(id))
	if err != nil {
		if errors.Is(err, ErrNotFound) {
			return 0, ErrNotUploaded
		}
		return 0, err
	}
	if offset > meta.Size || offset+int64(len(data)) > meta.Size {
		return 0, ErrBadOffset
	}
	f, err := os.OpenFile(s.partPath(id), os.O_RDWR, 0o600)
	if err != nil {
		if errors.Is(err, fs.ErrNotExist) {
			return 0, ErrNotUploaded
		}
		return 0, err
	}
	defer f.Close()
	if err := f.Truncate(offset); err != nil {
		return 0, err
	}
	if _, err := f.Seek(offset, io.SeekStart); err != nil {
		return 0, err
	}
	n, err := f.Write(data)
	if err != nil {
		return 0, err
	}
	return offset + int64(n), nil
}

// Complete verifies the uploaded size, hashes the file and moves it into
// its final location alongside the metadata sidecar.
func (s *Store) Complete(id string) (Meta, error) {
	if !s.valid(id) {
		return Meta{}, ErrBadID
	}
	unlock := s.lock(id)
	defer unlock()
	meta, err := readMeta(s.pendPath(id))
	if err != nil {
		if errors.Is(err, ErrNotFound) {
			return Meta{}, ErrNotUploaded
		}
		return Meta{}, err
	}
	part := s.partPath(id)
	f, err := os.Open(part)
	if err != nil {
		if errors.Is(err, fs.ErrNotExist) {
			return Meta{}, ErrNotUploaded
		}
		return Meta{}, err
	}
	info, err := f.Stat()
	if err != nil {
		f.Close()
		return Meta{}, err
	}
	if info.Size() != meta.Size {
		f.Close()
		return Meta{}, ErrIncomplete
	}
	h := sha256.New()
	if _, err := io.Copy(h, f); err != nil {
		f.Close()
		return Meta{}, err
	}
	if err := f.Close(); err != nil {
		return Meta{}, err
	}
	meta.SHA256 = hex.EncodeToString(h.Sum(nil))
	if meta.CreatedAt.IsZero() {
		meta.CreatedAt = time.Now().UTC()
	}
	if err := os.Chmod(part, 0o640); err != nil {
		return Meta{}, err
	}
	// Write the new metadata before the rename so a reader opening the new
	// file always finds matching metadata; the rename is atomic.
	if err := writeJSONAtomic(s.metaPath(id), meta); err != nil {
		return Meta{}, err
	}
	if err := os.Rename(part, s.finalPath(id)); err != nil {
		return Meta{}, err
	}
	_ = os.Remove(s.pendPath(id))
	return meta, nil
}

// Cancel drops an in-progress upload.
func (s *Store) Cancel(id string) error {
	if !s.valid(id) {
		return ErrBadID
	}
	unlock := s.lock(id)
	defer unlock()
	_ = os.Remove(s.partPath(id))
	_ = os.Remove(s.pendPath(id))
	return nil
}

// Meta returns the completed file metadata.
func (s *Store) Meta(id string) (Meta, error) {
	if !s.valid(id) {
		return Meta{}, ErrBadID
	}
	return readMeta(s.metaPath(id))
}

// Open opens a completed file for streaming.
func (s *Store) Open(id string) (*os.File, Meta, error) {
	if !s.valid(id) {
		return nil, Meta{}, ErrBadID
	}
	meta, err := readMeta(s.metaPath(id))
	if err != nil {
		return nil, Meta{}, err
	}
	f, err := os.Open(s.finalPath(id))
	if err != nil {
		if errors.Is(err, fs.ErrNotExist) {
			return nil, Meta{}, ErrNotFound
		}
		return nil, Meta{}, err
	}
	return f, meta, nil
}

// Delete removes a completed file and its metadata.
func (s *Store) Delete(id string) error {
	if !s.valid(id) {
		return nil
	}
	unlock := s.lock(id)
	defer unlock()
	_ = os.Remove(s.finalPath(id))
	if err := os.Remove(s.metaPath(id)); err != nil && !errors.Is(err, fs.ErrNotExist) {
		return err
	}
	return nil
}
