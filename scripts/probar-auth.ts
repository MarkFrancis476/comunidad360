/**
 * Pruebas de la Fase 3 contra el servidor ya corriendo (npm run dev en otra terminal).
 * Usa la cuenta del docente del .env. Imprime una línea por prueba: sirve como evidencia.
 */
import dotenv from "dotenv";

dotenv.config({ quiet: true });

const BASE = process.env.BASE_URL ?? `http://localhost:${process.env.PORT ?? 3000}`;
const USUARIO = process.env.DOCENTE_USUARIO ?? process.env.ADMIN_USUARIO ?? "";
const CORREO = process.env.DOCENTE_CORREO ?? process.env.ADMIN_CORREO ?? "";
const PASSWORD = process.env.DOCENTE_PASSWORD ?? process.env.ADMIN_PASSWORD ?? "";

let fallas = 0;
function reportar(nombre: string, ok: boolean, detalle = "") {
  if (!ok) fallas++;
  console.log(`${ok ? "OK    " : "FALLA "} ${nombre}${detalle ? `  -> ${detalle}` : ""}`);
}

async function llamar(ruta: string, init: RequestInit = {}) {
  return fetch(BASE + ruta, { redirect: "manual", ...init });
}

const json = (cuerpo: unknown): RequestInit => ({
  method: "POST",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify(cuerpo),
});

async function main() {
  if (!USUARIO || !PASSWORD) {
    console.error("Define DOCENTE_USUARIO y DOCENTE_PASSWORD en el .env para correr las pruebas.");
    process.exit(1);
  }
  console.log(`Probando ${BASE}\n`);

  let r = await llamar("/health");
  reportar("El servidor responde en /health", r.status === 200, `HTTP ${r.status}`);

  r = await llamar("/dashboard");
  reportar("Dashboard sin sesión redirige al login", r.status === 302 && r.headers.get("location") === "/login",
    `HTTP ${r.status} -> ${r.headers.get("location")}`);

  r = await llamar("/api/estado");
  reportar("Endpoint REST sin token responde 401", r.status === 401, `HTTP ${r.status}`);

  r = await llamar("/api/auth/login", json({ usuario: USUARIO, password: PASSWORD + "x" }));
  const malo = await r.json();
  reportar("Contraseña incorrecta responde 401", r.status === 401, `HTTP ${r.status} "${malo.error}"`);

  r = await llamar("/api/auth/login", json({ usuario: "no.existe", password: "cualquiera123" }));
  const inexistente = await r.json();
  reportar("Usuario inexistente da el mismo mensaje (no revela si existe)", r.status === 401 && inexistente.error === malo.error);

  r = await llamar("/api/auth/login", json({ usuario: USUARIO }));
  reportar("Login sin contraseña responde 400", r.status === 400, `HTTP ${r.status}`);

  r = await llamar("/api/auth/login", json({ usuario: USUARIO, password: PASSWORD }));
  const ok = await r.json();
  const cookie = r.headers.getSetCookie().find((c) => c.startsWith("c360_token=")) ?? "";
  reportar("Login con usuario responde 200 y entrega token", r.status === 200 && typeof ok.token === "string", `HTTP ${r.status}`);
  reportar("La cookie de sesión es HttpOnly y SameSite=Lax", /HttpOnly/i.test(cookie) && /SameSite=Lax/i.test(cookie));
  reportar("La respuesta no incluye contraseña ni hash", !JSON.stringify(ok).match(/password|hash/i));
  const token: string = ok.token;
  const cookieValor = cookie.split(";")[0];

  if (CORREO) {
    r = await llamar("/api/auth/login", json({ usuario: CORREO, password: PASSWORD }));
    reportar("Login con correo también funciona", r.status === 200, `HTTP ${r.status}`);
  }

  r = await llamar("/api/auth/me", { headers: { Cookie: cookieValor } });
  reportar("/api/auth/me con la cookie responde 200", r.status === 200, `HTTP ${r.status}`);

  r = await llamar("/api/estado", { headers: { Authorization: `Bearer ${token}` } });
  const estado = await r.json();
  reportar("/api/estado con Bearer responde 200 y lee la base", r.status === 200 && typeof estado.usuarios === "number",
    `HTTP ${r.status} usuarios=${estado.usuarios} interacciones=${estado.interacciones}`);

  r = await llamar("/dashboard", { headers: { Cookie: cookieValor } });
  reportar("Dashboard con sesión responde 200", r.status === 200, `HTTP ${r.status}`);

  r = await llamar("/api/estado", { headers: { Authorization: `Bearer ${token.slice(0, -3)}abc` } });
  reportar("Token manipulado responde 401", r.status === 401, `HTTP ${r.status}`);

  r = await llamar("/api/auth/logout", { method: "POST", headers: { Authorization: `Bearer ${token}` } });
  reportar("Logout responde 200", r.status === 200, `HTTP ${r.status}`);

  r = await llamar("/api/estado", { headers: { Authorization: `Bearer ${token}` } });
  reportar("El token cerrado ya no sirve (401)", r.status === 401, `HTTP ${r.status}`);

  console.log(`\n${fallas === 0 ? "Todas las pruebas pasaron." : `${fallas} prueba(s) fallaron.`}`);
  process.exit(fallas === 0 ? 0 : 1);
}

main().catch((e) => {
  console.error("No se pudo correr las pruebas (¿está prendido el servidor?):", e.message);
  process.exit(1);
});
