import { Router } from "express";
import { pool } from "../db";
import { requerirApi } from "../middleware/autenticar";

export const rutasHistorico = Router();
rutasHistorico.use(requerirApi);

// Umbral de sentimiento negativo: sentimiento < -0.25 (fijado al revisar la distribución real
// de las 207 interacciones válidas: con este corte quedan ~21% negativas, 68% positivas, 11% neutras).
const UMBRAL_NEGATIVO = -0.25;
// Un tema solo se considera "crítico" si tiene al menos esta cantidad de interacciones
// (evita que un tema con 1 o 2 registros gane por puro azar).
const MINIMO_TEMA_CRITICO = 10;

// GET /api/historico/resumen: totales, sentimiento, % negativas, tema crítico y usuarios por estatus.
// Es el endpoint que alimenta los indicadores "en vivo": el dashboard lo vuelve a pedir completo
// después de cada evento de WebSocket, así que siempre refleja la verdad actual de la base
// (altas, ediciones y bajas quedan bien reflejadas porque no se acumula nada en el navegador).
rutasHistorico.get("/resumen", async (_req, res, next) => {
  try {
    const t = await pool.query(
      `SELECT (SELECT count(*)::int FROM usuarios)      AS usuarios,
              (SELECT count(*)::int FROM interacciones) AS interacciones,
              (SELECT round(avg(sentimiento), 3)::float8 FROM interacciones) AS sentimiento_promedio,
              (SELECT count(*)::int FROM interacciones WHERE sentimiento < $1) AS negativas,
              (SELECT max(fecha_hora) FROM interacciones) AS ultima_interaccion`,
      [UMBRAL_NEGATIVO]
    );

    const e = await pool.query(
      "SELECT estatus, count(*)::int AS usuarios FROM usuarios GROUP BY estatus ORDER BY estatus"
    );

    // Tema crítico: el que tiene mayor proporción de interacciones negativas,
    // entre los temas con al menos MINIMO_TEMA_CRITICO interacciones.
    const c = await pool.query(
      `SELECT tema,
              count(*)::int AS interacciones,
              count(*) FILTER (WHERE sentimiento < $1)::int AS negativas
         FROM interacciones
        GROUP BY tema
       HAVING count(*) >= $2
        ORDER BY (count(*) FILTER (WHERE sentimiento < $1))::float8 / count(*) DESC
        LIMIT 1`,
      [UMBRAL_NEGATIVO, MINIMO_TEMA_CRITICO]
    );

    const f = t.rows[0];
    const total = Number(f.interacciones);
    const negativas = Number(f.negativas);
    const temaCritico = c.rows[0]
      ? {
          tema: c.rows[0].tema as string,
          interacciones: Number(c.rows[0].interacciones),
          porcentaje_negativas: Math.round((Number(c.rows[0].negativas) / Number(c.rows[0].interacciones)) * 1000) / 10,
        }
      : null;

    res.json({
      usuarios: Number(f.usuarios),
      interacciones: total,
      sentimiento_promedio: f.sentimiento_promedio,
      negativas,
      porcentaje_negativas: total > 0 ? Math.round((negativas / total) * 1000) / 10 : 0,
      umbral_negativo: UMBRAL_NEGATIVO,
      ultima_interaccion: f.ultima_interaccion,
      usuarios_por_estatus: e.rows,
      tema_critico: temaCritico,
    });
  } catch (err) {
    next(err);
  }
});

// GET /api/historico/temas: interacciones y sentimiento medio por tema
rutasHistorico.get("/temas", async (_req, res, next) => {
  try {
    const { rows } = await pool.query(`
      SELECT tema, count(*)::int AS interacciones, round(avg(sentimiento), 3)::float8 AS sentimiento_promedio
      FROM interacciones GROUP BY tema ORDER BY interacciones DESC`);
    res.json(rows);
  } catch (err) {
    next(err);
  }
});

// GET /api/historico/plataformas: interacciones por plataforma
rutasHistorico.get("/plataformas", async (_req, res, next) => {
  try {
    const { rows } = await pool.query(`
      SELECT p.nombre AS plataforma, count(*)::int AS interacciones
      FROM interacciones i JOIN plataformas p ON p.id_plataforma = i.id_plataforma
      GROUP BY p.nombre ORDER BY interacciones DESC`);
    res.json(rows);
  } catch (err) {
    next(err);
  }
});

// GET /api/historico/dispositivos: interacciones por dispositivo (Android, iOS, Web, Escritorio)
rutasHistorico.get("/dispositivos", async (_req, res, next) => {
  try {
    const { rows } = await pool.query(`
      SELECT d.nombre AS dispositivo, count(*)::int AS interacciones
      FROM interacciones i JOIN dispositivos d ON d.id_dispositivo = i.id_dispositivo
      GROUP BY d.nombre ORDER BY interacciones DESC`);
    res.json(rows);
  } catch (err) {
    next(err);
  }
});

// GET /api/historico/actividad: interacciones por día (UTC)
rutasHistorico.get("/actividad", async (_req, res, next) => {
  try {
    const { rows } = await pool.query(`
      SELECT to_char(fecha_hora AT TIME ZONE 'UTC', 'YYYY-MM-DD') AS dia, count(*)::int AS interacciones
      FROM interacciones GROUP BY 1 ORDER BY 1`);
    res.json(rows);
  } catch (err) {
    next(err);
  }
});

// GET /api/historico/mapa: puntos para el mapa de usuarios. Solo usuarios con consentimiento
// (ck_privacidad garantiza que los demás no tienen coordenadas) y con coordenadas redondeadas a ~1 km.
rutasHistorico.get("/mapa", async (_req, res, next) => {
  try {
    const { rows } = await pool.query(`
      SELECT round(latitud, 2)::float8 AS lat, round(longitud, 2)::float8 AS lng, count(*)::int AS usuarios
      FROM usuarios
      WHERE consentimiento_datos AND latitud IS NOT NULL AND longitud IS NOT NULL
      GROUP BY 1, 2`);
    res.json(rows);
  } catch (err) {
    next(err);
  }
});
