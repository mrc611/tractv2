import "dotenv/config";

const connectionString = process.env.DATABASE_URL;
if (!connectionString)
  throw new Error(
    "DATABASE_URL must be set before running Drizzle migrations.",
  );

const config = {
  dialect: "postgresql" as const,
  schema: "./src/db/schema.ts",
  dbCredentials: { url: connectionString },
  verbose: true,
};

export default config;
