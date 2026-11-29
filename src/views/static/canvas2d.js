/**
 * Renderizador e interfaz interactiva Canvas 2D tipo CAD para Artemus App (US-05 / US-06).
 * Incluye renderizado HiDPI, zoom, deshacer/rehacer, ajuste a bordes con guías,
 * edición por teclado/numérica, mobiliario arquitectónico esquemático, zona de
 * ampliación futura, estacionamientos y detección en tiempo real de colisiones.
 */
(function (global) {
  const ZONE_COLORS = {
    social: { fill: "#fef3c7", stroke: "#b45309" },
    privada: { fill: "#e0e7ff", stroke: "#4338ca" },
    servicio: { fill: "#ccfbf1", stroke: "#0f766e" },
    circulacion: { fill: "#e2e8f0", stroke: "#475569" },
  };

  const EPS = 0.005;

  function round2(v) {
    return Math.round(v * 100) / 100;
  }

  function snap(v, step = 0.25) {
    return round2(Math.round(v / step) * step);
  }

  function cloneRooms(list) {
    return list.map((r) => ({ ...r }));
  }

  class ArtemusCanvas2D {
    constructor(canvas, options = {}) {
      this.canvas = canvas;
      this.ctx = canvas.getContext("2d");
      this.logicalWidth = canvas.width;
      this.logicalHeight = canvas.height;
      this._setupHiDPI();

      this.editable = Boolean(options.editable);
      this.showFurniture = options.showFurniture !== false;
      this.onChange = options.onChange || (() => {});
      this.onConflicts = options.onConflicts || (() => {});
      this.onSelect = options.onSelect || (() => {});
      this.onHistoryChange = options.onHistoryChange || (() => {});

      this.geometria = null;
      this.espacios = [];
      this.plantaActual = 1;
      this.selectedId = null;
      this.dragMode = null;
      this.dragOffset = { x: 0, y: 0 };
      this.dirty = false;
      this.conflictIds = new Set();
      this.snapGuides = []; // { axis: "x"|"y", value: number }

      this.zoom = 1.0;
      this.scale = 30;
      this.originX = 70;
      this.originY = 60;

      this._undoStack = [];
      this._redoStack = [];
      this._snapshotBeforeDrag = null;

      if (this.editable) {
        this._bindEvents();
      }
      this.render();
    }

    _setupHiDPI() {
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      this.dpr = dpr;
      this.canvas.width = Math.round(this.logicalWidth * dpr);
      this.canvas.height = Math.round(this.logicalHeight * dpr);
      this.canvas.style.width = `${this.logicalWidth}px`;
      this.canvas.style.maxWidth = "100%";
      this.canvas.style.height = "auto";
    }

    setEditable(flag) {
      this.editable = Boolean(flag);
      if (!this.editable) {
        this.selectedId = null;
        this.dragMode = null;
        this.onSelect(null);
      }
      this.render();
    }

    setShowFurniture(flag) {
      this.showFurniture = Boolean(flag);
      this.render();
    }

    setZoom(factor) {
      this.zoom = Math.max(0.75, Math.min(2.2, round2(factor)));
      this.render();
      return this.zoom;
    }

    zoomIn() { return this.setZoom(this.zoom + 0.15); }
    zoomOut() { return this.setZoom(this.zoom - 0.15); }
    resetZoom() { return this.setZoom(1.0); }

    setGeometria(geometria, planta = 1) {
      this.geometria = geometria ? JSON.parse(JSON.stringify(geometria)) : null;
      this.espacios = this.geometria ? cloneRooms(this.geometria.espacios) : [];
      this.plantaActual = planta;
      this.selectedId = null;
      this.dirty = false;
      this.snapGuides = [];
      this._undoStack = [];
      this._redoStack = [];
      this.onSelect(null);
      this.onHistoryChange(false, false);
      this._recomputeConflicts();
      this.render();
    }

    setPlanta(planta) {
      this.plantaActual = planta;
      this.selectedId = null;
      this.onSelect(null);
      this.render();
    }

    getEspacios() {
      return cloneRooms(this.espacios);
    }

    getSelectedRoom() {
      if (!this.selectedId) return null;
      const r = this.espacios.find((e) => e.id === this.selectedId);
      return r ? { ...r } : null;
    }

    _pushUndo(snapshot) {
      this._undoStack.push(cloneRooms(snapshot));
      if (this._undoStack.length > 40) this._undoStack.shift();
      this._redoStack = [];
      this.onHistoryChange(this._undoStack.length > 0, false);
    }

    undo() {
      if (!this._undoStack.length) return false;
      this._redoStack.push(cloneRooms(this.espacios));
      this.espacios = this._undoStack.pop();
      this.dirty = this._undoStack.length > 0;
      this._recomputeConflicts();
      this.onChange(this.getEspacios(), this.dirty);
      this.onSelect(this.getSelectedRoom());
      this.onHistoryChange(this._undoStack.length > 0, this._redoStack.length > 0);
      this.render();
      return true;
    }

    redo() {
      if (!this._redoStack.length) return false;
      this._undoStack.push(cloneRooms(this.espacios));
      this.espacios = this._redoStack.pop();
      this.dirty = true;
      this._recomputeConflicts();
      this.onChange(this.getEspacios(), this.dirty);
      this.onSelect(this.getSelectedRoom());
      this.onHistoryChange(this._undoStack.length > 0, this._redoStack.length > 0);
      this.render();
      return true;
    }

    updateSelectedRoom(patch) {
      if (!this.editable || !this.selectedId) return;
      const room = this.espacios.find((r) => r.id === this.selectedId);
      if (!room) return;
      this._pushUndo(this.espacios);
      if (patch.x !== undefined && Number.isFinite(patch.x)) room.x = round2(patch.x);
      if (patch.y !== undefined && Number.isFinite(patch.y)) room.y = round2(patch.y);
      if (patch.ancho !== undefined && Number.isFinite(patch.ancho)) room.ancho = Math.max(0.5, round2(patch.ancho));
      if (patch.alto !== undefined && Number.isFinite(patch.alto)) room.alto = Math.max(0.5, round2(patch.alto));
      room.area_obtenida = round2(room.ancho * room.alto);
      this.dirty = true;
      this._recomputeConflicts();
      this.onChange(this.getEspacios(), this.dirty);
      this.onSelect({ ...room });
      this.render();
    }

    _computeConflicts() {
      if (!this.geometria) return [];
      const { frente, fondo, retiro } = this.geometria.terreno;
      const conflicts = [];
      const minX = retiro;
      const minY = retiro;
      const maxX = frente - retiro;
      const maxY = fondo - retiro;

      for (const r of this.espacios) {
        if (r.ancho < 0.5 || r.alto < 0.5) {
          conflicts.push({
            espacio_id: r.id,
            mensaje: `'${r.nombre}' tiene dimensiones menores al mínimo permitido (0.5 m).`,
          });
        }
        if (
          r.x < minX - EPS ||
          r.y < minY - EPS ||
          r.x + r.ancho > maxX + EPS ||
          r.y + r.alto > maxY + EPS
        ) {
          conflicts.push({
            espacio_id: r.id,
            mensaje: `'${r.nombre}' excede los límites construibles del terreno (retiro ${retiro.toFixed(2)} m).`,
          });
        }
      }

      for (let i = 0; i < this.espacios.length; i++) {
        const a = this.espacios[i];
        for (let j = i + 1; j < this.espacios.length; j++) {
          const b = this.espacios[j];
          if ((a.planta || 1) !== (b.planta || 1)) continue;
          const ox = Math.min(a.x + a.ancho, b.x + b.ancho) - Math.max(a.x, b.x);
          const oy = Math.min(a.y + a.alto, b.y + b.alto) - Math.max(a.y, b.y);
          if (ox > EPS && oy > EPS) {
            conflicts.push({
              espacio_id: a.id,
              otro_espacio_id: b.id,
              mensaje: `Colisión entre '${a.nombre}' y '${b.nombre}' en Planta ${a.planta || 1}.`,
            });
          }
        }
      }
      return conflicts;
    }

    _recomputeConflicts() {
      const list = this._computeConflicts();
      this.conflictIds = new Set();
      for (const c of list) {
        if (c.espacio_id) this.conflictIds.add(c.espacio_id);
        if (c.otro_espacio_id) this.conflictIds.add(c.otro_espacio_id);
      }
      this.onConflicts(list);
      return list;
    }

    _toPx(mx, my) {
      return {
        px: this.originX + mx * this.scale,
        py: this.originY + my * this.scale,
      };
    }

    _toWorld(px, py) {
      return {
        x: (px - this.originX) / this.scale,
        y: (py - this.originY) / this.scale,
      };
    }

    _getCanvasPoint(ev) {
      const rect = this.canvas.getBoundingClientRect();
      const scaleX = this.logicalWidth / rect.width;
      const scaleY = this.logicalHeight / rect.height;
      return {
        px: (ev.clientX - rect.left) * scaleX,
        py: (ev.clientY - rect.top) * scaleY,
      };
    }

    _applyEdgeSnap(room, candX, candY) {
      const { frente, fondo, retiro } = this.geometria.terreno;
      const tol = 0.22;
      const guides = [];
      const xTargets = [retiro, frente - retiro];
      const yTargets = [retiro, fondo - retiro];

      for (const other of this.espacios) {
        if (other.id === room.id || (other.planta || 1) !== (room.planta || 1)) continue;
        xTargets.push(other.x, round2(other.x + other.ancho));
        yTargets.push(other.y, round2(other.y + other.alto));
      }

      let sx = snap(candX);
      for (const tx of xTargets) {
        if (Math.abs(candX - tx) <= tol) {
          sx = tx;
          guides.push({ axis: "x", value: tx });
          break;
        }
        if (Math.abs(candX + room.ancho - tx) <= tol) {
          sx = round2(tx - room.ancho);
          guides.push({ axis: "x", value: tx });
          break;
        }
      }

      let sy = snap(candY);
      for (const ty of yTargets) {
        if (Math.abs(candY - ty) <= tol) {
          sy = ty;
          guides.push({ axis: "y", value: ty });
          break;
        }
        if (Math.abs(candY + room.alto - ty) <= tol) {
          sy = round2(ty - room.alto);
          guides.push({ axis: "y", value: ty });
          break;
        }
      }

      this.snapGuides = guides;
      return { x: sx, y: sy };
    }

    _bindEvents() {
      this.canvas.setAttribute("tabindex", "0");

      this.canvas.addEventListener("pointerdown", (ev) => {
        if (!this.editable || !this.geometria) return;
        this.canvas.focus({ preventScroll: true });
        const { px, py } = this._getCanvasPoint(ev);
        const w = this._toWorld(px, py);
        const rooms = this.espacios.filter((e) => (e.planta || 1) === this.plantaActual);

        if (this.selectedId) {
          const sel = rooms.find((r) => r.id === this.selectedId);
          if (sel) {
            const br = this._toPx(sel.x + sel.ancho, sel.y + sel.alto);
            if (Math.hypot(px - br.px, py - br.py) <= 13) {
              this.dragMode = "resize";
              this._snapshotBeforeDrag = cloneRooms(this.espacios);
              this.canvas.setPointerCapture(ev.pointerId);
              return;
            }
          }
        }

        for (let i = rooms.length - 1; i >= 0; i--) {
          const r = rooms[i];
          if (w.x >= r.x && w.x <= r.x + r.ancho && w.y >= r.y && w.y <= r.y + r.alto) {
            this.selectedId = r.id;
            const br = this._toPx(r.x + r.ancho, r.y + r.alto);
            this._snapshotBeforeDrag = cloneRooms(this.espacios);
            if (Math.hypot(px - br.px, py - br.py) <= 13) {
              this.dragMode = "resize";
            } else {
              this.dragMode = "move";
              this.dragOffset = { x: w.x - r.x, y: w.y - r.y };
            }
            this.canvas.setPointerCapture(ev.pointerId);
            this.onSelect({ ...r });
            this.render();
            return;
          }
        }

        this.selectedId = null;
        this.onSelect(null);
        this.render();
      });

      this.canvas.addEventListener("pointermove", (ev) => {
        if (!this.editable || !this.dragMode || !this.selectedId) return;
        const { px, py } = this._getCanvasPoint(ev);
        const w = this._toWorld(px, py);
        const room = this.espacios.find((r) => r.id === this.selectedId);
        if (!room) return;

        if (this.dragMode === "move") {
          const snapped = this._applyEdgeSnap(room, w.x - this.dragOffset.x, w.y - this.dragOffset.y);
          room.x = snapped.x;
          room.y = snapped.y;
        } else if (this.dragMode === "resize") {
          this.snapGuides = [];
          room.ancho = Math.max(0.75, snap(w.x - room.x));
          room.alto = Math.max(0.75, snap(w.y - room.y));
          room.area_obtenida = round2(room.ancho * room.alto);
        }
        this.dirty = true;
        this._recomputeConflicts();
        this.onChange(this.getEspacios(), this.dirty);
        this.onSelect({ ...room });
        this.render();
      });

      const endDrag = (ev) => {
        if (this.dragMode) {
          this.dragMode = null;
          this.snapGuides = [];
          if (
            this._snapshotBeforeDrag &&
            JSON.stringify(this._snapshotBeforeDrag) !== JSON.stringify(this.espacios)
          ) {
            this._pushUndo(this._snapshotBeforeDrag);
          }
          this._snapshotBeforeDrag = null;
          try { this.canvas.releasePointerCapture(ev.pointerId); } catch (_) {}
          this.render();
        }
      };
      this.canvas.addEventListener("pointerup", endDrag);
      this.canvas.addEventListener("pointercancel", endDrag);

      this.canvas.addEventListener("keydown", (ev) => {
        if (!this.editable || !this.geometria) return;
        if ((ev.ctrlKey || ev.metaKey) && ev.key.toLowerCase() === "z") {
          ev.preventDefault();
          if (ev.shiftKey) this.redo();
          else this.undo();
          return;
        }
        if ((ev.ctrlKey || ev.metaKey) && ev.key.toLowerCase() === "y") {
          ev.preventDefault();
          this.redo();
          return;
        }
        if (!this.selectedId) return;
        const deltas = {
          ArrowLeft: [-0.25, 0],
          ArrowRight: [0.25, 0],
          ArrowUp: [0, -0.25],
          ArrowDown: [0, 0.25],
        };
        const d = deltas[ev.key];
        if (d) {
          ev.preventDefault();
          const room = this.espacios.find((r) => r.id === this.selectedId);
          if (room) {
            this.updateSelectedRoom({ x: round2(room.x + d[0]), y: round2(room.y + d[1]) });
          }
        }
      });
    }

    render() {
      const ctx = this.ctx;
      const cw = this.logicalWidth;
      const ch = this.logicalHeight;

      ctx.save();
      ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
      ctx.clearRect(0, 0, cw, ch);
      ctx.fillStyle = "#fbfcfd";
      ctx.fillRect(0, 0, cw, ch);

      if (!this.geometria) {
        ctx.fillStyle = "#64748b";
        ctx.font = "600 15px system-ui, sans-serif";
        ctx.textAlign = "center";
        ctx.fillText(
          "Haga clic en «Generar propuesta 2D» para calcular y visualizar el plano.",
          cw / 2,
          ch / 2
        );
        ctx.restore();
        return;
      }

      const { frente, fondo, retiro, orientacion } = this.geometria.terreno;
      const padLeft = 72;
      const padRight = 92;
      const padTop = 58;
      const padBottom = 68;
      const availW = cw - padLeft - padRight;
      const availH = ch - padTop - padBottom;
      const baseScale = Math.min(availW / Math.max(frente, 1), availH / Math.max(fondo, 1));
      this.scale = baseScale * this.zoom;
      const planW = frente * this.scale;
      const planH = fondo * this.scale;
      this.originX = padLeft + (availW - planW) / 2;
      this.originY = padTop + (availH - planH) / 2;

      // Cuadrícula métrica
      ctx.save();
      ctx.strokeStyle = "#eef2f6";
      ctx.lineWidth = 1;
      for (let mx = 0; mx <= frente; mx += 1) {
        const { px } = this._toPx(mx, 0);
        ctx.beginPath();
        ctx.moveTo(px, this.originY);
        ctx.lineTo(px, this.originY + planH);
        ctx.stroke();
      }
      for (let my = 0; my <= fondo; my += 1) {
        const { py } = this._toPx(0, my);
        ctx.beginPath();
        ctx.moveTo(this.originX, py);
        ctx.lineTo(this.originX + planW, py);
        ctx.stroke();
      }
      ctx.restore();

      // Perímetro del terreno
      ctx.save();
      ctx.strokeStyle = "#0f172a";
      ctx.lineWidth = 2.4;
      ctx.strokeRect(this.originX, this.originY, planW, planH);

      if (retiro > 0) {
        ctx.setLineDash([6, 4]);
        ctx.strokeStyle = "#64748b";
        ctx.lineWidth = 1.2;
        const pRet = this._toPx(retiro, retiro);
        ctx.strokeRect(pRet.px, pRet.py, (frente - 2 * retiro) * this.scale, (fondo - 2 * retiro) * this.scale);
      }
      ctx.restore();

      // Zona de ampliación futura y estacionamientos (Planta 1)
      if (this.plantaActual === 1) {
        this._drawExpansionAndParking();
      }

      // Fachada y cotas
      ctx.fillStyle = "#334155";
      ctx.font = "700 11px system-ui, sans-serif";
      ctx.textAlign = "center";
      ctx.fillText(`FACHADA FRONTAL (${orientacion})`, this.originX + planW / 2, this.originY - 30);

      this._drawDimension(
        this.originX,
        this.originY - 14,
        this.originX + planW,
        this.originY - 14,
        `${frente.toFixed(2)} m`
      );
      this._drawDimensionVertical(
        this.originX - 18,
        this.originY,
        this.originX - 18,
        this.originY + planH,
        `${fondo.toFixed(2)} m`
      );

      // Espacios de la planta actual
      const rooms = this.espacios.filter((e) => (e.planta || 1) === this.plantaActual);
      for (const r of rooms) {
        const pos = this._toPx(r.x, r.y);
        const rw = r.ancho * this.scale;
        const rh = r.alto * this.scale;
        const hasConflict = this.conflictIds.has(r.id);
        const isSelected = this.editable && this.selectedId === r.id;
        const palette = ZONE_COLORS[r.zona] || ZONE_COLORS.circulacion;

        ctx.save();
        ctx.fillStyle = hasConflict ? "rgba(254, 202, 202, 0.85)" : palette.fill;
        ctx.fillRect(pos.px, pos.py, rw, rh);

        if (this.showFurniture && !hasConflict) {
          this._drawRoomSymbol(r, pos.px, pos.py, rw, rh);
        }

        ctx.strokeStyle = hasConflict ? "#dc2626" : isSelected ? "#1d4ed8" : "#0f172a";
        ctx.lineWidth = hasConflict ? 3 : isSelected ? 2.6 : 2;
        if (hasConflict) ctx.setLineDash([5, 3]);
        ctx.strokeRect(pos.px, pos.py, rw, rh);
        ctx.restore();

        // Etiquetas
        ctx.save();
        ctx.beginPath();
        ctx.rect(pos.px + 2, pos.py + 2, Math.max(0, rw - 4), Math.max(0, rh - 4));
        ctx.clip();
        ctx.fillStyle = hasConflict ? "#991b1b" : "#0f172a";
        ctx.font = `700 ${rw < 75 ? 10 : 11.5}px system-ui, sans-serif`;
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        const cx = pos.px + rw / 2;
        const cy = pos.py + rh / 2;
        ctx.fillText(r.nombre, cx, rh > 38 ? cy - 7 : cy);
        if (rh > 36) {
          ctx.fillStyle = hasConflict ? "#b91c1c" : "#334155";
          ctx.font = "500 10px system-ui, sans-serif";
          ctx.fillText(`${r.ancho.toFixed(1)}×${r.alto.toFixed(1)}m (${r.area_obtenida.toFixed(1)} m²)`, cx, cy + 9);
        }
        ctx.restore();

        if (isSelected) {
          ctx.save();
          ctx.fillStyle = "#1d4ed8";
          ctx.strokeStyle = "#ffffff";
          ctx.lineWidth = 2;
          ctx.fillRect(pos.px + rw - 6, pos.py + rh - 6, 12, 12);
          ctx.strokeRect(pos.px + rw - 6, pos.py + rh - 6, 12, 12);
          ctx.restore();
        }
      }

      // Guías de alineación activas al arrastrar
      if (this.snapGuides.length) {
        ctx.save();
        ctx.strokeStyle = "#06b6d4";
        ctx.lineWidth = 1.2;
        ctx.setLineDash([4, 3]);
        for (const g of this.snapGuides) {
          ctx.beginPath();
          if (g.axis === "x") {
            const { px } = this._toPx(g.value, 0);
            ctx.moveTo(px, this.originY);
            ctx.lineTo(px, this.originY + planH);
          } else {
            const { py } = this._toPx(0, g.value);
            ctx.moveTo(this.originX, py);
            ctx.lineTo(this.originX + planW, py);
          }
          ctx.stroke();
        }
        ctx.restore();
      }

      if (!this.dirty) {
        this._drawDoorsAndWindows();
      }

      this._drawCompass(cw - 46, 54, orientacion);
      this._drawScaleBar(24, ch - 28, frente);
      ctx.restore();
    }

    _drawExpansionAndParking() {
      const ctx = this.ctx;
      const za = this.geometria.zona_ampliacion;
      if (za) {
        const p = this._toPx(za.x, za.y);
        const w = za.ancho * this.scale;
        const h = za.alto * this.scale;
        ctx.save();
        ctx.fillStyle = "rgba(187, 247, 208, 0.35)";
        ctx.strokeStyle = "#15803d";
        ctx.lineWidth = 1.3;
        ctx.setLineDash([6, 4]);
        ctx.fillRect(p.px, p.py, w, h);
        ctx.strokeRect(p.px, p.py, w, h);
        ctx.fillStyle = "#166534";
        ctx.font = "600 10px system-ui, sans-serif";
        ctx.textAlign = "center";
        ctx.fillText(`Ampliación futura (${za.area.toFixed(1)} m²)`, p.px + w / 2, p.py + h / 2);
        ctx.restore();
      }

      for (const bay of this.geometria.estacionamientos_geom || []) {
        const p = this._toPx(bay.x, bay.y);
        const w = bay.ancho * this.scale;
        const h = bay.alto * this.scale;
        ctx.save();
        ctx.fillStyle = "rgba(226, 232, 240, 0.55)";
        ctx.strokeStyle = "#475569";
        ctx.lineWidth = 1.2;
        ctx.setLineDash([4, 3]);
        ctx.fillRect(p.px, p.py, w, h);
        ctx.strokeRect(p.px, p.py, w, h);
        ctx.setLineDash([]);
        // Silueta esquemática de vehículo
        if (w > 28 && h > 36) {
          ctx.strokeStyle = "rgba(71, 85, 105, 0.55)";
          ctx.strokeRect(p.px + w * 0.2, p.py + h * 0.16, w * 0.6, h * 0.68);
        }
        ctx.fillStyle = "#334155";
        ctx.font = "600 9.5px system-ui, sans-serif";
        ctx.textAlign = "center";
        ctx.fillText(bay.etiqueta, p.px + w / 2, p.py + h / 2);
        ctx.restore();
      }
    }

    _drawRoomSymbol(room, px, py, rw, rh) {
      const ctx = this.ctx;
      const tipo = (room.tipo || room.nombre || "").toLowerCase();
      ctx.save();
      ctx.strokeStyle = "rgba(15, 23, 42, 0.22)";
      ctx.lineWidth = 1;

      if (tipo.includes("escalera")) {
        const steps = Math.max(5, Math.floor(rh / 12));
        for (let i = 1; i < steps; i++) {
          const sy = py + (i * rh) / steps;
          ctx.beginPath();
          ctx.moveTo(px + 2, sy);
          ctx.lineTo(px + rw - 2, sy);
          ctx.stroke();
        }
      } else if (tipo.includes("dormitorio") && rw > 45 && rh > 45) {
        // Cama esquemática en esquina superior
        const bw = Math.min(rw * 0.42, 42);
        const bh = Math.min(rh * 0.38, 48);
        ctx.strokeRect(px + 6, py + 6, bw, bh);
        ctx.strokeRect(px + 9, py + 9, bw * 0.38, 7);
        ctx.strokeRect(px + 6 + bw * 0.52, py + 9, bw * 0.38, 7);
      } else if (tipo.includes("cocina") && rw > 40 && rh > 35) {
        // Encimera + quemadores
        ctx.strokeRect(px + 4, py + 4, rw - 8, 12);
        ctx.beginPath();
        ctx.arc(px + 14, py + 10, 3, 0, Math.PI * 2);
        ctx.arc(px + 24, py + 10, 3, 0, Math.PI * 2);
        ctx.stroke();
      } else if ((tipo.includes("baño") || tipo.includes("bano")) && rw > 32 && rh > 32) {
        // Ducha + inodoro esquemático
        ctx.strokeRect(px + 4, py + 4, Math.min(20, rw * 0.35), Math.min(20, rh * 0.35));
        ctx.beginPath();
        ctx.ellipse(px + rw - 12, py + rh - 12, 5, 7, 0, 0, Math.PI * 2);
        ctx.stroke();
      } else if ((tipo.includes("sala") || tipo.includes("comedor")) && rw > 60 && rh > 50) {
        // Mesa o sofá discreto en esquina inferior
        ctx.strokeRect(px + 8, py + rh - 18, Math.min(44, rw * 0.4), 10);
      }
      ctx.restore();
    }

    _drawDoorsAndWindows() {
      const ctx = this.ctx;
      const puertas = (this.geometria.puertas || []).filter((p) => (p.planta || 1) === this.plantaActual);
      const ventanas = (this.geometria.ventanas || []).filter((v) => (v.planta || 1) === this.plantaActual);

      for (const p of puertas) {
        const pt = this._toPx(p.x, p.y);
        const w = p.ancho * this.scale;
        ctx.save();
        ctx.strokeStyle = p.principal ? "#b45309" : "#d97706";
        ctx.lineWidth = p.principal ? 3.2 : 2.4;
        ctx.beginPath();
        if (p.orientacion === "horizontal") {
          ctx.moveTo(pt.px, pt.py);
          ctx.lineTo(pt.px + w, pt.py);
          ctx.stroke();
          ctx.lineWidth = 1;
          ctx.setLineDash([3, 3]);
          ctx.beginPath();
          ctx.arc(pt.px, pt.py, w, 0, Math.PI / 2);
          ctx.stroke();
        } else {
          ctx.moveTo(pt.px, pt.py);
          ctx.lineTo(pt.px, pt.py + w);
          ctx.stroke();
          ctx.lineWidth = 1;
          ctx.setLineDash([3, 3]);
          ctx.beginPath();
          ctx.arc(pt.px, pt.py, w, Math.PI / 2, Math.PI);
          ctx.stroke();
        }
        ctx.restore();
      }

      for (const v of ventanas) {
        const vt = this._toPx(v.x, v.y);
        const w = v.ancho * this.scale;
        ctx.save();
        ctx.strokeStyle = "#0891b2";
        ctx.lineWidth = 2.5;
        ctx.beginPath();
        if (v.orientacion === "horizontal") {
          ctx.moveTo(vt.px, vt.py - 2);
          ctx.lineTo(vt.px + w, vt.py - 2);
          ctx.moveTo(vt.px, vt.py + 2);
          ctx.lineTo(vt.px + w, vt.py + 2);
        } else {
          ctx.moveTo(vt.px - 2, vt.py);
          ctx.lineTo(vt.px - 2, vt.py + w);
          ctx.moveTo(vt.px + 2, vt.py);
          ctx.lineTo(vt.px + 2, vt.py + w);
        }
        ctx.stroke();
        ctx.restore();
      }
    }

    _drawDimension(x1, y1, x2, y2, label) {
      const ctx = this.ctx;
      ctx.save();
      ctx.strokeStyle = "#b91c1c";
      ctx.fillStyle = "#b91c1c";
      ctx.lineWidth = 1.1;
      ctx.beginPath();
      ctx.moveTo(x1, y1);
      ctx.lineTo(x2, y2);
      ctx.moveTo(x1, y1 - 5);
      ctx.lineTo(x1, y1 + 5);
      ctx.moveTo(x2, y2 - 5);
      ctx.lineTo(x2, y2 + 5);
      ctx.stroke();
      ctx.font = "700 11px system-ui, sans-serif";
      ctx.textAlign = "center";
      ctx.fillText(label, (x1 + x2) / 2, y1 - 4);
      ctx.restore();
    }

    _drawDimensionVertical(x1, y1, x2, y2, label) {
      const ctx = this.ctx;
      ctx.save();
      ctx.strokeStyle = "#b91c1c";
      ctx.fillStyle = "#b91c1c";
      ctx.lineWidth = 1.1;
      ctx.beginPath();
      ctx.moveTo(x1, y1);
      ctx.lineTo(x2, y2);
      ctx.moveTo(x1 - 5, y1);
      ctx.lineTo(x1 + 5, y1);
      ctx.moveTo(x2 - 5, y2);
      ctx.lineTo(x2 + 5, y2);
      ctx.stroke();
      ctx.translate(x1 - 12, (y1 + y2) / 2);
      ctx.rotate(-Math.PI / 2);
      ctx.font = "700 11px system-ui, sans-serif";
      ctx.textAlign = "center";
      ctx.fillText(label, 0, 0);
      ctx.restore();
    }

    _drawCompass(cx, cy, orientacion) {
      const angles = { NORTE: 0, ESTE: -Math.PI / 2, SUR: Math.PI, OESTE: Math.PI / 2 };
      const rot = angles[orientacion] || 0;
      const ctx = this.ctx;
      ctx.save();
      ctx.translate(cx, cy);
      ctx.beginPath();
      ctx.arc(0, 0, 22, 0, Math.PI * 2);
      ctx.fillStyle = "#ffffff";
      ctx.fill();
      ctx.strokeStyle = "#cbd5e1";
      ctx.lineWidth = 1.4;
      ctx.stroke();

      ctx.rotate(rot);
      ctx.beginPath();
      ctx.moveTo(0, -16);
      ctx.lineTo(6, 4);
      ctx.lineTo(0, 0);
      ctx.closePath();
      ctx.fillStyle = "#dc2626";
      ctx.fill();

      ctx.beginPath();
      ctx.moveTo(0, -16);
      ctx.lineTo(-6, 4);
      ctx.lineTo(0, 0);
      ctx.closePath();
      ctx.fillStyle = "#1e293b";
      ctx.fill();

      ctx.fillStyle = "#0f172a";
      ctx.font = "800 10px system-ui, sans-serif";
      ctx.textAlign = "center";
      ctx.fillText("N", 0, 17);
      ctx.restore();
    }

    _drawScaleBar(x, y, frente) {
      const ctx = this.ctx;
      const meters = frente >= 10 ? 5 : 2;
      const totalPx = meters * this.scale;
      const segPx = totalPx / meters;
      ctx.save();
      ctx.font = "600 10px system-ui, sans-serif";
      ctx.fillStyle = "#334155";
      ctx.textAlign = "left";
      ctx.fillText("Escala gráfica (m)", x, y - 8);
      for (let i = 0; i < meters; i++) {
        ctx.fillStyle = i % 2 === 0 ? "#0f172a" : "#ffffff";
        ctx.fillRect(x + i * segPx, y, segPx, 7);
        ctx.strokeStyle = "#0f172a";
        ctx.lineWidth = 1;
        ctx.strokeRect(x + i * segPx, y, segPx, 7);
      }
      ctx.fillStyle = "#334155";
      ctx.textAlign = "center";
      ctx.fillText("0", x, y + 19);
      ctx.fillText(`${meters} m`, x + totalPx, y + 19);
      ctx.restore();
    }
  }

  global.ArtemusCanvas2D = ArtemusCanvas2D;
})(window);
