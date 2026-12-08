// 611/1 secret-chat wire protocol. Keep the server and the client on the same
// constants so an envelope accepted by one is understood by the other.
export const PROTOCOL_NAME = "611/1";
export const ENVELOPE_PREFIX = "611.1.";
export const ENVELOPE_RE =
  /^611\.1\.[A-Za-z0-9+/=]+\.[A-Za-z0-9+/=]+$/;
