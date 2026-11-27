import cookieParser from "cookie-parser";
import express, { NextFunction, Request, Response } from "express";
import helmet from "helmet";
import http from "http";
import path from "path";
import { config } from "./config";
import { verificarBase } from "./db";
import { requerirPagina, resolverSesion } from "./middleware/autenticar";
import { iniciarRealtime } from "./realtime";
import { rutasAuth } from "./routes/auth";
import { rutasEstado } from "./routes/estado";
import { rutasHistorico } from "./routes/historico";
import { rutasInteracciones } from "./routes/interacciones";

const RAIZ = path.resolve(__dirname, "..");
const app = express();
const servidorHttp = http.createServer(app);
iniciarRealtime(servidorHttp);

if (config.esProduccion) app.set("trust proxy", 1);

app.use(
  helmet({
    contentSecurityPolicy: {
      useDefaults: true,
      directives: {
        "script-src": ["'self'", "https://unpkg.com"],
        "connect-src": ["'self'", "ws:", "wss:"],
        "style-src": ["'self'", "'unsafe-inline'", "https://fonts.googleapis.com", "https://unpkg.com"],
        "font-src": ["'self'", "https://fonts.gstatic.com"],
        "img-src": ["'self'", "data:", "https://server.arcgisonline.com"],
        "upgrade-insecure-requests": config.esProduccion ? [] : null,
      },
    },
  })
);
app.use(express.json({ limit: "10kb" }));
app.use(cookieParser());

const sinCache = (_req: Request, res: Response, next: NextFunction) => {
  res.set("Cache-Control", "no-store");
  next();
};

// ---------- públicas ----------
app.get("/health", (_req, res) => void res.json({ ok: true }));
app.use("/assets", express.static(path.join(RAIZ, "public", "assets")));

app.get("/login", sinCache, async (req, res, next) => {
  try {
    const r = await resolverSesion(req);
    if (r.ok) return void res.redirect("/dashboard");
    res.sendFile(path.join(RAIZ, "public", "login.html"));
  } catch (e) {
    next(e);
  }
});

app.get("/", (_req, res) => void res.redirect("/dashboard"));

// ---------- protegidas ----------
app.get("/dashboard", sinCache, requerirPagina, (_req, res) => {
  res.sendFile(path.join(RAIZ, "private", "dashboard.html"));
});

app.use("/api", sinCache);
app.use("/api/auth", rutasAuth);
app.use("/api", rutasEstado);
app.use("/api/interacciones", rutasInteracciones);
app.use("/api/historico", rutasHistorico);

// ---------- errores ----------
app.use("/api", (_req, res) => void res.status(404).json({ error: "Ruta no encontrada." }));
app.use((_req, res) => void res.status(404).send("Página no encontrada."));
app.use((err: Error & { status?: number }, _req: Request, res: Response, _next: NextFunction) => {
  if (err.status && err.status >= 400 && err.status < 500) {
    return void res.status(err.status).json({ error: "La solicitud no es válida (revisa el JSON enviado)." });
  }
  console.error("Error no controlado:", err.message);
  res.status(500).json({ error: "Ocurrió un error en el servidor." });
});

servidorHttp.listen(config.puerto, () => {
  console.log(`Comunidad 360 escuchando en http://localhost:${config.puerto}`);
  void verificarBase();
});