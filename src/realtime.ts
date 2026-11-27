import type { Server as HttpServer } from "http";
import { parse as parseCookie } from "cookie";
import { Server } from "socket.io";
import { pool } from "./db";
import { NOMBRE_COOKIE, Sesion } from "./middleware/autenticar";
import { estaRevocado, leerToken } from "./seguridad";

let io: Server | null = null;

function extraerTokenSocket(cabeceraAuth?: string, cabeceraCookie?: string): string | null {
    if (cabeceraAuth?.startsWith("Bearer ")) {
        const t = cabeceraAuth.slice(7).trim();
        if (t) return t;
    }
    if (cabeceraCookie) {
        const cookies = parseCookie(cabeceraCookie);
        const t = cookies[NOMBRE_COOKIE];
        if (typeof t === "string" && t) return t;
    }
    return null;
}

export function iniciarRealtime(servidorHttp: HttpServer): Server {
    const instancia = new Server(servidorHttp, {
        path: "/socket.io",
    });

    instancia.use(async (socket, next) => {
        try {
            const token = extraerTokenSocket(
                typeof socket.handshake.auth?.token === "string"
                    ? `Bearer ${socket.handshake.auth.token}`
                    : socket.handshake.headers.authorization,
                socket.handshake.headers.cookie
            );
            if (!token) return next(new Error("Necesitas iniciar sesión."));

            const carga = leerToken(token);
            if (!carga || estaRevocado(carga.jti)) {
                return next(new Error("Tu sesión no es válida o ya se cerró."));
            }

            const { rows } = await pool.query(
                "SELECT id_cuenta, usuario, correo, rol, activo FROM usuarios_sistema WHERE id_cuenta = $1",
                [Number(carga.sub)]
            );
            const cuenta = rows[0];
            if (!cuenta || !cuenta.activo) {
                return next(new Error("Tu sesión no es válida o ya se cerró."));
            }

            const sesion: Sesion = {
                idCuenta: cuenta.id_cuenta,
                usuario: cuenta.usuario,
                correo: cuenta.correo,
                rol: cuenta.rol,
                jti: carga.jti,
                exp: carga.exp,
            };
            socket.data.sesion = sesion;
            next();
        } catch {
            next(new Error("Error al verificar la sesión."));
        }
    });

    instancia.on("connection", (socket) => {
        socket.emit("realtime:conectado", {
            ok: true,
            timestamp: new Date().toISOString(),
        });
    });

    io = instancia;
    return instancia;
}

export function emitirInteraccionCreada(interaccion: Record<string, unknown>): void {
    io?.emit("interaccion:creada", {
        evento: "creada",
        timestamp: new Date().toISOString(),
        id_interaccion: interaccion.id_interaccion,
        tema: interaccion.tema,
        tipo: interaccion.tipo,
        plataforma: interaccion.plataforma,
        datos: interaccion,
    });
}

export function emitirInteraccionActualizada(interaccion: Record<string, unknown>): void {
    io?.emit("interaccion:actualizada", {
        evento: "actualizada",
        timestamp: new Date().toISOString(),
        id_interaccion: interaccion.id_interaccion,
        tema: interaccion.tema,
        tipo: interaccion.tipo,
        plataforma: interaccion.plataforma,
        datos: interaccion,
    });
}

export function emitirInteraccionEliminada(id_interaccion: string): void {
    io?.emit("interaccion:eliminada", {
        evento: "eliminada",
        timestamp: new Date().toISOString(),
        id_interaccion,
    });
}