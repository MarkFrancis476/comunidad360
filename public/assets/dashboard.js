const fmtFecha = new Intl.DateTimeFormat("es-MX", { dateStyle: "medium", timeStyle: "short" });
const fmtHora = new Intl.DateTimeFormat("es-MX", { hour: "2-digit", minute: "2-digit", second: "2-digit" });
const fmtEntero = new Intl.NumberFormat("es-MX");
const fmtDecimal = new Intl.NumberFormat("es-MX", { minimumFractionDigits: 1, maximumFractionDigits: 1 });

const PALETA = ["#1b2230", "#8b2d3f", "#3d6b56", "#c08b2a", "#2d4a5f", "#6b4a8a", "#a85530", "#5f7a3a"];
const CIRC_ANILLO = 2 * Math.PI * 26;
const SIN_MOVIMIENTO = window.matchMedia("(prefers-reduced-motion: reduce)").matches;

const estadoApp = {
  resumen: null,
  estado: null,
  temas: [],
  plataformas: [],
  dispositivos: [],
  actividad: [],
  mapa: [],
};

const previos = new Map(); // último valor mostrado por elemento, para animar desde ahí
let totalEventos = 0;

function irAlLogin() {
  window.location.assign("/login");
}

function escaparHtml(valor) {
  return String(valor ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function bonito(texto) {
  return String(texto ?? "").replaceAll("_", " ");
}

async function pedir(ruta) {
  const respuesta = await fetch(ruta);
  if (respuesta.status === 401) {
    irAlLogin();
    throw new Error("sin sesión");
  }
  if (!respuesta.ok) throw new Error(`Error ${respuesta.status} en ${ruta}`);
  return respuesta.json();
}

// ---------- número que "cuenta" desde el valor anterior hasta el nuevo ----------
function contar(id, destino, formatear) {
  const el = document.getElementById(id);
  if (!el) return;
  const desde = previos.has(id) ? previos.get(id) : 0;
  previos.set(id, destino);

  if (SIN_MOVIMIENTO || desde === destino) {
    el.textContent = formatear(destino);
    return;
  }

  const duracion = 900;
  const inicio = performance.now();
  const paso = (ahora) => {
    const t = Math.min(1, (ahora - inicio) / duracion);
    const suave = 1 - Math.pow(1 - t, 3);
    el.textContent = formatear(desde + (destino - desde) * suave);
    if (t < 1) requestAnimationFrame(paso);
  };
  requestAnimationFrame(paso);
}

const comoEntero = (v) => fmtEntero.format(Math.round(v));
const comoSentimiento = (v) => `${v >= 0 ? "+" : ""}${v.toFixed(3)}`;
const comoPorcentaje = (v) => `${fmtDecimal.format(v)}%`;

// ---------- estado de conexión y eventos ----------
function setEstadoRealtime(texto, conectado) {
  const el = document.getElementById("rt-estado");
  if (!el) return;
  el.lastChild.textContent = texto;
  el.classList.toggle("conectado", conectado);
}

function setUltimoEvento(texto) {
  const el = document.getElementById("d-ultimo-evento");
  if (!el) return;
  el.lastChild.textContent = texto;
  el.classList.add("hay-evento");
}

function destellar(selector) {
  document.querySelectorAll(selector).forEach((el) => {
    el.classList.remove("recien-actualizada");
    void el.offsetWidth; // reinicia la animación aunque lleguen eventos seguidos
    el.classList.add("recien-actualizada");
  });
}

const TIPOS_EVENTO = {
  creada: { titulo: "Alta", icono: "+" },
  actualizada: { titulo: "Edición", icono: "✎" },
  eliminada: { titulo: "Baja", icono: "−" },
};

function agregarAlFeed(tipo, payload) {
  const lista = document.getElementById("feed-eventos");
  if (!lista) return;
  lista.querySelector(".feed-vacio")?.remove();

  const info = TIPOS_EVENTO[tipo];
  const plataforma = typeof payload?.plataforma === "object" ? payload?.plataforma?.nombre : payload?.plataforma;
  const detalle =
    tipo === "eliminada"
      ? `ID ${payload?.id_interaccion ?? "—"}`
      : [bonito(payload?.tema), plataforma, payload?.tipo ? bonito(payload.tipo) : null].filter(Boolean).join(" · ") ||
        `ID ${payload?.id_interaccion ?? "—"}`;
  const hora = fmtHora.format(payload?.timestamp ? new Date(payload.timestamp) : new Date());

  const li = document.createElement("li");
  li.className = `feed-item ${tipo}`;
  li.innerHTML = `
    <span class="feed-icono">${info.icono}</span>
    <span class="feed-texto"><strong>${info.titulo} de interacción</strong><span>${escaparHtml(detalle)}</span></span>
    <span class="feed-hora">${hora}</span>`;
  lista.prepend(li);

  while (lista.children.length > 6) lista.lastElementChild.remove();

  totalEventos += 1;
  document.getElementById("feed-contador").textContent = `${totalEventos} ${totalEventos === 1 ? "evento recibido" : "eventos recibidos"} en esta sesión`;
}

// ---------- indicadores ----------
function renderIndicadores() {
  const res = estadoApp.resumen;
  const est = estadoApp.estado;
  if (!res || !est) return;

  contar("d-interacciones", res.interacciones, comoEntero);

  const sent = typeof res.sentimiento_promedio === "number" ? res.sentimiento_promedio : 0;
  contar("d-sentimiento", sent, comoSentimiento);
  const marcador = document.getElementById("d-sent-marcador");
  if (marcador) marcador.style.left = `${Math.max(0, Math.min(100, ((sent + 1) / 2) * 100))}%`;

  const pctNeg = Number(res.porcentaje_negativas ?? 0);
  contar("d-pct-negativas", pctNeg, comoPorcentaje);
  document.getElementById("d-negativas").textContent = fmtEntero.format(res.negativas ?? 0);
  document.getElementById("d-negativas-total").textContent = fmtEntero.format(res.interacciones);
  const anillo = document.getElementById("d-neg-anillo");
  if (anillo) anillo.style.strokeDashoffset = String(CIRC_ANILLO * (1 - Math.min(100, pctNeg) / 100));

  const tc = res.tema_critico;
  document.getElementById("d-tema-critico").textContent = tc
    ? `${bonito(tc.tema)} · ${fmtDecimal.format(tc.porcentaje_negativas)}%`
    : "Sin datos suficientes";
  const barra = document.getElementById("d-tema-barra");
  if (barra) barra.style.width = `${tc ? Math.min(100, tc.porcentaje_negativas) : 0}%`;

  contar("d-usuarios", est.usuarios, comoEntero);

  const riesgo = (res.usuarios_por_estatus ?? []).find((r) => r.estatus === "en_riesgo")?.usuarios ?? 0;
  contar("d-riesgo", riesgo, comoEntero);
  document.getElementById("d-riesgo-pct").textContent = comoPorcentaje(est.usuarios > 0 ? (riesgo / est.usuarios) * 100 : 0);

  document.getElementById("d-carga").textContent = est.ultima_carga ? fmtFecha.format(new Date(est.ultima_carga)) : "Sin cargas";
  document.getElementById("d-ultima-interaccion").textContent = res.ultima_interaccion
    ? fmtFecha.format(new Date(res.ultima_interaccion))
    : "Sin registros";
}

// ---------- barras por tema ----------
function renderBarrasTemas() {
  const cont = document.getElementById("grafica-barras-temas");
  const datos = estadoApp.temas;
  if (!datos.length) {
    cont.innerHTML = `<p class="vacio-viz">Sin datos de temas.</p>`;
    return;
  }
  const maxVal = Math.max(...datos.map((d) => Number(d.interacciones) || 0), 1);

  cont.innerHTML = `<div class="lista-barras">${datos
    .map((item, idx) => {
      const val = Number(item.interacciones) || 0;
      const pct = Math.max(3, (val / maxVal) * 100);
      const sent = typeof item.sentimiento_promedio === "number" ? item.sentimiento_promedio : 0;
      return `
        <div class="fila-barra" title="${escaparHtml(bonito(item.tema))}: ${val} interacciones, sentimiento ${sent.toFixed(2)}">
          <div class="etiqueta-barra">
            <span class="nombre-tema">${escaparHtml(bonito(item.tema))}</span>
            <span class="sent-pill ${sent < -0.1 ? "negativa" : "positiva"}">${sent >= 0 ? "+" : ""}${sent.toFixed(2)}</span>
          </div>
          <div class="pista-barra"><div class="relleno-barra" style="width:${pct.toFixed(1)}%;background:${PALETA[idx % PALETA.length]}"></div></div>
          <strong class="valor-barra">${fmtEntero.format(val)}</strong>
        </div>`;
    })
    .join("")}</div>`;
}

// ---------- donas (plataformas y dispositivos) ----------
function renderDona(contId, datos, campoNombre) {
  const cont = document.getElementById(contId);
  const total = datos.reduce((acc, d) => acc + (Number(d.interacciones) || 0), 0);
  if (!datos.length || total === 0) {
    cont.innerHTML = `<p class="vacio-viz">Sin datos disponibles.</p>`;
    return;
  }

  const r = 52;
  const circ = 2 * Math.PI * r;
  const hueco = 2.5;
  let acumulado = 0;

  const segmentos = datos.map((d, idx) => {
    const val = Number(d.interacciones) || 0;
    const fraccion = val / total;
    const seg = {
      nombre: d[campoNombre],
      valor: val,
      pct: fmtDecimal.format(fraccion * 100),
      color: PALETA[idx % PALETA.length],
      largo: Math.max(0.5, fraccion * circ - hueco),
      offset: -acumulado * circ,
      retraso: (idx * 0.08).toFixed(2),
    };
    acumulado += fraccion;
    return seg;
  });

  cont.innerHTML = `
    <svg viewBox="0 0 140 140" class="dona-svg" role="img" aria-label="Gráfica de dona">
      <circle cx="70" cy="70" r="${r}" fill="none" stroke="#efebe1" stroke-width="18"></circle>
      ${segmentos
        .map(
          (s) => `<circle class="dona-seg" cx="70" cy="70" r="${r}" fill="none" stroke="${s.color}" stroke-width="18"
            style="--largo:${s.largo.toFixed(2)};--circ:${circ.toFixed(2)};animation-delay:${s.retraso}s"
            stroke-dashoffset="${s.offset.toFixed(2)}" transform="rotate(-90 70 70)">
            <title>${escaparHtml(s.nombre)}: ${s.valor} (${s.pct}%)</title></circle>`
        )
        .join("")}
      <text x="70" y="72" text-anchor="middle" class="dona-centro-num">${fmtEntero.format(total)}</text>
      <text x="70" y="86" text-anchor="middle" class="dona-centro-lbl">interacciones</text>
    </svg>
    <ul class="leyenda-dona">
      ${segmentos
        .map(
          (s) => `<li>
            <span class="swatch" style="background:${s.color}"></span>
            <span class="leyenda-nombre">${escaparHtml(s.nombre)}</span>
            <span class="leyenda-valor">${fmtEntero.format(s.valor)} · ${s.pct}%</span>
          </li>`
        )
        .join("")}
    </ul>`;
}

// ---------- actividad diaria ----------
function renderActividad() {
  const cont = document.getElementById("grafica-actividad-diaria");
  const dias = estadoApp.actividad;
  if (!dias.length) {
    cont.innerHTML = `<p class="vacio-viz">Sin serie diaria registrada.</p>`;
    return;
  }
  const maxVal = Math.max(...dias.map((d) => Number(d.interacciones) || 0), 1);
  const etiquetaDia = (dia) => {
    const [, mes, d] = String(dia).split("-");
    return `${d}/${mes}`;
  };

  const pico = dias.find((d) => (Number(d.interacciones) || 0) === maxVal);
  cont.innerHTML = `
    <div class="riel-actividad" data-max-etiqueta="Pico: ${fmtEntero.format(maxVal)} interacciones el ${escaparHtml(etiquetaDia(pico?.dia))} · pasa el cursor sobre una columna para ver su valor">
      <div class="columnas-actividad">
        ${dias
          .map((d) => {
            const val = Number(d.interacciones) || 0;
            const alto = Math.max(4, (val / maxVal) * 100);
            return `
            <div class="col-actividad${val === maxVal ? " es-maximo" : ""}" title="${escaparHtml(d.dia)}: ${val} interacciones">
              <span class="col-num">${val}</span>
              <div class="col-pista"><div class="col-relleno" style="height:${alto.toFixed(1)}%"></div></div>
              <span class="col-fecha">${escaparHtml(etiquetaDia(d.dia))}</span>
            </div>`;
          })
          .join("")}
      </div>
    </div>`;
}

// ---------- mapa real con Leaflet ----------
let mapa = null;
let capaPuntos = null;

function renderMapa() {
  const cont = document.getElementById("mapa-usuarios");
  const puntos = estadoApp.mapa;
  const total = puntos.reduce((acc, p) => acc + (Number(p.usuarios) || 0), 0);
  document.getElementById("d-mapa-total").textContent = `${fmtEntero.format(total)} usuarios en ${fmtEntero.format(puntos.length)} ubicaciones`;

  if (typeof L === "undefined") {
    cont.innerHTML = `<p class="vacio-viz">No se pudo cargar la librería del mapa.</p>`;
    return;
  }

  if (!mapa) {
    mapa = L.map(cont, { zoomControl: true, scrollWheelZoom: false, worldCopyJump: true, attributionControl: true });
    const esri = "https://server.arcgisonline.com/ArcGIS/rest/services/Canvas";
    L.tileLayer(`${esri}/World_Light_Gray_Base/MapServer/tile/{z}/{y}/{x}`, {
      maxZoom: 16,
      attribution: "Mapa base &copy; Esri",
    }).addTo(mapa);
    L.tileLayer(`${esri}/World_Light_Gray_Reference/MapServer/tile/{z}/{y}/{x}`, { maxZoom: 16 }).addTo(mapa);
    capaPuntos = L.layerGroup().addTo(mapa);
    mapa.setView([20, -60], 2);
  }

  capaPuntos.clearLayers();
  if (!puntos.length) return;

  const maxU = Math.max(...puntos.map((p) => Number(p.usuarios) || 0), 1);
  const limites = [];

  puntos.forEach((p) => {
    const u = Number(p.usuarios) || 0;
    const lat = Number(p.lat);
    const lng = Number(p.lng);
    limites.push([lat, lng]);
    L.circleMarker([lat, lng], {
      radius: 5 + 7 * Math.sqrt(u / maxU),
      color: "#ffffff",
      weight: 1.5,
      fillColor: "#8b2d3f",
      fillOpacity: 0.78,
      className: "punto-mapa",
    })
      .bindTooltip(`${u} ${u === 1 ? "usuario" : "usuarios"} · ${lat.toFixed(2)}, ${lng.toFixed(2)}`, { direction: "top", offset: [0, -4] })
      .addTo(capaPuntos);
  });

  mapa.fitBounds(limites, { padding: [36, 36], maxZoom: 6 });
}

// ---------- orquestación ----------
function renderTodo() {
  renderIndicadores();
  renderBarrasTemas();
  renderDona("grafica-dona-plataformas", estadoApp.plataformas, "plataforma");
  renderDona("grafica-dona-dispositivos", estadoApp.dispositivos, "dispositivo");
  renderActividad();
  renderMapa();
}

async function sincronizarDatos(incluirUsuario) {
  try {
    if (incluirUsuario) {
      const yo = await pedir("/api/auth/me");
      const nombre = yo.usuario || yo.correo || "usuario";
      document.getElementById("quien").textContent = `${nombre} · ${yo.rol}`;
      document.getElementById("avatar").textContent = nombre.charAt(0);
      document.getElementById("d-vence").textContent = fmtFecha.format(new Date(yo.expira_en));
    }

    const [estado, resumen, temas, plataformas, dispositivos, actividad, puntosMapa] = await Promise.all([
      pedir("/api/estado"),
      pedir("/api/historico/resumen"),
      pedir("/api/historico/temas"),
      pedir("/api/historico/plataformas"),
      pedir("/api/historico/dispositivos"),
      pedir("/api/historico/actividad"),
      pedir("/api/historico/mapa"),
    ]);

    estadoApp.estado = estado;
    estadoApp.resumen = resumen;
    estadoApp.temas = Array.isArray(temas) ? temas : [];
    estadoApp.plataformas = Array.isArray(plataformas) ? plataformas : [];
    estadoApp.dispositivos = Array.isArray(dispositivos) ? dispositivos : [];
    estadoApp.actividad = Array.isArray(actividad) ? actividad : [];
    estadoApp.mapa = Array.isArray(puntosMapa) ? puntosMapa : [];

    renderTodo();
  } catch {
    /* si faltaba sesión, pedir() ya redirigió a /login */
  }
}

function iniciarSocket() {
  if (typeof io !== "function") {
    setEstadoRealtime("no disponible", false);
    return;
  }

  const socket = io({ path: "/socket.io" });

  socket.on("connect", () => setEstadoRealtime("conectado", true));
  socket.on("disconnect", () => setEstadoRealtime("desconectado", false));
  socket.on("connect_error", (err) => {
    setEstadoRealtime("error de sesión", false);
    if (String(err?.message ?? "").toLowerCase().includes("sesión")) irAlLogin();
  });

  const alRecibir = (tipo) => async (payload) => {
    const info = TIPOS_EVENTO[tipo];
    const detalle = payload?.tema ? ` · ${bonito(payload.tema)}` : "";
    setUltimoEvento(`${info.titulo} en vivo${detalle} · ${fmtHora.format(new Date())}`);
    agregarAlFeed(tipo, payload);
    await sincronizarDatos(false);
    destellar(".indicador, [data-viz='temas'], [data-viz='plataformas'], [data-viz='dispositivos']");
  };

  socket.on("interaccion:creada", alRecibir("creada"));
  socket.on("interaccion:actualizada", alRecibir("actualizada"));
  socket.on("interaccion:eliminada", alRecibir("eliminada"));
}

document.getElementById("cerrar").addEventListener("click", async () => {
  try {
    await fetch("/api/auth/logout", { method: "POST" });
  } finally {
    irAlLogin();
  }
});

const elFecha = document.getElementById("d-fecha-cabecera");
if (elFecha) {
  elFecha.textContent = `${new Intl.DateTimeFormat("es-MX", { dateStyle: "full" }).format(new Date())} · los indicadores se recalculan solos con cada evento`;
}

// la barra lateral marca la sección que está a la vista
const enlaces = [...document.querySelectorAll(".lateral-nav a")];
const marcarActivo = (id) => enlaces.forEach((a) => a.classList.toggle("activo", a.getAttribute("href") === `#${id}`));
if ("IntersectionObserver" in window) {
  const vigia = new IntersectionObserver(
    (entradas) => {
      const visible = entradas.filter((e) => e.isIntersecting).sort((a, b) => a.boundingClientRect.top - b.boundingClientRect.top)[0];
      if (visible) marcarActivo(visible.target.id);
    },
    { rootMargin: "-20% 0px -60% 0px" }
  );
  enlaces.forEach((a) => {
    const destino = document.querySelector(a.getAttribute("href"));
    if (destino) vigia.observe(destino);
  });
}
enlaces.forEach((a) =>
  a.addEventListener("click", (ev) => {
    const destino = document.querySelector(a.getAttribute("href"));
    if (!destino) return;
    ev.preventDefault();
    destino.scrollIntoView({ behavior: SIN_MOVIMIENTO ? "auto" : "smooth", block: "start" });
    marcarActivo(destino.id);
  })
);

void sincronizarDatos(true);
iniciarSocket();
