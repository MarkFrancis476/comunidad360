import { Router } from "express";
import { pool } from "../db";
import { requerirApi } from "../middleware/autenticar";

export const rutasEstado = Router();

// Endpoint REST protegido: por ahora solo demuestra que la API exige sesión
// y que lee de la base en la nube. Los endpoints analíticos se agregan en la Fase 4.
rutasEstado.get("/estado", requerirApi, async (_req, res, next) => {
  try {
    const { rows } = await pool.query(`
      SELECT (SELECT count(*) FROM usuarios)      AS usuarios,
             (SELECT count(*) FROM interacciones) AS interacciones,
             (SELECT count(*) FROM cuarentena)    AS en_cuarentena,
             (SELECT max(ejecutado_en) FROM lotes_etl) AS ultima_carga`);
    const f = rows[0];
    res.json({
      usuarios: Number(f.usuarios),
      interacciones: Number(f.interacciones),
      en_cuarentena: Number(f.en_cuarentena),
      ultima_carga: f.ultima_carga,
    });
  } catch (e) {
    next(e);
  }
});
