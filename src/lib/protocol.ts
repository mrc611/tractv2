// 611 secret-chat wire protocol. 611/1 is the legacy static-key form; 611/2
// (current) uses per-message ephemeral X25519 keys for forward secrecy.
// The server and the client accept both prefixes so in-flight/old envelopes
// still decrypt; new messages are always sealed as 611/2.
export const PROTOCOL_NAME = "611/2";
export const LEGACY_PROTOCOL_NAME = "611/1";
export const ENVELOPE_PREFIX = "611.2.";
export const LEGACY_ENVELOPE_PREFIX = "611.1.";
export const ENVELOPE_RE =
  /^(611\.1\.[A-Za-z0-9+/=]+\.[A-Za-z0-9+/=]+|611\.2\.[A-Za-z0-9+/=]+\.[A-Za-z0-9+/=]+\.[A-Za-z0-9+/=]+)$/;
export function isEnvelope(value: string): boolean {
  return ENVELOPE_RE.test(value);
}