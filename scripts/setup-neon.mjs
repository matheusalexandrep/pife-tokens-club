import fs from "node:fs";
import path from "node:path";
import postgres from "postgres";

function loadDatabaseUrl() {
  if (process.env.DATABASE_URL) return process.env.DATABASE_URL;
  if (process.env.NEON_DATABASE_URL) return process.env.NEON_DATABASE_URL;

  for (const filename of [".env.local", ".env"]) {
    const filePath = path.resolve(process.cwd(), filename);
    if (!fs.existsSync(filePath)) continue;
    const content = fs.readFileSync(filePath, "utf8");
    for (const line of content.split(/\r?\n/)) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith("#")) continue;
      const eq = trimmed.indexOf("=");
      if (eq === -1) continue;
      const key = trimmed.slice(0, eq).trim();
      if (key === "DATABASE_URL" || key === "NEON_DATABASE_URL") {
        let value = trimmed.slice(eq + 1).trim();
        if (
          (value.startsWith('"') && value.endsWith('"')) ||
          (value.startsWith("'") && value.endsWith("'"))
        ) {
          value = value.slice(1, -1);
        }
        if (value) return value;
      }
    }
  }
  return "";
}

const databaseUrl = loadDatabaseUrl();
if (!databaseUrl) {
  console.error(
    "Erro: defina DATABASE_URL da Neon no arquivo .env.local (ou na variável de ambiente) antes de rodar npm run db:setup.",
  );
  process.exit(1);
}

const pifeSchemaPath = path.resolve(process.cwd(), "sql", "neon_schema.sql");
const pokerSchemaPath = path.resolve(process.cwd(), "sql", "poker_schema.sql");
const sql = postgres(databaseUrl, { max: 1, ssl: "require" });

try {
  await sql.file(pifeSchemaPath);
  await sql.file(pokerSchemaPath);
  console.log("Schemas do Pife Club e Poker Hold'em aplicados com sucesso no banco Neon!");
} finally {
  await sql.end();
}
