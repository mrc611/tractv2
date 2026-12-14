// Package apierr mirrors server-errors.ts ApiError plus the small
// request-body helpers the TS route relies on (value(), string reads).
package apierr

import (
	"fmt"
	"strings"
)

// Error is the TS ApiError: a Russian user-facing message + HTTP status.
type Error struct {
	Message string
	Status  int
}

func (e *Error) Error() string { return e.Message }

// Api creates an ApiError with an explicit status.
func Api(message string, status int) *Error { return &Error{Message: message, Status: status} }

// Fail creates an ApiError (400 unless a status is given), like TS fail().
func Fail(message string, status ...int) *Error {
	s := 400
	if len(status) > 0 {
		s = status[0]
	}
	return &Error{Message: message, Status: s}
}

// Value mirrors TS value(v, max, min): v must be a string whose trimmed
// length is >= min and whose raw length is <= max. Returns the trimmed
// string; otherwise ApiError("Проверьте введённые данные").
// Lengths count runes (JS counts UTF-16 units; fine for our alphabets).
func Value(v any, max, min int) (string, error) {
	s, ok := v.(string)
	if !ok || len([]rune(strings.TrimSpace(s))) < min || len([]rune(s)) > max {
		return "", Api("Проверьте введённые данные", 400)
	}
	return strings.TrimSpace(s), nil
}

// FieldValue is Value applied to body[key] (missing key behaves like
// TS undefined and fails validation the same way).
func FieldValue(body map[string]any, key string, max, min int) (string, error) {
	return Value(body[key], max, min)
}

// StringField reads body[key] as a string.
func StringField(body map[string]any, key string) (string, bool) {
	s, ok := body[key].(string)
	return s, ok
}

// Stringify mirrors JS String(b.code || "") for the shapes clients send:
// strings pass through, numbers format like JS, everything else -> "".
func Stringify(v any) string {
	switch t := v.(type) {
	case nil:
		return ""
	case string:
		return t
	case float64:
		if t == float64(int64(t)) {
			return fmt.Sprintf("%d", int64(t))
		}
		return fmt.Sprintf("%v", t)
	case bool:
		if t {
			return "true"
		}
		return "false"
	default:
		return fmt.Sprint(t)
	}
}
