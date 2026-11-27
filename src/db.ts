import fs from "fs";
import { Pool, PoolConfig } from "pg";
import { config } from "./config";

// Quitamos sslmode de la URL: el SSL lo configuramos nosotros de forma explícita,
// porque si va dentro de la URL el driver ignora las opciones de abajo.
function urlSinSslmode(url: string): string {
  try {
    const u = new URL(url);
    u.searchParams.delete("sslmode");
    return u.toString();
  } catch {
    return url;
  }
}

function opcionesSsl(): PoolConfig["ssl"] {
  if (!config.dbSsl) return false;
  const ca = config.caCert ?? (config.caFile ? fs.readFileSync(config.caFile, "utf-8") : undefined);
  if (ca) return { ca, rejectUnauthorized: true };
  console.warn(
    "Aviso: la conexión a la base va cifrada, pero sin verificar el certificado. " +
      "Para verificarlo, define DATABASE_CA_FILE o DATABASE_CA_CERT con el CA de Aiven."
  );
  return { rejectUnauthorized: false };
}

export const pool = new Pool({
  connectionString: urlSinSslmode(config.databaseUrl),
  ssl: opcionesSsl(),
  max: 5,
  idleTimeoutMillis: 30_000,
  connectionTimeoutMillis: 10_000,
});

// Si Aiven corta una conexión inactiva, evitamos que tumbe el servidor.
pool.on("error", (err) => console.error("Error en una conexión inactiva de la base:", err.message));

export async function verificarBase(): Promise<void> {
  try {
    await pool.query("SELECT 1");
    const col = await pool.query(
      "SELECT 1 FROM information_schema.columns WHERE table_name = 'usuarios_sistema' AND column_name = 'usuario'"
    );
    console.log("Base de datos: conexión correcta.");
    if (col.rowCount === 0) {
      console.error("Falta la columna usuarios_sistema.usuario. Ejecuta primero: npm run usuarios");
    }
  } catch (e) {
    console.error("Base de datos: no se pudo conectar.", (e as Error).message);
  }
}
