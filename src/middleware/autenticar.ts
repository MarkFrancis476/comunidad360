import { NextFunction, Request, RequestHandler, Response } from "express";
import { pool } from "../db";
import { estaRevocado, leerToken } from "../seguridad";

export const NOMBRE_COOKIE = "c360_token";

export interface Sesion {
  idCuenta: number;
  usuario: string | null;
  correo: string;
  rol: string;
  jti: string;
  exp: number;
}

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      sesion?: Sesion;
    }
  }
}

type Resultado =
  | { ok: true; sesion: Sesion }
  | { ok: false; codigo: 401 | 403; mensaje: string };

const METODOS_SEGUROS = new Set(["GET", "HEAD", "OPTIONS"]);

function extraerToken(req: Request): { token: string; viaCookie: boolean } | null {
  const cabecera = req.get("authorization");
  if (cabecera?.startsWith("Bearer ")) return { token: cabecera.slice(7).trim(), viaCookie: false };
  const cookie = req.cookies?.[NOMBRE_COOKIE];
  if (typeof cookie === "string" && cookie) return { token: cookie, viaCookie: true };
  return null;
}

// Defensa extra contra CSRF cuando la sesión viaja en cookie: si el navegador manda
// el encabezado Origin, tiene que ser el mismo sitio.
function origenValido(req: Request): boolean {
  const origen = req.get("origin");
  if (!origen) return true;
  try {
    return new URL(origen).host === req.get("host");
  } catch {
    return false;
  }
}

export async function resolverSesion(req: Request): Promise<Resultado> {
  const recibido = extraerToken(req);
  if (!recibido) return { ok: false, codigo: 401, mensaje: "Necesitas iniciar sesión." };

  const carga = leerToken(recibido.token);
  if (!carga || estaRevocado(carga.jti)) {
    return { ok: false, codigo: 401, mensaje: "Tu sesión no es válida o ya se cerró. Inicia sesión de nuevo." };
  }
  if (recibido.viaCookie && !METODOS_SEGUROS.has(req.method) && !origenValido(req)) {
    return { ok: false, codigo: 403, mensaje: "Origen no permitido." };
  }

  // Se revisa la cuenta en cada petición: si la desactivan, la sesión deja de servir al instante.
  const { rows } = await pool.query(
    "SELECT id_cuenta, usuario, correo, rol, activo FROM usuarios_sistema WHERE id_cuenta = $1",
    [Number(carga.sub)]
  );
  const cuenta = rows[0];
  if (!cuenta || !cuenta.activo) {
    return { ok: false, codigo: 401, mensaje: "Tu sesión no es válida o ya se cerró. Inicia sesión de nuevo." };
  }

  return {
    ok: true,
    sesion: {
      idCuenta: cuenta.id_cuenta,
      usuario: cuenta.usuario,
      correo: cuenta.correo,
      rol: cuenta.rol,
      jti: carga.jti,
      exp: carga.exp,
    },
  };
}

/** Para endpoints REST: responde 401/403 en JSON. */
export const requerirApi: RequestHandler = async (req, res, next) => {
  try {
    const r = await resolverSesion(req);
    if (!r.ok) return void res.status(r.codigo).json({ error: r.mensaje });
    req.sesion = r.sesion;
    next();
  } catch (e) {
    next(e);
  }
};

/** Para páginas: si no hay sesión, manda al login. */
export const requerirPagina: RequestHandler = async (req, res, next) => {
  try {
    const r = await resolverSesion(req);
    if (!r.ok) return void res.redirect("/login");
    req.sesion = r.sesion;
    next();
  } catch (e) {
    next(e);
  }
};

/** Para operaciones que solo debe hacer cierto rol (se usará en las altas, cambios y bajas). */
export const requerirRol =
  (...roles: string[]): RequestHandler =>
  (req: Request, res: Response, next: NextFunction) => {
    if (!req.sesion || !roles.includes(req.sesion.rol)) {
      return void res.status(403).json({ error: "No tienes permiso para hacer esto." });
    }
    next();
  };
