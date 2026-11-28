import { neon } from "@neondatabase/serverless";

export function getNeonSql() {
  const url = process.env["DATABASE_URL"] || process.env["NEON_DATABASE_URL"];
  if (!url) {
    throw new Error(
      "Banco Neon não configurado. Defina DATABASE_URL no arquivo .env.local (ou nas variáveis de ambiente do servidor).",
    );
  }
  return neon(url);
}
