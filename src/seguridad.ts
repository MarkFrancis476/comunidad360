import bcrypt from "bcryptjs";
import jwt from "jsonwebtoken";
import { randomUUID } from "crypto";
import { config } from "./config";

// ---------- contraseñas (bcrypt, costo 12) ----------
const COSTO = 12;

export const hashear = (plano: string) => bcrypt.hash(plano, COSTO);

let hashFalso: string | undefined;

/** Compara la contraseña con el hash. Si la cuenta no existe, hace una comparación
 *  de relleno para que contestar "usuario inexistente" no tarde menos que "contraseña mala". */
export async function verificarPassword(plano: string, hash: string | null): Promise<boolean> {
  if (!hash) {
    hashFalso ??= await bcrypt.hash("relleno-para-igualar-tiempos", COSTO);
    await bcrypt.compare(plano, hashFalso);
    return false;
  }
  return bcrypt.compare(plano, hash);
}

// ---------- tokens (JWT firmado, HS256) ----------
const EMISOR = "comunidad360";

export interface CargaToken {
  sub: string;
  rol: string;
  jti: string;
  exp: number;
}

export function firmarToken(idCuenta: number, rol: string) {
  const segundos = Math.round(config.jwtHoras * 3600);
  const token = jwt.sign({ rol }, config.jwtSecret, {
    algorithm: "HS256",
    subject: String(idCuenta),
    issuer: EMISOR,
    jwtid: randomUUID(),
    expiresIn: segundos,
  });
  return { token, expiraEn: new Date(Date.now() + segundos * 1000) };
}

export function leerToken(token: string): CargaToken | null {
  try {
    const carga = jwt.verify(token, config.jwtSecret, { algorithms: ["HS256"], issuer: EMISOR });
    if (typeof carga === "string" || !carga.sub || !carga.jti || !carga.exp) return null;
    return { sub: carga.sub, rol: String(carga.rol), jti: carga.jti, exp: carga.exp };
  } catch {
    return null;
  }
}

// ---------- tokens cerrados con logout ----------
// Se guardan en memoria hasta que vencen. Con una sola instancia del servidor basta;
// si se escalara a varias, esta lista pasaría a Redis o a una tabla.
const revocados = new Map<string, number>();

export const revocarToken = (jti: string, exp: number) => revocados.set(jti, exp);
export const estaRevocado = (jti: string) => revocados.has(jti);

setInterval(() => {
  const ahora = Math.floor(Date.now() / 1000);
  for (const [jti, exp] of revocados) if (exp < ahora) revocados.delete(jti);
}, 10 * 60 * 1000).unref();
