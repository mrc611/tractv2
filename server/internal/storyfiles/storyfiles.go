// Package storyfiles keeps story photos on the server disk instead of the
// database: the table holds metadata only, one file per story id. The
// server volume is mounted from the 400 GB data disk (/data), so photos do
// not grow the 30 GB root disk.
package storyfiles

import (
	"errors"
	"fmt"
	"io/fs"
	"os"
	"path/filepath"
	"regexp"
)

// idPattern accepts the UUIDs newUUID produces and nothing that could walk
// out of the directory.
var idPattern = regexp.MustCompile(`^[a-f0-9][a-f0-9-]{7,63}$`)

// Store is a directory of story files named after story ids.
type Store struct {
	Dir string
}

// New creates the directory when it is missing.
func New(dir string) (*Store, error) {
	if dir == "" {
		return nil, fmt.Errorf("story directory is empty")
	}
	if err := os.MkdirAll(dir, 0o750); err != nil {
		return nil, fmt.Errorf("create story directory: %w", err)
	}
	return &Store{Dir: dir}, nil
}

// Path returns the file path for an id; ok is false for a malformed id.
func (s *Store) Path(id string) (string, bool) {
	if s == nil || !idPattern.MatchString(id) {
		return "", false
	}
	return filepath.Join(s.Dir, id), true
}

// Save writes the bytes atomically: a temporary file, then a rename, so a
// reader never sees half a photo.
func (s *Store) Save(id string, data []byte) error {
	path, ok := s.Path(id)
	if !ok {
		return fmt.Errorf("bad story id")
	}
	tmp, err := os.CreateTemp(s.Dir, ".upload-*")
	if err != nil {
		return err
	}
	name := tmp.Name()
	if _, err := tmp.Write(data); err != nil {
		tmp.Close()
		os.Remove(name)
		return err
	}
	if err := tmp.Close(); err != nil {
		os.Remove(name)
		return err
	}
	if err := os.Chmod(name, 0o640); err != nil {
		os.Remove(name)
		return err
	}
	return os.Rename(name, path)
}

// Open opens a saved file for reading.
func (s *Store) Open(id string) (*os.File, error) {
	path, ok := s.Path(id)
	if !ok {
		return nil, fs.ErrNotExist
	}
	return os.Open(path)
}

// Delete removes a file; a missing file is not an error.
func (s *Store) Delete(id string) error {
	path, ok := s.Path(id)
	if !ok {
		return nil
	}
	if err := os.Remove(path); err != nil && !errors.Is(err, fs.ErrNotExist) {
		return err
	}
	return nil
}
