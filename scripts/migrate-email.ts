import "dotenv/config";
import { db } from "../src/db";
import { sql } from "drizzle-orm";

async function main() {
  await db.execute(sql`
    alter table tract_users
      add column if not exists email text
  `);
  await db.execute(sql`
    create unique index if not exists tract_users_email_unique
      on tract_users(email)
      where email is not null
  `);
  console.log("Email column ready.");
}

main()
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(() => db.$client.end());
