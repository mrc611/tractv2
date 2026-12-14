package auth

import (
	"crypto/rand"
	"crypto/subtle"
	"encoding/hex"
	"strings"

	"golang.org/x/crypto/scrypt"

	"tract/server/internal/apierr"
)

// scrypt parameters match Node's defaults used by scryptSync in
// src/lib/password.ts: N=16384, r=8, p=1, 64-byte key. The stored salt
// is the 32-char hex *string* — Node feeds its UTF-8 bytes to scrypt,
// so Go must use []byte(saltHex), not the decoded 16 bytes. That keeps
// every existing password verifiable (and hashes Go writes here are
// verifiable by the TS server during the transition).
const (
	scryptN      = 16384
	scryptR      = 8
	scryptP      = 1
	scryptKeyLen = 64
)

// HashPassword mirrors TS hashPassword: returns "saltHex:hashHex".
func HashPassword(password string) (string, error) {
	if n := len([]rune(password)); n < 8 || n > 128 {
		return "", apierr.Api("Пароль должен содержать от 8 до 128 символов", 400)
	}
	saltBytes := make([]byte, 16)
	if _, err := rand.Read(saltBytes); err != nil {
		return "", err
	}
	salt := hex.EncodeToString(saltBytes)
	derived, err := scrypt.Key([]byte(password), []byte(salt), scryptN, scryptR, scryptP, scryptKeyLen)
	if err != nil {
		return "", err
	}
	return salt + ":" + hex.EncodeToString(derived), nil
}

// CheckPassword mirrors TS checkPassword. password must come from the
// wire as any: non-strings and overlong values never match.
func CheckPassword(password any, stored *string) bool {
	if stored == nil || *stored == "" {
		return false
	}
	s, ok := password.(string)
	if !ok || len([]rune(s)) > 128 {
		return false
	}
	salt, expectedHex, found := strings.Cut(*stored, ":")
	if !found || salt == "" || len(expectedHex) != 128 {
		return false
	}
	expected, err := hex.DecodeString(expectedHex)
	if err != nil || len(expected) != scryptKeyLen {
		return false
	}
	derived, err := scrypt.Key([]byte(s), []byte(salt), scryptN, scryptR, scryptP, scryptKeyLen)
	if err != nil {
		return false
	}
	return subtle.ConstantTimeCompare(derived, expected) == 1
}

// DummyPasswordHash is the syntactically valid unmatchable hash TS uses
// for unknown logins so response timing does not leak account existence.
var DummyPasswordHash = strings.Repeat("0", 32) + ":" + strings.Repeat("0", 128)
