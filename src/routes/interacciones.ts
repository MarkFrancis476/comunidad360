import { NextFunction, Request, Response, Router } from "express";
import { PoolClient } from "pg";
import { z } from "zod";
import { pool } from "../db";
import { requerirApi, requerirRol } from "../middleware/autenticar";
import {
  emitirInteraccionActualizada,
  emitirInteraccionCreada,
  emitirInteraccionEliminada,
} from "../realtime";

export const rutasInteracciones = Router();
rutasInteracciones.use(requerirApi); // toda la API de interacciones exige sesión

const TIPOS = ["mensaje", "comentario", "reaccion", "respuesta_encuesta", "rsvp_evento"] as const;
const TEMAS = [
  "arte_comisiones",
  "reglas_moderacion",
  "eventos_convenciones",
  "videojuegos",
  "memes_humor",
  "fursuits",
  "seguridad_privacidad",
  "musica",
] as const;
const RE_ID = /^I\d{7}$/;

// ---------- errores ----------
class ErrorHttp extends Error {
  estado: number;
  detalle?: unknown;
  constructor(estado: number, mensaje: string, detalle?: unknown) {
    super(mensaje);
    this.estado = estado;
    this.detalle = detalle;
  }
}

type Manejador = (req: Request, res: Response) => Promise<void>;

// Express 4 no atrapa los errores de funciones async: este envoltorio los convierte en respuestas HTTP.
function envolver(fn: Manejador) {
  return async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      await fn(req, res);
    } catch (e) {
      if (e instanceof ErrorHttp) {
        res.status(e.estado).json({ error: e.message, ...(e.detalle ? { detalle: e.detalle } : {}) });
        return;
      }
      // Respaldo: si la base rechaza algo que la validación no atrapó, se responde con el código correcto.
      const pg = e as { code?: string; constraint?: string };
      if (pg.code === "23505") {
        res.status(409).json({ error: "Ya existe una interacción con ese id_interaccion." });
        return;
      }
      if (pg.code === "23503") {
        res.status(422).json({ error: "Una de las referencias (usuario, plataforma o dispositivo) no existe." });
        return;
      }
      if (pg.code === "23514") {
        res.status(400).json({ error: `El dato no cumple la regla ${pg.constraint ?? "de la base"}.` });
        return;
      }
      next(e);
    }
  };
}

// ---------- validación (Zod) ----------
const fechaIso = z.string().refine((v) => !Number.isNaN(Date.parse(v)), "debe ser una fecha ISO 8601 válida");

const camposComunes = {
  id_usuario: z.string().regex(/^U\d{6}$/, "debe tener el formato U000000"),
  fecha_hora: fechaIso.optional(),
  plataforma: z.string().trim().min(1).max(20),
  tipo: z.enum(TIPOS),
  texto: z.string().trim().min(1).max(500).nullable().optional(),
  tema: z.enum(TEMAS),
  sentimiento: z.number().min(-1).max(1),
  idioma: z.string().length(2).optional(),
  dispositivo: z.string().trim().min(1).max(12),
  reacciones_recibidas: z.number().int().min(0).optional(),
  etiquetas: z.array(z.string().trim().min(1).max(20)).max(3).optional(),
};

const reglaTexto = (d: { texto?: string | null; tipo: string }) => d.texto != null || d.tipo === "reaccion";
const MSG_TEXTO = { message: "es obligatorio salvo en las reacciones", path: ["texto"] };

// strictObject rechaza campos desconocidos: si alguien manda ciudad o pais, responde 400.
const esquemaAlta = z
  .strictObject({
    id_interaccion: z.string().regex(RE_ID, "debe tener el formato I0000000").optional(),
    ...camposComunes,
  })
  .refine(reglaTexto, MSG_TEXTO);

const esquemaCambio = z.strictObject(camposComunes).refine(reglaTexto, MSG_TEXTO);

const esquemaConsulta = z.strictObject({
  tema: z.enum(TEMAS).optional(),
  tipo: z.enum(TIPOS).optional(),
  plataforma: z.string().trim().min(1).max(20).optional(),
  usuario: z.string().regex(/^U\d{6}$/, "debe tener el formato U000000").optional(),
  desde: fechaIso.optional(),
  hasta: fechaIso.optional(),
  limite: z.coerce.number().int().min(1).max(100).default(20),
  desplazamiento: z.coerce.number().int().min(0).default(0),
});

type Datos = z.infer<typeof esquemaCambio>;

function validar<S extends z.ZodType>(esquema: S, datos: unknown): z.output<S> {
  const r = esquema.safeParse(datos);
  if (!r.success) {
    throw new ErrorHttp(
      400,
      "Datos inválidos.",
      r.error.issues.map((i) => ({ campo: i.path.join(".") || "(cuerpo)", mensaje: i.message }))
    );
  }
  return r.data;
}

function idDeRuta(req: Request): string {
  const id = String(req.params.id);
  if (!RE_ID.test(id)) throw new ErrorHttp(400, "El id debe tener el formato I0000000.");
  return id;
}

// ---------- acceso a datos ----------
type Consulta = (texto: string, valores?: unknown[]) => Promise<{ rows: any[]; rowCount: number | null }>;

async function enTransaccion<T>(fn: (cli: PoolClient) => Promise<T>): Promise<T> {
  const cli = await pool.connect();
  try {
    await cli.query("BEGIN");
    const r = await fn(cli);
    await cli.query("COMMIT");
    return r;
  } catch (e) {
    await cli.query("ROLLBACK").catch(() => undefined);
    throw e;
  } finally {
    cli.release();
  }
}

const SELECT_BASE = `
  SELECT i.id_interaccion, i.id_usuario, i.fecha_hora, p.nombre AS plataforma, i.tipo, i.texto, i.tema,
         i.sentimiento::float8 AS sentimiento, i.idioma, d.nombre AS dispositivo, i.reacciones_recibidas,
         COALESCE(array_agg(e.nombre ORDER BY e.nombre) FILTER (WHERE e.nombre IS NOT NULL), '{}') AS etiquetas
  FROM interacciones i
  JOIN plataformas p  ON p.id_plataforma  = i.id_plataforma
  JOIN dispositivos d ON d.id_dispositivo = i.id_dispositivo
  LEFT JOIN interaccion_etiqueta ie ON ie.id_interaccion = i.id_interaccion
  LEFT JOIN etiquetas e ON e.id_etiqueta = ie.id_etiqueta`;
const GROUP_BASE = " GROUP BY i.id_interaccion, p.nombre, d.nombre";

async function obtener(consulta: Consulta, id: string) {
  const { rows } = await consulta(SELECT_BASE + " WHERE i.id_interaccion = $1" + GROUP_BASE, [id]);
  return rows[0] ?? null;
}

// Traduce los nombres que llegan por la API (plataforma, dispositivo, etiquetas) a los ids de la base
// y confirma que el usuario exista: aquí se evita crear interacciones huérfanas.
async function resolver(cli: PoolClient, d: Datos) {
  const u = await cli.query("SELECT 1 FROM usuarios WHERE id_usuario = $1", [d.id_usuario]);
  if (u.rowCount === 0) {
    throw new ErrorHttp(422, `El usuario ${d.id_usuario} no existe; la interacción no puede registrarse.`);
  }
  const p = await cli.query("SELECT id_plataforma AS id FROM plataformas WHERE lower(nombre) = lower($1)", [d.plataforma]);
  if (p.rowCount === 0) throw new ErrorHttp(400, `La plataforma "${d.plataforma}" no existe.`);
  const v = await cli.query("SELECT id_dispositivo AS id FROM dispositivos WHERE lower(nombre) = lower($1)", [d.dispositivo]);
  if (v.rowCount === 0) throw new ErrorHttp(400, `El dispositivo "${d.dispositivo}" no existe.`);

  const nombres = [...new Set((d.etiquetas ?? []).map((e) => e.toLowerCase()))];
  let idsEtiqueta: number[] = [];
  if (nombres.length > 0) {
    const { rows } = await cli.query(
      "SELECT id_etiqueta AS id, lower(nombre) AS nombre FROM etiquetas WHERE lower(nombre) = ANY($1::text[])",
      [nombres]
    );
    const halladas = new Set<string>(rows.map((r: { nombre: string }) => r.nombre));
    const faltan = nombres.filter((n) => !halladas.has(n));
    if (faltan.length > 0) throw new ErrorHttp(400, `Etiquetas desconocidas: ${faltan.join(", ")}.`);
    idsEtiqueta = rows.map((r: { id: number }) => r.id);
  }
  return { idPlataforma: p.rows[0].id as number, idDispositivo: v.rows[0].id as number, idsEtiqueta };
}

async function guardarEtiquetas(cli: PoolClient, id: string, ids: number[]) {
  if (ids.length === 0) return;
  await cli.query(
    "INSERT INTO interaccion_etiqueta (id_interaccion, id_etiqueta) SELECT $1, unnest($2::smallint[])",
    [id, ids]
  );
}

const redondear2 = (n: number) => Math.round(n * 100) / 100; // la columna es NUMERIC(3,2)
const aIso = (v?: string) => (v ? new Date(v).toISOString() : null);

// ---------- endpoints ----------
// GET /api/interacciones  (listado con filtros y paginación)
rutasInteracciones.get(
  "/",
  envolver(async (req, res) => {
    const f = validar(esquemaConsulta, req.query);
    const cond: string[] = [];
    const par: unknown[] = [];
    const agregar = (sql: string, valor: unknown) => {
      par.push(valor);
      cond.push(sql.replace("?", `$${par.length}`));
    };
    if (f.tema) agregar("i.tema = ?", f.tema);
    if (f.tipo) agregar("i.tipo = ?", f.tipo);
    if (f.plataforma) agregar("lower(p.nombre) = lower(?)", f.plataforma);
    if (f.usuario) agregar("i.id_usuario = ?", f.usuario);
    if (f.desde) agregar("i.fecha_hora >= ?::timestamptz", aIso(f.desde));
    if (f.hasta) agregar("i.fecha_hora <= ?::timestamptz", aIso(f.hasta));
    const donde = cond.length > 0 ? " WHERE " + cond.join(" AND ") : "";

    const total = await pool.query(
      `SELECT count(*)::int AS n FROM interacciones i JOIN plataformas p ON p.id_plataforma = i.id_plataforma${donde}`,
      par
    );
    const datos = await pool.query(
      `${SELECT_BASE}${donde}${GROUP_BASE} ORDER BY i.fecha_hora DESC, i.id_interaccion DESC LIMIT $${par.length + 1} OFFSET $${par.length + 2}`,
      [...par, f.limite, f.desplazamiento]
    );
    res.json({ total: total.rows[0].n, limite: f.limite, desplazamiento: f.desplazamiento, datos: datos.rows });
  })
);

// GET /api/interacciones/:id
rutasInteracciones.get(
  "/:id",
  envolver(async (req, res) => {
    const id = idDeRuta(req);
    const fila = await obtener((t, v) => pool.query(t, v), id);
    if (!fila) throw new ErrorHttp(404, `No existe la interacción ${id}.`);
    res.json(fila);
  })
);

// POST /api/interacciones  (alta: solo rol admin)
rutasInteracciones.post(
  "/",
  requerirRol("admin"),
  envolver(async (req, res) => {
    const d = validar(esquemaAlta, req.body);
    const creada = await enTransaccion(async (cli) => {
      const ref = await resolver(cli, d);
      const ins = await cli.query(
        `INSERT INTO interacciones
           (id_interaccion, id_usuario, fecha_hora, id_plataforma, tipo, texto, tema, sentimiento,
            idioma, id_dispositivo, reacciones_recibidas)
         VALUES (COALESCE($1, 'I' || lpad(nextval('seq_interaccion')::text, 7, '0')), $2,
                 COALESCE($3::timestamptz, now()), $4, $5, $6, $7, $8, COALESCE($9, 'es'), $10, COALESCE($11, 0))
         RETURNING id_interaccion`,
        [
          d.id_interaccion ?? null, d.id_usuario, aIso(d.fecha_hora), ref.idPlataforma, d.tipo, d.texto ?? null,
          d.tema, redondear2(d.sentimiento), d.idioma ?? null, ref.idDispositivo, d.reacciones_recibidas ?? null,
        ]
      );
      const id: string = ins.rows[0].id_interaccion;
      await guardarEtiquetas(cli, id, ref.idsEtiqueta);
      return obtener((t, v) => cli.query(t, v), id);
    });
    emitirInteraccionCreada(creada);
    res.status(201).location(`/api/interacciones/${creada.id_interaccion}`).json(creada);
  })
);

// PUT /api/interacciones/:id  (modificación completa: solo rol admin)
rutasInteracciones.put(
  "/:id",
  requerirRol("admin"),
  envolver(async (req, res) => {
    const id = idDeRuta(req);
    const d = validar(esquemaCambio, req.body);
    const actualizada = await enTransaccion(async (cli) => {
      const existe = await cli.query("SELECT 1 FROM interacciones WHERE id_interaccion = $1 FOR UPDATE", [id]);
      if (existe.rowCount === 0) throw new ErrorHttp(404, `No existe la interacción ${id}.`);
      const ref = await resolver(cli, d);
      await cli.query(
        `UPDATE interacciones SET id_usuario = $2, fecha_hora = COALESCE($3::timestamptz, fecha_hora),
                id_plataforma = $4, tipo = $5, texto = $6, tema = $7, sentimiento = $8,
                idioma = COALESCE($9, idioma), id_dispositivo = $10,
                reacciones_recibidas = COALESCE($11, reacciones_recibidas)
         WHERE id_interaccion = $1`,
        [
          id, d.id_usuario, aIso(d.fecha_hora), ref.idPlataforma, d.tipo, d.texto ?? null, d.tema,
          redondear2(d.sentimiento), d.idioma ?? null, ref.idDispositivo, d.reacciones_recibidas ?? null,
        ]
      );
      await cli.query("DELETE FROM interaccion_etiqueta WHERE id_interaccion = $1", [id]);
      await guardarEtiquetas(cli, id, ref.idsEtiqueta);
      return obtener((t, v) => cli.query(t, v), id);
    });
    emitirInteraccionActualizada(actualizada);
    res.json(actualizada);
  })
);

// DELETE /api/interacciones/:id  (baja: solo rol admin; la tabla puente se limpia en cascada)
rutasInteracciones.delete(
  "/:id",
  requerirRol("admin"),
  envolver(async (req, res) => {
    const id = idDeRuta(req);
    const r = await pool.query("DELETE FROM interacciones WHERE id_interaccion = $1", [id]);
    if (r.rowCount === 0) throw new ErrorHttp(404, `No existe la interacción ${id}.`);
    emitirInteraccionEliminada(id);
    res.status(204).end();
  })
);