/**
 * Prepara la tabla usuarios_sistema y crea (o actualiza) las cuentas con acceso al dashboard.
 * Las contraseñas se leen del .env y se guardan con hash bcrypt: nunca en texto plano.
 *
 *   npm run usuarios              crea/actualiza las cuentas del .env
 *   npm run usuarios -- --listar  muestra las cuentas (con el inicio del hash, no la contraseña)
 */
import { pool } from "../src/db";
import { hashear } from "../src/seguridad";

interface Cuenta {
  etiqueta: string;
  usuario?: string;
  correo?: string;
  password?: string;
  rol: "admin" | "analista";
}

const cuentas: Cuenta[] = [
  {
    etiqueta: "docente",
    usuario: process.env.DOCENTE_USUARIO,
    correo: process.env.DOCENTE_CORREO,
    password: process.env.DOCENTE_PASSWORD,
    rol: "admin",
  },
  {
    etiqueta: "propia",
    usuario: process.env.ADMIN_USUARIO,
    correo: process.env.ADMIN_CORREO,
    password: process.env.ADMIN_PASSWORD,
    rol: "admin",
  },
];

async function migrar() {
  // La Fase 1 solo tenía correo; los lineamientos piden entrar también con usuario.
  await pool.query("ALTER TABLE usuarios_sistema ADD COLUMN IF NOT EXISTS usuario VARCHAR(40)");
  await pool.query("CREATE UNIQUE INDEX IF NOT EXISTS ux_usuarios_sistema_usuario ON usuarios_sistema (lower(usuario))");
  await pool.query("CREATE UNIQUE INDEX IF NOT EXISTS ux_usuarios_sistema_correo ON usuarios_sistema (lower(correo))");
  console.log("Tabla usuarios_sistema lista (columna usuario e índices únicos).");
}

async function crear(c: Cuenta) {
  const completa = c.usuario && c.correo && c.password;
  if (!completa) {
    if (c.etiqueta === "docente") console.warn("Falta DOCENTE_USUARIO, DOCENTE_CORREO o DOCENTE_PASSWORD en el .env: cuenta del docente omitida.");
    return;
  }
  if (c.password!.length < 8 || Buffer.byteLength(c.password!) > 72) {
    console.error(`Cuenta ${c.etiqueta}: la contraseña debe tener entre 8 caracteres y 72 bytes. Omitida.`);
    return;
  }
  const hash = await hashear(c.password!);
  const { rows } = await pool.query(
    `INSERT INTO usuarios_sistema (usuario, correo, password_hash, rol, activo)
     VALUES ($1, lower($2), $3, $4, true)
     ON CONFLICT (correo) DO UPDATE
       SET usuario = EXCLUDED.usuario, password_hash = EXCLUDED.password_hash, rol = EXCLUDED.rol, activo = true
     RETURNING id_cuenta`,
    [c.usuario, c.correo, hash, c.rol]
  );
  console.log(`Cuenta ${c.etiqueta} lista: ${c.usuario} <${c.correo!.toLowerCase()}> rol=${c.rol} (id ${rows[0].id_cuenta})`);
}

async function listar() {
  const { rows } = await pool.query(
    `SELECT id_cuenta, usuario, correo, rol, activo,
            left(password_hash, 7) AS inicio_hash, length(password_hash) AS largo_hash, ultimo_acceso
       FROM usuarios_sistema ORDER BY id_cuenta`
  );
  console.table(rows);
}

async function main() {
  try {
    await migrar();
    if (process.argv.includes("--listar")) {
      await listar();
    } else {
      for (const c of cuentas) await crear(c);
      await listar();
    }
  } catch (e) {
    console.error("No se pudo preparar las cuentas:", (e as Error).message);
    process.exitCode = 1;
  } finally {
    await pool.end();
  }
}

void main();
