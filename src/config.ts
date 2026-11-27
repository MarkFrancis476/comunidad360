import dotenv from "dotenv";
import { z } from "zod";

dotenv.config({ quiet: true });

const esquema = z.object({
  NODE_ENV: z.enum(["development", "production", "test"]).default("development"),
  PORT: z.coerce.number().int().positive().default(3000),
  DATABASE_URL: z.string().min(1, "falta DATABASE_URL"),
  DB_SSL: z.enum(["true", "false"]).default("true"),
  DATABASE_CA_CERT: z.string().optional(),
  DATABASE_CA_FILE: z.string().optional(),
  JWT_SECRET: z.string().min(32, "JWT_SECRET debe tener al menos 32 caracteres"),
  JWT_HORAS: z.coerce.number().positive().max(24).default(2),
  LOGIN_MAX_INTENTOS: z.coerce.number().int().positive().default(10),
});

const lectura = esquema.safeParse(process.env);
if (!lectura.success) {
  console.error("Configuración inválida (revisa tu archivo .env):");
  for (const problema of lectura.error.issues) {
    console.error(`  - ${problema.path.join(".") || "env"}: ${problema.message}`);
  }
  process.exit(1);
}

const env = lectura.data;

export const config = {
  esProduccion: env.NODE_ENV === "production",
  puerto: env.PORT,
  databaseUrl: env.DATABASE_URL,
  dbSsl: env.DB_SSL === "true",
  caCert: env.DATABASE_CA_CERT?.replace(/\\n/g, "\n"),
  caFile: env.DATABASE_CA_FILE,
  jwtSecret: env.JWT_SECRET,
  jwtHoras: env.JWT_HORAS,
  loginMaxIntentos: env.LOGIN_MAX_INTENTOS,
};
