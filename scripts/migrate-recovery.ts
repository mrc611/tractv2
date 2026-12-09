import "dotenv/config";
import { db } from "../src/db";
import { sql } from "drizzle-orm";

async function main() {
  await db.execute(sql`
    create table if not exists tract_recovery_codes (
      id text primary key,
      user_id text not null references tract_users(id) on delete cascade,
      code_hash text not null,
      used_at timestamptz,
      created_at timestamptz not null default now()
    )
  `);
  await db.execute(sql`
    create index if not exists tract_recovery_codes_user on tract_recovery_codes(user_id)
  `);
  console.log("Recovery codes table ready.");
}

main()
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(() => db.$client.end());
