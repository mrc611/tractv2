// One-time compatibility cleanup: the schema no longer defines tract_users.phone
// (phone login was retired) and tract_users.passcode_hash (the lock code is
// device-local now). drizzle-kit push would see these as column drops and,
// with rows in the table, ask for a TTY confirmation that never arrives in
// the container. Drop them up front; add back later from a dump if needed.
import { Client } from "pg";

const client = new Client({
  connectionString: process.env.DATABASE_URL,
});
await client.connect();
try {
  await client.query(
    "alter table tract_users drop column if exists phone, drop column if exists passcode_hash",
  );
} finally {
  await client.end();
}
