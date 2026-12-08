// One-time compatibility cleanup: older builds stored encrypted secret-chat
// envelopes in PostgreSQL. 611/1 keeps them in RAM only, so remove the legacy
// table before drizzle-kit push sees a schema deletion and asks for a TTY.
import { Client } from "pg";

const client = new Client({
  connectionString: process.env.DATABASE_URL,
});
await client.connect();
try {
  await client.query("drop table if exists tract_secret_relay");
} finally {
  await client.end();
}
