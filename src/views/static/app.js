/**
 * Lógica de presentación del cliente web de Artemus App.
 * Se comunica únicamente con los endpoints REST de src/views/web_server.py.
 */
(function () {
  const state = {
    token: sessionStorage.getItem("artemus_token") || "",
    usuario: null,
    proyectos: [],
    proyectoActivoId: null,
    proyectoActivo: null,
    terreno: null,
    espacios: [],
    catalogo: [],
    preferencias: null,
    propuesta: null,
    versiones: [],
    versionSeleccionada: null,
    seccionActiva: "terreno",
    editDirty: false,
    editConflicts: [],
    archProyectoId: null,
    archFicha: null,
  };

  const $ = (id) => document.getElementById(id);

  let ownerCanvas = null;
  let archCanvas = null;
  let cmpCanvasA = null;
  let cmpCanvasB = null;

  function toast(msg, type = "") {
    const el = document.createElement("div");
    el.className = `toast ${type}`;
    el.textContent = msg;
    $("toast-container").appendChild(el);
    setTimeout(() => el.remove(), 4200);
  }

  function showAlert(id, msg) {
    const el = $(id);
    if (!el) return;
    if (!msg) {
      el.classList.add("hidden");
      el.textContent = "";
    } else {
      el.textContent = msg;
      el.classList.remove("hidden");
    }
  }

  function formatStatus(estado) {
    const map = {
      BORRADOR: ["Borrador", "badge"],
      CON_PROPUESTA: ["Con propuesta", "badge badge-primary"],
      PENDIENTE_REVISION: ["Pendiente de revisión", "badge badge-warning"],
      ACEPTADA_PENDIENTE_REVISION: ["Aceptada — Pendiente de revisión", "badge badge-warning"],
      ACEPTADA: ["Aceptada (Solo lectura)", "badge badge-success"],
      OBSOLETA: ["Histórica", "badge"],
      APROBADO: ["Aprobado", "badge badge-success"],
      REQUIERE_AJUSTES: ["Requiere Ajustes", "badge badge-danger"],
    };
    return map[estado] || [estado || "—", "badge"];
  }

  async function api(path, options = {}) {
    const headers = Object.assign({ "Content-Type": "application/json" }, options.headers || {});
    if (state.token) {
      headers.Authorization = `Bearer ${state.token}`;
    }
    const res = await fetch(path, { ...options, headers });
    const data = await res.json().catch(() => ({ ok: false, error: "Respuesta inválida del servidor." }));
    if (res.status === 401 && path !== "/api/auth/login" && path !== "/api/auth/register") {
      limpiarSesion();
      toast(data.error || "Su sesión expiró. Inicie sesión nuevamente.", "error");
      throw new Error(data.error || "No autenticado");
    }
    if (!res.ok) {
      const err = new Error(data.error || "Error al procesar la solicitud.");
      err.data = data;
      throw err;
    }
    return data;
  }

  function formatApiError(err) {
    if (err.data && err.data.errores_campos) {
      return Object.values(err.data.errores_campos).join(" ");
    }
    if (err.data && err.data.detalles && Array.isArray(err.data.detalles.pendientes)) {
      return `${err.message} Pendientes: ${err.data.detalles.pendientes.join(" • ")}`;
    }
    if (err.data && err.data.detalles && Array.isArray(err.data.detalles.conflictos)) {
      return `${err.message} ${err.data.detalles.conflictos.map((c) => c.mensaje).join(" ")}`;
    }
    return err.message || "Error inesperado.";
  }

  function limpiarSesion() {
    state.token = "";
    state.usuario = null;
    state.proyectos = [];
    state.proyectoActivoId = null;
    sessionStorage.removeItem("artemus_token");
    renderShell();
  }

  function renderShell() {
    const autenticado = Boolean(state.usuario);
    $("view-auth").classList.toggle("hidden", autenticado);
    $("topbar-user").classList.toggle("hidden", !autenticado);
    $("notif-panel").classList.add("hidden");

    if (!autenticado) {
      $("view-owner").classList.add("hidden");
      $("view-architect").classList.add("hidden");
      return;
    }

    $("user-name").textContent = state.usuario.nombre_completo;
    const roleEl = $("user-role");
    roleEl.textContent = state.usuario.rol;
    roleEl.className = state.usuario.rol === "ARQUITECTO" ? "badge badge-warning" : "badge badge-primary";

    const isOwner = state.usuario.rol === "PROPIETARIO";
    $("btn-notif").classList.toggle("hidden", !isOwner);
    $("view-owner").classList.toggle("hidden", !isOwner);
    $("view-architect").classList.toggle("hidden", isOwner);
  }

  // === Autenticación (US-01) ===
  function setupAuth() {
    $("tab-login").addEventListener("click", () => {
      $("tab-login").classList.add("active");
      $("tab-register").classList.remove("active");
      $("form-login").classList.remove("hidden");
      $("form-register").classList.add("hidden");
      showAlert("login-error", "");
    });

    $("tab-register").addEventListener("click", () => {
      $("tab-register").classList.add("active");
      $("tab-login").classList.remove("active");
      $("form-register").classList.remove("hidden");
      $("form-login").classList.add("hidden");
      showAlert("reg-error", "");
    });

    $("form-login").addEventListener("submit", async (e) => {
      e.preventDefault();
      showAlert("login-error", "");
      try {
        const res = await api("/api/auth/login", {
          method: "POST",
          body: JSON.stringify({
            correo: $("login-correo").value,
            contrasena: $("login-pass").value,
          }),
        });
        await onAuthenticated(res);
      } catch (err) {
        showAlert("login-error", formatApiError(err));
      }
    });

    $("form-register").addEventListener("submit", async (e) => {
      e.preventDefault();
      showAlert("reg-error", "");
      try {
        const res = await api("/api/auth/register", {
          method: "POST",
          body: JSON.stringify({
            nombre_completo: $("reg-nombre").value,
            correo: $("reg-correo").value,
            contrasena: $("reg-pass").value,
            rol: $("reg-rol").value,
          }),
        });
        toast("Cuenta creada correctamente.", "success");
        await onAuthenticated(res);
      } catch (err) {
        showAlert("reg-error", formatApiError(err));
      }
    });

    const quickLogin = async (correo) => {
      try {
        const res = await api("/api/auth/login", {
          method: "POST",
          body: JSON.stringify({ correo, contrasena: "Artemus2026!" }),
        });
        await onAuthenticated(res);
      } catch (err) {
        toast(formatApiError(err), "error");
      }
    };
    $("btn-demo-owner").addEventListener("click", () => quickLogin("propietario@artemus.app"));
    $("btn-demo-arch").addEventListener("click", () => quickLogin("arquitecto@artemus.app"));

    $("btn-logout").addEventListener("click", async () => {
      try {
        await api("/api/auth/logout", { method: "POST" });
      } catch (_) {}
      limpiarSesion();
      toast("Sesión cerrada correctamente.");
    });
  }

  async function onAuthenticated(authResp) {
    state.token = authResp.token;
    state.usuario = authResp.usuario;
    sessionStorage.setItem("artemus_token", state.token);
    if (authResp.ruta_redireccion) {
      window.history.replaceState({}, "", authResp.ruta_redireccion);
    }
    renderShell();
    if (state.usuario.rol === "PROPIETARIO") {
      await cargarNotificaciones();
      await cargarProyectosPropietario();
    } else {
      await cargarBandejaArquitecto();
    }
  }

  // === Notificaciones ===
  async function cargarNotificaciones() {
    const res = await api("/api/notificaciones");
    const badge = $("notif-badge");
    badge.textContent = String(res.no_leidas);
    badge.classList.toggle("hidden", res.no_leidas === 0);

    const list = $("notif-list");
    list.innerHTML = "";
    if (!res.notificaciones.length) {
      list.innerHTML = '<p class="muted small">Sin notificaciones de revisión todavía.</p>';
      return;
    }
    for (const n of res.notificaciones) {
      const div = document.createElement("div");
      div.className = `notif-item ${n.leida ? "" : "unread"}`;
      div.innerHTML = `
        <div><strong>${escapeHtml(n.proyecto_nombre)}</strong></div>
        <div>${escapeHtml(n.mensaje)}</div>
        <div class="muted small" style="margin-top:4px;display:flex;justify-content:space-between;align-items:center">
          <span>${n.fecha_creacion.slice(0, 16).replace("T", " ")}</span>
          ${n.leida ? "" : `<button class="btn btn-ghost btn-sm" data-read="${n.id}">Marcar leída</button>`}
        </div>
      `;
      const btn = div.querySelector("[data-read]");
      if (btn) {
        btn.addEventListener("click", async () => {
          await api(`/api/notificaciones/${n.id}/leer`, { method: "POST" });
          await cargarNotificaciones();
        });
      }
      list.appendChild(div);
    }
  }

  // === Proyectos del Propietario ===
  async function cargarProyectosPropietario(seleccionarId = null) {
    const res = await api("/api/proyectos");
    state.proyectos = res.proyectos || [];
    renderListaProyectosPropietario();

    const targetId =
      seleccionarId ||
      (state.proyectos.some((p) => p.id === state.proyectoActivoId)
        ? state.proyectoActivoId
        : state.proyectos[0]?.id || null);

    if (targetId) {
      await seleccionarProyecto(targetId);
    } else {
      state.proyectoActivoId = null;
      $("owner-empty").classList.remove("hidden");
      $("owner-project-shell").classList.add("hidden");
    }
  }

  function renderListaProyectosPropietario() {
    const list = $("owner-project-list");
    list.innerHTML = "";
    if (!state.proyectos.length) {
      list.innerHTML = '<p class="muted small">No tiene proyectos registrados aún.</p>';
      return;
    }
    for (const p of state.proyectos) {
      const [label, cls] = formatStatus(p.estado);
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = `project-item ${p.id === state.proyectoActivoId ? "active" : ""}`;
      btn.innerHTML = `
        <div class="project-item-name">${escapeHtml(p.nombre)}</div>
        <div class="project-item-meta">
          <span class="${cls}">${label}</span>
          <span>${p.fecha_creacion.slice(0, 10)}</span>
        </div>
      `;
      btn.addEventListener("click", () => seleccionarProyecto(p.id));
      list.appendChild(btn);
    }
  }

  async function seleccionarProyecto(proyectoId) {
    state.proyectoActivoId = proyectoId;
    renderListaProyectosPropietario();
    $("owner-empty").classList.add("hidden");
    $("owner-project-shell").classList.remove("hidden");

    const projRes = await api(`/api/proyectos/${proyectoId}`);
    state.proyectoActivo = projRes.proyecto;
    $("proj-title").textContent = state.proyectoActivo.nombre;
    $("proj-desc").textContent = state.proyectoActivo.descripcion || "Sin descripción adicional.";
    const [label, cls] = formatStatus(state.proyectoActivo.estado);
    const badge = $("proj-status-badge");
    badge.textContent = label;
    badge.className = cls;

    await Promise.all([cargarTerreno(), cargarEspacios(), cargarPreferencias(), cargarPropuesta()]);
    if (state.seccionActiva === "resumen") {
      await cargarResumen();
    }
  }

  function activarSeccion(seccion) {
    state.seccionActiva = seccion;
    document.querySelectorAll(".step-btn").forEach((b) => {
      b.classList.toggle("active", b.dataset.section === seccion);
    });
    ["terreno", "espacios", "preferencias", "resumen", "layout"].forEach((s) => {
      $(`sec-${s}`).classList.toggle("hidden", s !== seccion);
    });
    if (seccion === "resumen" && state.proyectoActivoId) {
      cargarResumen();
    }
    if (seccion === "preferencias" && state.proyectoActivoId) {
      renderNivelesPreferencias();
    }
    if (seccion === "layout" && ownerCanvas) {
      ownerCanvas.render();
    }
  }

  // === US-02: Terreno ===
  async function cargarTerreno() {
    showAlert("terreno-error", "");
    showAlert("terreno-warnings", "");
    const res = await api(`/api/proyectos/${state.proyectoActivoId}/terreno`);
    state.terreno = res.terreno;
    if (state.terreno) {
      $("terr-frente").value = state.terreno.frente;
      $("terr-fondo").value = state.terreno.fondo;
      $("terr-area").value = state.terreno.area_total;
      $("terr-retiro").value = state.terreno.retiro;
      document.querySelectorAll('input[name="orientacion"]').forEach((r) => {
        r.checked = r.value === state.terreno.orientacion;
      });
      $("terreno-buildable-stat").textContent = `Área construible por planta: ${state.terreno.area_construible} m²`;
    } else {
      $("form-terreno").reset();
      $("terr-retiro").value = "1.0";
      $("terreno-buildable-stat").textContent = "";
    }
    actualizarHintTerreno();
  }

  function actualizarHintTerreno() {
    const f = parseFloat($("terr-frente").value);
    const d = parseFloat($("terr-fondo").value);
    if (f > 0 && d > 0) {
      $("terr-area-hint").textContent = `Frente × Fondo = ${(f * d).toFixed(2)} m²`;
    } else {
      $("terr-area-hint").textContent = "Frente × Fondo: —";
    }
  }

  // === US-03: Espacios ===
  async function cargarEspacios() {
    showAlert("espacio-error", "");
    const res = await api(`/api/proyectos/${state.proyectoActivoId}/espacios`);
    state.espacios = res.espacios || [];
    state.catalogo = res.catalogo || [];
    renderCatalogo();
    renderTablaEspacios(res.ocupacion);
  }

  function renderCatalogo() {
    const wrap = $("catalog-chips");
    wrap.innerHTML = "";
    for (const item of state.catalogo) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = `chip chip-${item.zona}`;
      btn.textContent = `+ ${item.tipo} (${item.area_sugerida} m²)`;
      btn.addEventListener("click", () => {
        $("esp-id").value = "";
        $("esp-tipo").value = item.tipo;
        $("esp-zona").value = item.zona;
        $("esp-cantidad").value = "1";
        $("esp-area").value = String(item.area_sugerida);
        $("btn-esp-submit").textContent = "Agregar espacio";
        $("btn-esp-cancel").classList.add("hidden");
      });
      wrap.appendChild(btn);
    }
  }

  function renderTablaEspacios(ocupacion) {
    const sol = ocupacion.area_solicitada_total || 0;
    const lim = ocupacion.area_construible_total;
    $("ocupacion-texto").textContent = `Área solicitada: ${sol.toFixed(2)} m²`;
    $("ocupacion-limite").textContent =
      lim != null ? `Área construible (${ocupacion.numero_plantas} planta/s): ${lim.toFixed(2)} m²` : "Registre primero el terreno";

    const fill = $("ocupacion-fill");
    const pct = lim > 0 ? Math.min(100, (sol / lim) * 100) : 0;
    fill.style.width = `${pct}%`;
    fill.classList.toggle("over", Boolean(ocupacion.sobreocupado));
    showAlert("espacios-warning", (ocupacion.advertencias || []).join(" "));

    const tbody = $("espacios-tbody");
    tbody.innerHTML = "";
    if (!state.espacios.length) {
      tbody.innerHTML = '<tr><td colspan="7" class="muted">Sin espacios definidos. Use el catálogo o el formulario superior.</td></tr>';
      return;
    }
    for (const esp of state.espacios) {
      const tr = document.createElement("tr");
      tr.innerHTML = `
        <td><strong>${escapeHtml(esp.tipo)}</strong> ${esp.es_personalizado ? '<span class="badge">Personalizado</span>' : ""}</td>
        <td>${escapeHtml(esp.zona)}</td>
        <td>${esp.cantidad}</td>
        <td>${Number(esp.area_deseada).toFixed(1)} m²</td>
        <td><strong>${(esp.cantidad * esp.area_deseada).toFixed(1)} m²</strong></td>
        <td>Planta ${esp.planta_preferida || 1}</td>
        <td>
          <button class="btn btn-ghost btn-sm" data-edit="${esp.id}" type="button">Editar</button>
          <button class="btn btn-ghost btn-sm text-danger" data-del="${esp.id}" type="button">Quitar</button>
        </td>
      `;
      tr.querySelector("[data-edit]").addEventListener("click", () => {
        $("esp-id").value = esp.id;
        $("esp-tipo").value = esp.tipo;
        $("esp-zona").value = esp.zona;
        $("esp-cantidad").value = String(esp.cantidad);
        $("esp-area").value = String(esp.area_deseada);
        $("esp-planta").value = String(esp.planta_preferida || 1);
        $("btn-esp-submit").textContent = "Guardar cambios";
        $("btn-esp-cancel").classList.remove("hidden");
      });
      tr.querySelector("[data-del]").addEventListener("click", async () => {
        await api(`/api/proyectos/${state.proyectoActivoId}/espacios/${esp.id}`, { method: "DELETE" });
        toast("Espacio eliminado.");
        await cargarEspacios();
      });
      tbody.appendChild(tr);
    }
  }

  // === US-04: Preferencias ===
  async function cargarPreferencias() {
    showAlert("pref-error", "");
    const res = await api(`/api/proyectos/${state.proyectoActivoId}/preferencias`);
    state.preferencias = res.preferencias;
    if (state.preferencias) {
      $("pref-estilo").value = state.preferencias.estilo;
      $("pref-plantas").value = String(state.preferencias.numero_plantas);
      $("pref-estac").value = String(state.preferencias.estacionamientos);
      $("pref-ampliacion").checked = Boolean(state.preferencias.ampliacion);
    } else {
      $("pref-estilo").value = "Moderno";
      $("pref-plantas").value = "1";
      $("pref-estac").value = "1";
      $("pref-ampliacion").checked = false;
    }
    renderNivelesPreferencias();
  }

  function renderNivelesPreferencias() {
    const numPlantas = parseInt($("pref-plantas").value, 10) || 1;
    const wrap = $("pref-niveles-wrap");
    const list = $("pref-niveles-list");
    wrap.classList.toggle("hidden", numPlantas < 2 || state.espacios.length === 0);
    if (numPlantas < 2) return;
    list.innerHTML = "";
    for (const esp of state.espacios) {
      const div = document.createElement("div");
      div.className = "nivel-item";
      let opts = "";
      for (let p = 1; p <= numPlantas; p++) {
        const sel = (esp.planta_preferida || 1) === p ? "selected" : "";
        opts += `<option value="${p}" ${sel}>Planta ${p}</option>`;
      }
      div.innerHTML = `<span>${escapeHtml(esp.tipo)}</span><select data-nivel-esp="${esp.id}">${opts}</select>`;
      list.appendChild(div);
    }
  }

  // === US-10: Resumen ===
  async function cargarResumen() {
    const res = await api(`/api/proyectos/${state.proyectoActivoId}/resumen`);
    const r = res.resumen;

    const alertasEl = $("resumen-alertas");
    alertasEl.innerHTML = "";
    if (!r.alertas.length) {
      alertasEl.innerHTML = '<div class="alert alert-info">Todos los requisitos obligatorios están completos y consistentes. Puede generar el layout 2D.</div>';
    } else {
      for (const a of r.alertas) {
        const div = document.createElement("div");
        div.className = "alert alert-warning";
        div.style.display = "flex";
        div.style.justifyContent = "space-between";
        div.style.alignItems = "center";
        div.style.gap = "0.75rem";
        div.innerHTML = `<span>${escapeHtml(a.mensaje)}</span><button class="btn btn-secondary btn-sm" type="button">Corregir</button>`;
        div.querySelector("button").addEventListener("click", () => activarSeccion(a.seccion));
        alertasEl.appendChild(div);
      }
    }

    const grid = $("resumen-grid");
    const terr = r.terreno;
    const pref = r.preferencias;
    grid.innerHTML = `
      <div class="summary-block">
        <div class="summary-block-head">
          <h4>Terreno</h4>
          <button class="btn btn-outline btn-sm" data-jump="terreno" type="button">Editar</button>
        </div>
        ${
          terr
            ? `<div class="kv-list">
                <div class="kv-row"><span>Frente × Fondo</span><strong>${terr.frente} m × ${terr.fondo} m</strong></div>
                <div class="kv-row"><span>Área total</span><strong>${terr.area_total} m²</strong></div>
                <div class="kv-row"><span>Retiro perimetral</span><strong>${terr.retiro} m</strong></div>
                <div class="kv-row"><span>Área construible/planta</span><strong>${terr.area_construible} m²</strong></div>
                <div class="kv-row"><span>Orientación</span><strong>${terr.orientacion}</strong></div>
              </div>`
            : '<p class="muted small">Sin registrar.</p>'
        }
      </div>
      <div class="summary-block">
        <div class="summary-block-head">
          <h4>Espacios (${r.espacios.total_unidades})</h4>
          <button class="btn btn-outline btn-sm" data-jump="espacios" type="button">Editar</button>
        </div>
        <div class="kv-list">
          <div class="kv-row"><span>Área solicitada total</span><strong>${r.espacios.area_solicitada_total} m²</strong></div>
          <div class="kv-row"><span>Área construible total</span><strong>${r.espacios.area_construible_total} m²</strong></div>
          <div class="kv-row"><span>Ocupación estimada</span><strong>${r.espacios.porcentaje_ocupacion}%</strong></div>
        </div>
      </div>
      <div class="summary-block">
        <div class="summary-block-head">
          <h4>Preferencias</h4>
          <button class="btn btn-outline btn-sm" data-jump="preferencias" type="button">Editar</button>
        </div>
        ${
          pref
            ? `<div class="kv-list">
                <div class="kv-row"><span>Estilo</span><strong>${escapeHtml(pref.estilo)}</strong></div>
                <div class="kv-row"><span>Plantas</span><strong>${pref.numero_plantas}</strong></div>
                <div class="kv-row"><span>Estacionamientos</span><strong>${pref.estacionamientos}</strong></div>
                <div class="kv-row"><span>Previsión ampliación</span><strong>${pref.ampliacion ? "Sí" : "No"}</strong></div>
              </div>`
            : '<p class="muted small">Sin registrar.</p>'
        }
      </div>
    `;
    grid.querySelectorAll("[data-jump]").forEach((btn) => {
      btn.addEventListener("click", () => activarSeccion(btn.dataset.jump));
    });
  }

  // === US-05 / US-06 / US-07 / US-08: Propuesta, Editor 2D, Versiones y Exportación ===
  async function cargarPropuesta(versionIdPreferida = null) {
    showAlert("layout-error", "");
    showAlert("layout-conflict-banner", "");
    const res = await api(`/api/proyectos/${state.proyectoActivoId}/propuesta`);
    state.propuesta = res.propuesta;
    state.versiones = res.versiones || [];

    let sel = null;
    if (versionIdPreferida) {
      sel = state.versiones.find((v) => v.id === versionIdPreferida) || null;
    }
    if (!sel) {
      sel = res.version_activa || state.versiones[state.versiones.length - 1] || null;
    }
    seleccionarVersion(sel);

    // Cargar posible revisión técnica para informar al propietario
    const aud = await api(`/api/proyectos/${state.proyectoActivoId}/auditoria`);
    const rev = aud.ficha.revisiones && aud.ficha.revisiones[0];
    if (rev) {
      const decLabel = rev.decision === "APROBADO" ? "Aprobado" : "Requiere Ajustes";
      const accionHint =
        rev.decision === "REQUIERE_AJUSTES"
          ? " Use «Restaurar» en el historial o «Regenerar alternativa» para crear una nueva versión editable."
          : "";
      showAlert(
        "layout-review-banner",
        `Último dictamen técnico (${rev.arquitecto_nombre}, ${rev.fecha_revision.slice(0, 16).replace("T", " ")}): ${decLabel}. ${rev.comentarios_tecnicos || ""}${accionHint}`
      );
    } else {
      showAlert("layout-review-banner", "");
    }
  }

  function seleccionarVersion(version) {
    state.versionSeleccionada = version;
    state.editDirty = false;
    state.editConflicts = [];
    showAlert("layout-conflict-banner", "");

    const tieneVersion = Boolean(version);
    const esBorrador = tieneVersion && version.estado === "BORRADOR";
    const esAceptada = tieneVersion && version.estado === "ACEPTADA";

    $("btn-regenerar").classList.toggle("hidden", !tieneVersion);
    $("btn-comparar").classList.toggle("hidden", state.versiones.length < 2);
    $("btn-guardar-edicion").classList.add("hidden");
    $("btn-descartar-edicion").classList.add("hidden");
    $("btn-aceptar").classList.toggle("hidden", !esBorrador);
    $("btn-export-pdf").classList.toggle("hidden", !esAceptada);
    $("btn-export-dxf").classList.toggle("hidden", !esAceptada);

    if (!tieneVersion) {
      $("canvas-version-label").textContent = "Sin propuesta generada aún";
      $("floor-switcher").innerHTML = "";
      ownerCanvas.setEditable(false);
      ownerCanvas.setGeometria(null);
      renderHistorialVersiones();
      renderBalance(null);
      return;
    }

    const [stLabel] = formatStatus(version.estado);
    $("canvas-version-label").textContent = `Layout v${version.numero}.0 · ${stLabel}`;
    ownerCanvas.setEditable(esBorrador);
    ownerCanvas.setGeometria(version.geometria, 1);
    renderFloorSwitcher("floor-switcher", version.geometria.numero_plantas || 1, ownerCanvas);
    renderHistorialVersiones();
    renderBalance(version.geometria.balance_areas);
  }

  function renderFloorSwitcher(containerId, numPlantas, canvasInst) {
    const el = $(containerId);
    el.innerHTML = "";
    if (numPlantas <= 1) return;
    for (let p = 1; p <= numPlantas; p++) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = `btn btn-sm ${p === canvasInst.plantaActual ? "btn-primary" : "btn-outline"}`;
      btn.textContent = `Planta ${p}`;
      btn.addEventListener("click", () => {
        canvasInst.setPlanta(p);
        renderFloorSwitcher(containerId, numPlantas, canvasInst);
      });
      el.appendChild(btn);
    }
  }

  function renderHistorialVersiones() {
    const wrap = $("version-history");
    wrap.innerHTML = "";
    if (!state.versiones.length) {
      wrap.innerHTML = '<p class="muted small">Genere la primera versión (v1) para comenzar a iterar.</p>';
      return;
    }
    const lista = [...state.versiones].reverse();
    for (const v of lista) {
      const [lbl, cls] = formatStatus(v.estado);
      const isActive = state.versionSeleccionada && state.versionSeleccionada.id === v.id;
      const div = document.createElement("div");
      div.className = `version-card ${isActive ? "active" : ""}`;
      div.innerHTML = `
        <div class="version-card-top">
          <span>Layout v${v.numero}.0</span>
          <span class="${cls}">${lbl}</span>
        </div>
        <div class="version-card-meta">
          <span>${Number(v.area_obtenida).toFixed(1)} m² obt.</span>
          <button class="btn btn-ghost btn-sm" data-restore="${v.id}" type="button">Restaurar</button>
        </div>
      `;
      div.addEventListener("click", (ev) => {
        if (ev.target.closest("[data-restore]")) return;
        seleccionarVersion(v);
      });
      div.querySelector("[data-restore]").addEventListener("click", async () => {
        try {
          const res = await api(`/api/proyectos/${state.proyectoActivoId}/versiones/${v.id}/restaurar`, {
            method: "POST",
          });
          toast(res.mensaje, "success");
          await cargarPropuesta(res.version.id);
        } catch (err) {
          toast(formatApiError(err), "error");
        }
      });
      wrap.appendChild(div);
    }
  }

  function renderBalance(balance) {
    const kpis = $("balance-summary");
    const tbody = $("balance-tbody");
    if (!balance) {
      kpis.innerHTML = "";
      tbody.innerHTML = '<tr><td colspan="4" class="muted">Sin datos.</td></tr>';
      return;
    }
    kpis.innerHTML = `
      <div class="kpi"><span>Solicitada</span><strong>${balance.total_solicitada.toFixed(1)} m²</strong></div>
      <div class="kpi"><span>Obtenida</span><strong>${balance.total_obtenida.toFixed(1)} m²</strong></div>
    `;
    tbody.innerHTML = "";
    for (const d of balance.detalle || []) {
      const tr = document.createElement("tr");
      const dif = d.diferencia;
      tr.innerHTML = `
        <td>${escapeHtml(d.nombre)}</td>
        <td>${d.area_solicitada.toFixed(1)}</td>
        <td>${d.area_obtenida.toFixed(1)}</td>
        <td>${dif >= 0 ? "+" : ""}${dif.toFixed(1)}</td>
      `;
      tbody.appendChild(tr);
    }
  }

  async function descargarExportacion(proyectoId, formato) {
    try {
      const res = await fetch(`/api/proyectos/${proyectoId}/exportar/${formato.toLowerCase()}`, {
        headers: { Authorization: `Bearer ${state.token}` },
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({ error: "No se pudo exportar." }));
        throw new Error(err.error);
      }
      const disp = res.headers.get("Content-Disposition") || "";
      const match = disp.match(/filename="([^"]+)"/);
      const filename = match ? match[1] : `Artemus.${formato.toLowerCase()}`;
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      toast(`Archivo ${filename} descargado correctamente.`, "success");
    } catch (err) {
      toast(err.message || "Error al exportar.", "error");
    }
  }

  // === Consola del Arquitecto (US-09) ===
  async function cargarBandejaArquitecto() {
    const res = await api("/api/proyectos");
    state.proyectos = res.proyectos || [];
    const list = $("arch-project-list");
    list.innerHTML = "";
    if (!state.proyectos.length) {
      list.innerHTML = '<p class="muted small">No hay propuestas aceptadas pendientes de revisión.</p>';
      $("arch-empty").classList.remove("hidden");
      $("arch-audit-shell").classList.add("hidden");
      return;
    }
    for (const p of state.proyectos) {
      const [lbl, cls] = formatStatus(p.estado);
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = `project-item ${p.id === state.archProyectoId ? "active" : ""}`;
      btn.innerHTML = `
        <div class="project-item-name">${escapeHtml(p.nombre)}</div>
        <div class="project-item-meta">
          <span>${escapeHtml(p.propietario_nombre || "")}</span>
          <span class="${cls}">${lbl}</span>
        </div>
      `;
      btn.addEventListener("click", () => seleccionarProyectoArquitecto(p.id));
      list.appendChild(btn);
    }
    if (state.archProyectoId && state.proyectos.some((p) => p.id === state.archProyectoId)) {
      await seleccionarProyectoArquitecto(state.archProyectoId);
    } else {
      await seleccionarProyectoArquitecto(state.proyectos[0].id);
    }
  }

  async function seleccionarProyectoArquitecto(proyectoId) {
    state.archProyectoId = proyectoId;
    document.querySelectorAll("#arch-project-list .project-item").forEach((el, idx) => {
      el.classList.toggle("active", state.proyectos[idx]?.id === proyectoId);
    });

    const res = await api(`/api/proyectos/${proyectoId}/auditoria`);
    const f = res.ficha;
    state.archFicha = f;

    $("arch-empty").classList.add("hidden");
    $("arch-audit-shell").classList.remove("hidden");
    $("arch-proj-title").textContent = f.proyecto.nombre;
    $("arch-proj-meta").textContent = `Propietario: ${f.proyecto.propietario_nombre} (${f.proyecto.propietario_correo})`;
    const [lbl, cls] = formatStatus(f.proyecto.estado);
    const badge = $("arch-proj-status");
    badge.textContent = lbl;
    badge.className = cls;

    const v = f.version_aceptada;
    $("btn-arch-pdf").disabled = !v;
    $("btn-arch-dxf").disabled = !v;
    if (v) {
      $("arch-version-label").textContent = `Layout v${v.numero}.0 · Aceptada (${v.area_obtenida.toFixed(1)} m²)`;
      archCanvas.setGeometria(v.geometria, 1);
      renderFloorSwitcher("arch-floor-switcher", v.geometria.numero_plantas || 1, archCanvas);
    } else {
      $("arch-version-label").textContent = "Sin versión aceptada";
      archCanvas.setGeometria(null);
    }

    const t = f.terreno;
    const pr = f.preferencias;
    const espHtml = (f.espacios || [])
      .map((e) => `<li>${escapeHtml(e.tipo)} (${e.zona}): ${e.cantidad} × ${e.area_deseada} m²</li>`)
      .join("");
    $("arch-specs").innerHTML = `
      <div><strong>Terreno:</strong> ${t ? `${t.frente}×${t.fondo} m (${t.area_total} m²), Retiro ${t.retiro} m, Orientación ${t.orientacion}` : "N/D"}</div>
      <div><strong>Preferencias:</strong> ${pr ? `${escapeHtml(pr.estilo)}, ${pr.numero_plantas} planta(s), ${pr.estacionamientos} estac., Ampliación: ${pr.ampliacion ? "Sí" : "No"}` : "N/D"}</div>
      <div><strong>Programa de espacios:</strong><ul style="margin:4px 0 0 18px;padding:0">${espHtml}</ul></div>
    `;

    const hist = $("arch-rev-history");
    hist.innerHTML = "";
    if (!f.revisiones.length) {
      hist.innerHTML = '<p class="muted">Aún no se han emitido dictámenes técnicos.</p>';
    } else {
      for (const rev of f.revisiones) {
        const [rl, rc] = formatStatus(rev.decision);
        const item = document.createElement("div");
        item.className = "notif-item";
        item.innerHTML = `
          <div style="display:flex;justify-content:space-between;align-items:center">
            <strong>${escapeHtml(rev.arquitecto_nombre)}</strong>
            <span class="${rc}">${rl}</span>
          </div>
          <div class="muted small">v${rev.version_numero}.0 · ${rev.fecha_revision.slice(0, 16).replace("T", " ")}</div>
          ${rev.comentarios_tecnicos ? `<div style="margin-top:4px">${escapeHtml(rev.comentarios_tecnicos)}</div>` : ""}
        `;
        hist.appendChild(item);
      }
    }

    $("form-revision").reset();
    $("rev-char-count").textContent = "0 caracteres";
    showAlert("rev-error", "");
  }

  function escapeHtml(str) {
    return String(str || "")
      .replaceAll("&", "&amp;")
      .replaceAll("<", "&lt;")
      .replaceAll(">", "&gt;")
      .replaceAll('"', "&quot;");
  }

  // === Enlace de eventos ===
  function setupEvents() {
    // Notificaciones
    $("btn-notif").addEventListener("click", async () => {
      const panel = $("notif-panel");
      panel.classList.toggle("hidden");
      if (!panel.classList.contains("hidden")) {
        await cargarNotificaciones();
      }
    });
    $("btn-close-notif").addEventListener("click", () => $("notif-panel").classList.add("hidden"));

    // Modal nuevo proyecto
    const dlgNew = $("dlg-new-project");
    const abrirNuevoProyecto = () => {
      $("form-new-project").reset();
      showAlert("new-proj-error", "");
      dlgNew.showModal();
    };
    $("btn-new-project").addEventListener("click", abrirNuevoProyecto);
    $("btn-empty-new-project").addEventListener("click", abrirNuevoProyecto);
    $("btn-close-new-project").addEventListener("click", () => dlgNew.close());
    $("btn-cancel-new-project").addEventListener("click", () => dlgNew.close());

    $("form-new-project").addEventListener("submit", async (e) => {
      e.preventDefault();
      showAlert("new-proj-error", "");
      try {
        const res = await api("/api/proyectos", {
          method: "POST",
          body: JSON.stringify({
            nombre: $("new-proj-nombre").value,
            descripcion: $("new-proj-desc").value,
          }),
        });
        dlgNew.close();
        toast("Proyecto creado correctamente.", "success");
        await cargarProyectosPropietario(res.proyecto.id);
        activarSeccion("terreno");
      } catch (err) {
        showAlert("new-proj-error", formatApiError(err));
      }
    });

    $("btn-delete-project").addEventListener("click", async () => {
      if (!state.proyectoActivoId) return;
      if (!window.confirm(`¿Eliminar el proyecto "${state.proyectoActivo.nombre}"?`)) return;
      await api(`/api/proyectos/${state.proyectoActivoId}`, { method: "DELETE" });
      toast("Proyecto eliminado.");
      await cargarProyectosPropietario();
    });

    // Stepper
    document.querySelectorAll(".step-btn").forEach((btn) => {
      btn.addEventListener("click", () => activarSeccion(btn.dataset.section));
    });
    $("btn-go-layout-from-summary").addEventListener("click", () => activarSeccion("layout"));

    // Terreno
    $("terr-frente").addEventListener("input", actualizarHintTerreno);
    $("terr-fondo").addEventListener("input", actualizarHintTerreno);
    $("form-terreno").addEventListener("submit", async (e) => {
      e.preventDefault();
      showAlert("terreno-error", "");
      showAlert("terreno-warnings", "");
      const orient = document.querySelector('input[name="orientacion"]:checked')?.value || "";
      try {
        const res = await api(`/api/proyectos/${state.proyectoActivoId}/terreno`, {
          method: "POST",
          body: JSON.stringify({
            frente: $("terr-frente").value,
            fondo: $("terr-fondo").value,
            area_total: $("terr-area").value,
            retiro: $("terr-retiro").value,
            orientacion: orient,
          }),
        });
        state.terreno = res.terreno;
        $("terreno-buildable-stat").textContent = `Área construible por planta: ${res.terreno.area_construible} m²`;
        showAlert("terreno-warnings", (res.advertencias || []).join(" "));
        toast(res.mensaje, "success");
        await cargarEspacios();
      } catch (err) {
        showAlert("terreno-error", formatApiError(err));
      }
    });

    // Espacios
    $("btn-esp-cancel").addEventListener("click", () => {
      $("form-espacio").reset();
      $("esp-id").value = "";
      $("btn-esp-submit").textContent = "Agregar espacio";
      $("btn-esp-cancel").classList.add("hidden");
    });

    $("form-espacio").addEventListener("submit", async (e) => {
      e.preventDefault();
      showAlert("espacio-error", "");
      const espId = $("esp-id").value;
      const payload = {
        tipo: $("esp-tipo").value,
        zona: $("esp-zona").value,
        cantidad: $("esp-cantidad").value,
        area_deseada: $("esp-area").value,
        planta_preferida: $("esp-planta").value,
      };
      try {
        if (espId) {
          await api(`/api/proyectos/${state.proyectoActivoId}/espacios/${espId}`, {
            method: "PUT",
            body: JSON.stringify(payload),
          });
          toast("Espacio actualizado.", "success");
        } else {
          await api(`/api/proyectos/${state.proyectoActivoId}/espacios`, {
            method: "POST",
            body: JSON.stringify(payload),
          });
          toast("Espacio agregado.", "success");
        }
        $("form-espacio").reset();
        $("esp-id").value = "";
        $("btn-esp-submit").textContent = "Agregar espacio";
        $("btn-esp-cancel").classList.add("hidden");
        await cargarEspacios();
      } catch (err) {
        showAlert("espacio-error", formatApiError(err));
      }
    });

    // Preferencias
    $("pref-plantas").addEventListener("change", renderNivelesPreferencias);
    $("form-preferencias").addEventListener("submit", async (e) => {
      e.preventDefault();
      showAlert("pref-error", "");
      const distrib = {};
      document.querySelectorAll("[data-nivel-esp]").forEach((sel) => {
        distrib[sel.dataset.nivelEsp] = parseInt(sel.value, 10);
      });
      try {
        const res = await api(`/api/proyectos/${state.proyectoActivoId}/preferencias`, {
          method: "POST",
          body: JSON.stringify({
            estilo: $("pref-estilo").value,
            numero_plantas: parseInt($("pref-plantas").value, 10),
            estacionamientos: parseInt($("pref-estac").value, 10),
            ampliacion: $("pref-ampliacion").checked,
            distribucion_niveles: distrib,
          }),
        });
        state.preferencias = res.preferencias;
        toast(res.mensaje, "success");
        await cargarEspacios();
      } catch (err) {
        showAlert("pref-error", formatApiError(err));
      }
    });

    // Layout 2D
    ownerCanvas = new ArtemusCanvas2D($("owner-canvas"), {
      editable: true,
      onChange: (espacios, dirty) => {
        state.editDirty = dirty;
        $("btn-guardar-edicion").classList.toggle("hidden", !dirty);
        $("btn-descartar-edicion").classList.toggle("hidden", !dirty);
        if (dirty && Array.isArray(espacios)) {
          const habitables = espacios.filter((e) => !e.es_circulacion);
          const totalSolic = habitables.reduce((s, e) => s + Number(e.area_solicitada || 0), 0);
          const totalObten = habitables.reduce((s, e) => s + Number(e.area_obtenida || 0), 0);
          renderBalance({
            total_solicitada: totalSolic,
            total_obtenida: totalObten,
            detalle: habitables.map((e) => ({
              nombre: e.nombre,
              area_solicitada: Number(e.area_solicitada || 0),
              area_obtenida: Number(e.area_obtenida || 0),
              diferencia: Number(e.area_obtenida || 0) - Number(e.area_solicitada || 0),
            })),
          });
        }
      },
      onConflicts: (conflicts) => {
        state.editConflicts = conflicts;
        $("btn-guardar-edicion").disabled = conflicts.length > 0;
        if (conflicts.length > 0) {
          showAlert("layout-conflict-banner", `Conflicto espacial: ${conflicts.map((c) => c.mensaje).join(" • ")}`);
        } else {
          showAlert("layout-conflict-banner", "");
        }
      },
      onSelect: (room) => {
        const insp = $("room-inspector");
        if (!room || !ownerCanvas.editable) {
          insp.classList.add("hidden");
          return;
        }
        insp.classList.remove("hidden");
        $("insp-name").textContent = room.nombre;
        $("insp-x").value = room.x;
        $("insp-y").value = room.y;
        $("insp-w").value = room.ancho;
        $("insp-h").value = room.alto;
        $("insp-area").textContent = `${Number(room.area_obtenida).toFixed(2)} m²`;
      },
      onHistoryChange: (canUndo, canRedo) => {
        $("btn-undo").disabled = !canUndo;
        $("btn-redo").disabled = !canRedo;
      },
    });
    archCanvas = new ArtemusCanvas2D($("arch-canvas"), { editable: false });
    cmpCanvasA = new ArtemusCanvas2D($("cmp-canvas-a"), { editable: false });
    cmpCanvasB = new ArtemusCanvas2D($("cmp-canvas-b"), { editable: false });

    // Controles CAD del canvas
    $("btn-undo").addEventListener("click", () => ownerCanvas.undo());
    $("btn-redo").addEventListener("click", () => ownerCanvas.redo());
    const updateZoomBtn = (z) => { $("btn-zoom-reset").textContent = `${Math.round(z * 100)}%`; };
    $("btn-zoom-in").addEventListener("click", () => updateZoomBtn(ownerCanvas.zoomIn()));
    $("btn-zoom-out").addEventListener("click", () => updateZoomBtn(ownerCanvas.zoomOut()));
    $("btn-zoom-reset").addEventListener("click", () => updateZoomBtn(ownerCanvas.resetZoom()));
    $("chk-furniture").addEventListener("change", (e) => ownerCanvas.setShowFurniture(e.target.checked));

    // Inspector numérico del recinto seleccionado
    ["insp-x", "insp-y", "insp-w", "insp-h"].forEach((id) => {
      $(id).addEventListener("change", () => {
        ownerCanvas.updateSelectedRoom({
          x: parseFloat($("insp-x").value),
          y: parseFloat($("insp-y").value),
          ancho: parseFloat($("insp-w").value),
          alto: parseFloat($("insp-h").value),
        });
      });
    });

    // Comparador de versiones (US-06)
    const dlgCompare = $("dlg-compare");
    const renderComparacion = async () => {
      const vaId = $("cmp-sel-a").value;
      const vbId = $("cmp-sel-b").value;
      if (!vaId || !vbId) return;
      const res = await api(`/api/proyectos/${state.proyectoActivoId}/propuesta/comparar?v1=${encodeURIComponent(vaId)}&v2=${encodeURIComponent(vbId)}`);
      cmpCanvasA.setGeometria(res.version_a.geometria, 1);
      cmpCanvasB.setGeometria(res.version_b.geometria, 1);
      const cmp = res.comparacion;
      const signo = cmp.delta_total >= 0 ? "+" : "";
      $("cmp-summary-badge").textContent = `Diferencia total: ${signo}${cmp.delta_total.toFixed(2)} m²`;
      const tbody = $("cmp-tbody");
      tbody.innerHTML = "";
      for (const f of cmp.filas) {
        const tr = document.createElement("tr");
        const ds = f.delta >= 0 ? "+" : "";
        tr.innerHTML = `<td>${escapeHtml(f.nombre)}</td><td>${f.area_a.toFixed(2)}</td><td>${f.area_b.toFixed(2)}</td><td><strong>${ds}${f.delta.toFixed(2)}</strong></td>`;
        tbody.appendChild(tr);
      }
    };
    $("btn-comparar").addEventListener("click", async () => {
      if (state.versiones.length < 2) return;
      const opts = state.versiones
        .map((v) => `<option value="${v.id}">Layout v${v.numero}.0 (${v.estado})</option>`)
        .join("");
      $("cmp-sel-a").innerHTML = opts;
      $("cmp-sel-b").innerHTML = opts;
      $("cmp-sel-a").value = state.versiones[0].id;
      $("cmp-sel-b").value = state.versiones[state.versiones.length - 1].id;
      dlgCompare.showModal();
      await renderComparacion();
    });
    $("cmp-sel-a").addEventListener("change", renderComparacion);
    $("cmp-sel-b").addEventListener("change", renderComparacion);
    $("btn-close-compare").addEventListener("click", () => dlgCompare.close());

    $("btn-generar").addEventListener("click", async () => {
      showAlert("layout-error", "");
      try {
        const res = await api(`/api/proyectos/${state.proyectoActivoId}/propuesta/generar`, { method: "POST" });
        toast(res.mensaje, "success");
        await cargarProyectosPropietario(state.proyectoActivoId);
        await cargarPropuesta(res.version.id);
      } catch (err) {
        showAlert("layout-error", formatApiError(err));
      }
    });

    $("btn-regenerar").addEventListener("click", async () => {
      showAlert("layout-error", "");
      try {
        const res = await api(`/api/proyectos/${state.proyectoActivoId}/propuesta/regenerar`, { method: "POST" });
        toast(res.mensaje, "success");
        await cargarPropuesta(res.version.id);
      } catch (err) {
        showAlert("layout-error", formatApiError(err));
      }
    });

    $("btn-guardar-edicion").addEventListener("click", async () => {
      if (!state.versionSeleccionada) return;
      showAlert("layout-error", "");
      try {
        const res = await api(
          `/api/proyectos/${state.proyectoActivoId}/versiones/${state.versionSeleccionada.id}/editar`,
          {
            method: "POST",
            body: JSON.stringify({ espacios: ownerCanvas.getEspacios() }),
          }
        );
        toast(res.mensaje, "success");
        await cargarPropuesta(res.version.id);
      } catch (err) {
        showAlert("layout-error", formatApiError(err));
      }
    });

    $("btn-descartar-edicion").addEventListener("click", () => {
      if (state.versionSeleccionada) {
        seleccionarVersion(state.versionSeleccionada);
      }
    });

    // Aceptar propuesta (US-07) con modal de confirmación explícita
    const dlgAccept = $("dlg-accept");
    $("btn-aceptar").addEventListener("click", () => {
      if (state.editDirty) {
        toast("Guarde o descarte sus cambios manuales antes de aceptar la versión.", "error");
        return;
      }
      dlgAccept.showModal();
    });
    $("btn-close-accept").addEventListener("click", () => dlgAccept.close());
    $("btn-cancel-accept").addEventListener("click", () => dlgAccept.close());
    $("btn-confirm-accept").addEventListener("click", async () => {
      if (!state.versionSeleccionada) return;
      try {
        const res = await api(
          `/api/proyectos/${state.proyectoActivoId}/versiones/${state.versionSeleccionada.id}/aceptar`,
          {
            method: "POST",
            body: JSON.stringify({ confirmado: true }),
          }
        );
        dlgAccept.close();
        toast(res.mensaje, "success");
        await cargarProyectosPropietario(state.proyectoActivoId);
        await cargarPropuesta(res.version.id);
      } catch (err) {
        dlgAccept.close();
        showAlert("layout-error", formatApiError(err));
      }
    });

    // Exportar PDF / DXF (US-08)
    $("btn-export-pdf").addEventListener("click", () => descargarExportacion(state.proyectoActivoId, "PDF"));
    $("btn-export-dxf").addEventListener("click", () => descargarExportacion(state.proyectoActivoId, "DXF"));

    // Consola Arquitecto (US-09)
    $("btn-arch-refresh").addEventListener("click", cargarBandejaArquitecto);
    $("btn-arch-pdf").addEventListener("click", () => descargarExportacion(state.archProyectoId, "PDF"));
    $("btn-arch-dxf").addEventListener("click", () => descargarExportacion(state.archProyectoId, "DXF"));

    $("rev-comentarios").addEventListener("input", () => {
      const len = $("rev-comentarios").value.trim().length;
      $("rev-char-count").textContent = `${len} caracteres`;
    });

    $("form-revision").addEventListener("submit", async (e) => {
      e.preventDefault();
      showAlert("rev-error", "");
      const decision = document.querySelector('input[name="decision"]:checked')?.value || "";
      const comentarios = $("rev-comentarios").value;
      try {
        const res = await api(`/api/proyectos/${state.archProyectoId}/revision`, {
          method: "POST",
          body: JSON.stringify({
            decision,
            comentarios_tecnicos: comentarios,
            version_id: state.archFicha?.version_aceptada?.id,
          }),
        });
        toast(res.mensaje, "success");
        await cargarBandejaArquitecto();
      } catch (err) {
        showAlert("rev-error", formatApiError(err));
      }
    });
  }

  async function init() {
    setupAuth();
    setupEvents();

    if (state.token) {
      try {
        const res = await api("/api/auth/me");
        state.usuario = res.usuario;
        renderShell();
        if (state.usuario.rol === "PROPIETARIO") {
          await cargarNotificaciones();
          await cargarProyectosPropietario();
        } else {
          await cargarBandejaArquitecto();
        }
        return;
      } catch (_) {
        limpiarSesion();
      }
    }
    renderShell();
  }

  document.addEventListener("DOMContentLoaded", init);
})();
