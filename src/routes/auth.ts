import { CookieOptions, Router } from "express";
import rateLimit from "express-rate-limit";
import { z } from "zod";
import { config } from "../config";
import { pool } from "../db";
import { NOMBRE_COOKIE, requerirApi, resolverSesion } from "../middleware/autenticar";
import { firmarToken, revocarToken, verificarPassword } from "../seguridad";

export const rutasAuth = Router();

const opcionesCookie = (): CookieOptions => ({
  httpOnly: true,                 // el JavaScript de la página no puede leer la cookie
  secure: config.esProduccion,    // en producción solo viaja por HTTPS
  sameSite: "lax",
  path: "/",
});

const cuerpoLogin = z.object({
  usuario: z.string().trim().min(1).max(120), // acepta el usuario o el correo
  password: z.string().min(1).max(128),
});

// Solo cuentan los intentos fallidos: entrar bien no gasta el límite.
const limitarLogin = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: config.loginMaxIntentos,
  skipSuccessfulRequests: true,
  standardHeaders: "draft-8",
  legacyHeaders: false,
  handler: (_req, res) =>
    void res.status(429).json({ error: "Demasiados intentos fallidos. Espera unos minutos e inténtalo de nuevo." }),
});

const MENSAJE_FALLO = "Usuario o contraseña incorrectos.";

rutasAuth.post("/login", limitarLogin, async (req, res, next) => {
  try {
    const datos = cuerpoLogin.safeParse(req.body);
    if (!datos.success) {
      return void res.status(400).json({ error: "Escribe tu usuario (o correo) y tu contraseña." });
    }
    const { usuario, password } = datos.data;

    const { rows } = await pool.query(
      `SELECT id_cuenta, usuario, correo, password_hash, rol, activo
         FROM usuarios_sistema
        WHERE lower(correo) = lower($1) OR lower(usuario) = lower($1)
        LIMIT 1`,
      [usuario]
    );
    const cuenta = rows[0];

    const coincide = await verificarPassword(password, cuenta?.password_hash ?? null);
    if (!cuenta || !coincide || !cuenta.activo) {
      // Mismo mensaje para "no existe", "contraseña mala" y "cuenta desactivada".
      console.warn(`Login fallido: "${usuario}" desde ${req.ip}`);
      return void res.status(401).json({ error: MENSAJE_FALLO });
    }

    await pool.query("UPDATE usuarios_sistema SET ultimo_acceso = now() WHERE id_cuenta = $1", [cuenta.id_cuenta]);

    const { token, expiraEn } = firmarToken(cuenta.id_cuenta, cuenta.rol);
    res.cookie(NOMBRE_COOKIE, token, { ...opcionesCookie(), expires: expiraEn });
    console.log(`Login correcto: ${cuenta.usuario ?? cuenta.correo} (${cuenta.rol})`);

    // El token también va en el cuerpo para poder usarlo como Bearer desde Postman.
    res.json({
      mensaje: "Sesión iniciada.",
      usuario: { usuario: cuenta.usuario, correo: cuenta.correo, rol: cuenta.rol },
      token,
      expira_en: expiraEn.toISOString(),
    });
  } catch (e) {
    next(e);
  }
});

// Cerrar sesión no falla nunca: si el token es válido se invalida, y siempre se borra la cookie.
rutasAuth.post("/logout", async (req, res, next) => {
  try {
    const r = await resolverSesion(req);
    if (r.ok) revocarToken(r.sesion.jti, r.sesion.exp);
    res.clearCookie(NOMBRE_COOKIE, opcionesCookie());
    res.json({ mensaje: "Sesión cerrada." });
  } catch (e) {
    next(e);
  }
});

rutasAuth.get("/me", requerirApi, (req, res) => {
  const s = req.sesion!;
  res.json({
    usuario: s.usuario,
    correo: s.correo,
    rol: s.rol,
    expira_en: new Date(s.exp * 1000).toISOString(),
  });
});
