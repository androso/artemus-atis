import { useEffect, useMemo, useRef, type KeyboardEvent, type PointerEvent } from 'react';
import type {
  EspacioZona,
  GeometriaEspacio,
  GeometriaLayout,
  GeometriaPuerta,
  GeometriaVentana,
} from '../types/artemus';
import { formatArea } from '../espacios/validation';
import {
  PASO_EDICION,
  ajustarRecinto,
  enEsquinaDeRedimension,
  limitesConstruibles,
  moverRecinto,
  recintoEnPunto,
  redimensionarRecinto,
} from '../propuesta/edicion';
import { crearTransformacion, espaciosDePlanta, etiquetaRecinto, type PixelRect, type Transformacion } from '../propuesta/layout';

/** Edit mode (US-06): rooms can be selected, dragged and resized from their top-right corner. */
export interface EdicionLienzo {
  seleccionadoId: string | null;
  /** Rooms drawn in red: they collide, leave the plot or have no access. */
  enConflicto: Set<string>;
  onSeleccionar: (id: string | null) => void;
  onCambiar: (espacio: GeometriaEspacio) => void;
}

interface LayoutCanvasProps {
  geometria: GeometriaLayout;
  planta: number;
  /** Version code for the accessible description, e.g. "v2.0". */
  codigoVersion: string;
  edicion?: EdicionLienzo;
}

interface Arrastre {
  modo: 'mover' | 'redimensionar';
  inicio: { x: number; y: number };
  original: GeometriaEspacio;
}

/** Pixels around the top-right corner of the selected room that grab the resize handle. */
const RADIO_ASA = 9;

/** Logical drawing size; the canvas scales down with CSS on narrow screens. */
const ANCHO_LIENZO = 760;
const ALTO_MAXIMO = 820;
const MARGEN = 34;
const FUENTE = 'Inter, ui-sans-serif, system-ui, sans-serif';

const COLORES_ZONA: Record<EspacioZona, { trazo: string; relleno: string }> = {
  social: { trazo: '#477a55', relleno: '#e3efe4' },
  privada: { trazo: '#506e9c', relleno: '#e6ecf6' },
  servicio: { trazo: '#907334', relleno: '#f6ecd6' },
};

function dibujarEscalera(ctx: CanvasRenderingContext2D, r: PixelRect) {
  ctx.fillStyle = '#e8e9e3';
  ctx.fillRect(r.x, r.y, r.w, r.h);
  ctx.strokeStyle = '#7d847c';
  ctx.lineWidth = 1;
  const pasos = Math.max(4, Math.floor(r.h / 9));
  for (let paso = 1; paso < pasos; paso += 1) {
    const y = r.y + (r.h * paso) / pasos;
    ctx.beginPath();
    ctx.moveTo(r.x, y);
    ctx.lineTo(r.x + r.w, y);
    ctx.stroke();
  }
  ctx.strokeStyle = '#4b544c';
  ctx.strokeRect(r.x, r.y, r.w, r.h);
}

function dibujarEtiqueta(ctx: CanvasRenderingContext2D, nombre: string, area: number, r: PixelRect) {
  const medir = (texto: string, tamano: number) => {
    ctx.font = `600 ${tamano}px ${FUENTE}`;
    return ctx.measureText(texto).width;
  };
  const etiqueta = etiquetaRecinto(nombre, area, r, medir);
  if (!etiqueta) return;
  const altoLinea = etiqueta.tamano * 1.25;
  const inicio = r.y + r.h / 2 - (altoLinea * etiqueta.lineas.length) / 2 + altoLinea / 2;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  etiqueta.lineas.forEach((linea, indice) => {
    const esArea = indice === etiqueta.lineas.length - 1;
    ctx.font = `${esArea ? 500 : 650} ${etiqueta.tamano}px ${FUENTE}`;
    ctx.fillStyle = esArea ? '#4b544c' : '#202621';
    ctx.fillText(linea, r.x + r.w / 2, inicio + indice * altoLinea);
  });
}

function dibujarEspacio(ctx: CanvasRenderingContext2D, espacio: GeometriaEspacio, r: PixelRect) {
  if (espacio.tipo === 'Escalera') {
    dibujarEscalera(ctx, r);
    return;
  }
  if (espacio.zona === 'circulacion') {
    ctx.fillStyle = '#e7e8e1';
    ctx.fillRect(r.x, r.y, r.w, r.h);
    return;
  }
  const colores = COLORES_ZONA[espacio.zona];
  ctx.fillStyle = colores.relleno;
  ctx.fillRect(r.x, r.y, r.w, r.h);
  ctx.strokeStyle = colores.trazo;
  ctx.lineWidth = 1.5;
  ctx.strokeRect(r.x, r.y, r.w, r.h);
}

/** A room that cannot be saved as it is: red fill and outline over its normal drawing. */
function dibujarConflicto(ctx: CanvasRenderingContext2D, r: PixelRect) {
  ctx.fillStyle = 'rgba(214, 69, 65, 0.22)';
  ctx.fillRect(r.x, r.y, r.w, r.h);
  ctx.strokeStyle = '#c0392b';
  ctx.lineWidth = 2.5;
  ctx.strokeRect(r.x, r.y, r.w, r.h);
}

/** The selected room: a strong outline and the resize handle on its top-right corner. */
function dibujarSeleccion(ctx: CanvasRenderingContext2D, r: PixelRect) {
  ctx.strokeStyle = '#1f3a2b';
  ctx.lineWidth = 2;
  ctx.setLineDash([6, 3]);
  ctx.strokeRect(r.x - 2, r.y - 2, r.w + 4, r.h + 4);
  ctx.setLineDash([]);
  ctx.fillStyle = '#1f3a2b';
  ctx.fillRect(r.x + r.w - 5, r.y - 5, 10, 10);
}

/** A dashed, labeled area that is not a room: a parking bay or the expansion reserve. */
function dibujarReserva(ctx: CanvasRenderingContext2D, r: PixelRect, etiqueta: string, color: string, fondo: string) {
  ctx.fillStyle = fondo;
  ctx.fillRect(r.x, r.y, r.w, r.h);
  ctx.setLineDash([5, 4]);
  ctx.strokeStyle = color;
  ctx.lineWidth = 1.2;
  ctx.strokeRect(r.x, r.y, r.w, r.h);
  ctx.setLineDash([]);
  ctx.save();
  ctx.beginPath();
  ctx.rect(r.x, r.y, r.w, r.h);
  ctx.clip();
  ctx.fillStyle = color;
  ctx.font = `600 10px ${FUENTE}`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  if (r.h > r.w * 1.6 && ctx.measureText(etiqueta).width > r.w - 6) {
    ctx.translate(r.x + r.w / 2, r.y + r.h / 2);
    ctx.rotate(-Math.PI / 2);
    ctx.fillText(etiqueta, 0, 0);
  } else {
    ctx.fillText(etiqueta, r.x + r.w / 2, r.y + r.h / 2);
  }
  ctx.restore();
}

/** The wall stretch an opening covers, in pixels: start and end points. */
function tramoAbertura(t: Transformacion, abertura: GeometriaPuerta | GeometriaVentana) {
  const linea = abertura.orientacion === 'horizontal'
    ? t.rect(abertura.x, abertura.y, abertura.ancho, 0)
    : t.rect(abertura.x, abertura.y, 0, abertura.ancho);
  return { x0: linea.x, y0: linea.y, x1: linea.x + linea.w, y1: linea.y + linea.h };
}

function dibujarPuerta(ctx: CanvasRenderingContext2D, t: Transformacion, puerta: GeometriaPuerta) {
  const { x0, y0, x1, y1 } = tramoAbertura(t, puerta);
  const largo = Math.hypot(x1 - x0, y1 - y0);
  // Gap in the wall.
  ctx.strokeStyle = '#ffffff';
  ctx.lineWidth = 4;
  ctx.beginPath();
  ctx.moveTo(x0, y0);
  ctx.lineTo(x1, y1);
  ctx.stroke();
  if (puerta.tipo === 'paso') return; // An open passage: just the gap.
  // Leaf and swing, hinged at the start of the gap.
  ctx.strokeStyle = puerta.principal ? '#8a4b16' : '#5f665f';
  ctx.lineWidth = puerta.principal ? 1.8 : 1.1;
  const horizontal = puerta.orientacion === 'horizontal';
  const hojaX = horizontal ? x0 : x0 - largo;
  const hojaY = horizontal ? y0 - largo : y0;
  ctx.beginPath();
  ctx.moveTo(x0, y0);
  ctx.lineTo(hojaX, hojaY);
  ctx.stroke();
  ctx.beginPath();
  if (horizontal) ctx.arc(x0, y0, largo, -Math.PI / 2, 0);
  else ctx.arc(x0, y0, largo, Math.PI / 2, Math.PI);
  ctx.setLineDash([3, 3]);
  ctx.stroke();
  ctx.setLineDash([]);
}

function dibujarVentana(ctx: CanvasRenderingContext2D, t: Transformacion, ventana: GeometriaVentana) {
  const { x0, y0, x1, y1 } = tramoAbertura(t, ventana);
  ctx.strokeStyle = '#ffffff';
  ctx.lineWidth = 5;
  ctx.beginPath();
  ctx.moveTo(x0, y0);
  ctx.lineTo(x1, y1);
  ctx.stroke();
  ctx.strokeStyle = '#3d7fb0';
  ctx.lineWidth = 1.2;
  const desfase = 2;
  const [dx, dy] = ventana.orientacion === 'horizontal' ? [0, desfase] : [desfase, 0];
  for (const signo of [-1, 1]) {
    ctx.beginPath();
    ctx.moveTo(x0 + signo * dx, y0 + signo * dy);
    ctx.lineTo(x1 + signo * dx, y1 + signo * dy);
    ctx.stroke();
  }
}

/**
 * 2D drawing of one floor: plot, setbacks, rooms, circulation, openings, parking
 * and expansion. With `edicion`, rooms can be dragged and resized with the mouse,
 * or moved with the arrow keys (Shift + arrows resizes).
 */
export default function LayoutCanvas({ geometria, planta, codigoVersion, edicion }: LayoutCanvasProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const arrastre = useRef<Arrastre | null>(null);
  const { terreno } = geometria;
  const transformacion = useMemo(
    () => crearTransformacion(terreno, ANCHO_LIENZO, MARGEN, ALTO_MAXIMO),
    [terreno],
  );
  const seleccionadoId = edicion?.seleccionadoId ?? null;
  const enConflicto = edicion?.enConflicto;

  /** Pointer position in plot meters (the canvas may be scaled down by CSS). */
  function puntoEnMetros(event: PointerEvent<HTMLCanvasElement>) {
    const caja = event.currentTarget.getBoundingClientRect();
    const escala = caja.width > 0 ? transformacion.ancho / caja.width : 1;
    return transformacion.metros((event.clientX - caja.left) * escala, (event.clientY - caja.top) * escala);
  }

  function otrosDePlanta(id: string) {
    return geometria.espacios.filter((e) => e.planta === planta && e.id !== id);
  }

  function handlePointerDown(event: PointerEvent<HTMLCanvasElement>) {
    if (!edicion) return;
    const punto = puntoEnMetros(event);
    const seleccionado = geometria.espacios.find((e) => e.id === seleccionadoId && e.planta === planta);
    const tolerancia = RADIO_ASA / transformacion.escala;
    if (seleccionado && enEsquinaDeRedimension(seleccionado, punto.x, punto.y, tolerancia)) {
      arrastre.current = { modo: 'redimensionar', inicio: punto, original: seleccionado };
    } else {
      const recinto = recintoEnPunto(geometria.espacios, planta, punto.x, punto.y);
      edicion.onSeleccionar(recinto?.id ?? null);
      arrastre.current = recinto ? { modo: 'mover', inicio: punto, original: recinto } : null;
    }
    if (arrastre.current) event.currentTarget.setPointerCapture?.(event.pointerId);
  }

  function handlePointerMove(event: PointerEvent<HTMLCanvasElement>) {
    const actual = arrastre.current;
    if (!edicion || !actual) return;
    const punto = puntoEnMetros(event);
    const dx = punto.x - actual.inicio.x;
    const dy = punto.y - actual.inicio.y;
    const otros = otrosDePlanta(actual.original.id);
    const limites = limitesConstruibles(geometria);
    edicion.onCambiar(
      actual.modo === 'mover'
        ? moverRecinto(actual.original, dx, dy, otros, limites)
        : redimensionarRecinto(actual.original, dx, dy, otros, limites),
    );
  }

  function handlePointerUp(event: PointerEvent<HTMLCanvasElement>) {
    if (arrastre.current) event.currentTarget.releasePointerCapture?.(event.pointerId);
    arrastre.current = null;
  }

  function handleKeyDown(event: KeyboardEvent<HTMLCanvasElement>) {
    if (!edicion) return;
    if (event.key === 'Escape') {
      edicion.onSeleccionar(null);
      return;
    }
    const seleccionado = geometria.espacios.find((e) => e.id === seleccionadoId);
    const flechas: Record<string, [number, number]> = {
      ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, 1], ArrowDown: [0, -1],
    };
    const direccion = flechas[event.key];
    if (!seleccionado || !direccion) return;
    event.preventDefault();
    const [dx, dy] = direccion.map((d) => d * PASO_EDICION);
    edicion.onCambiar(
      event.shiftKey
        ? ajustarRecinto(seleccionado, { ancho: seleccionado.ancho + dx, alto: seleccionado.alto + dy })
        : ajustarRecinto(seleccionado, { x: seleccionado.x + dx, y: seleccionado.y + dy }),
    );
  }

  useEffect(() => {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext('2d');
    if (!canvas || !ctx) return;

    const ratio = window.devicePixelRatio || 1;
    canvas.width = Math.round(transformacion.ancho * ratio);
    canvas.height = Math.round(transformacion.alto * ratio);
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
    ctx.clearRect(0, 0, transformacion.ancho, transformacion.alto);

    // Plot outline.
    const lote = transformacion.rect(0, 0, terreno.frente, terreno.fondo);
    ctx.fillStyle = '#fafbf7';
    ctx.fillRect(lote.x, lote.y, lote.w, lote.h);
    ctx.strokeStyle = '#4b544c';
    ctx.lineWidth = 2;
    ctx.strokeRect(lote.x, lote.y, lote.w, lote.h);

    // Setback line and buildable area.
    const retiro = terreno.retiro;
    if (retiro > 0) {
      const linea = transformacion.rect(retiro, retiro, terreno.frente - 2 * retiro, terreno.fondo - 2 * retiro);
      ctx.setLineDash([6, 5]);
      ctx.strokeStyle = '#a3aaa2';
      ctx.lineWidth = 1;
      ctx.strokeRect(linea.x, linea.y, linea.w, linea.h);
      ctx.setLineDash([]);
    }
    const construible = transformacion.rect(
      terreno.origen_x, terreno.origen_y, terreno.ancho_construible, terreno.fondo_construible,
    );
    ctx.fillStyle = 'rgba(66, 107, 82, 0.05)';
    ctx.fillRect(construible.x, construible.y, construible.w, construible.h);

    if (planta === 1) {
      for (const bahia of geometria.estacionamientos_geom) {
        const r = transformacion.rect(bahia.x, bahia.y, bahia.ancho, bahia.alto);
        dibujarReserva(ctx, r, bahia.etiqueta, '#5f665f', '#f0f1ec');
      }
      const ampliacion = geometria.zona_ampliacion;
      if (ampliacion) {
        const r = transformacion.rect(ampliacion.x, ampliacion.y, ampliacion.ancho, ampliacion.alto);
        dibujarReserva(ctx, r, ampliacion.etiqueta, '#8a6a1f', 'rgba(232, 201, 120, 0.16)');
      }
    }

    for (const espacio of espaciosDePlanta(geometria, planta)) {
      dibujarEspacio(ctx, espacio, transformacion.rect(espacio.x, espacio.y, espacio.ancho, espacio.alto));
    }
    for (const ventana of geometria.ventanas.filter((v) => v.planta === planta)) {
      dibujarVentana(ctx, transformacion, ventana);
    }
    for (const puerta of geometria.puertas.filter((p) => p.planta === planta)) {
      dibujarPuerta(ctx, transformacion, puerta);
    }
    for (const espacio of espaciosDePlanta(geometria, planta)) {
      const r = transformacion.rect(espacio.x, espacio.y, espacio.ancho, espacio.alto);
      if (enConflicto?.has(espacio.id)) dibujarConflicto(ctx, r);
      if (espacio.id === seleccionadoId) dibujarSeleccion(ctx, r);
    }
    // Labels last, so door swings never cover them.
    for (const espacio of espaciosDePlanta(geometria, planta).filter((e) => !e.es_circulacion)) {
      const r = transformacion.rect(espacio.x, espacio.y, espacio.ancho, espacio.alto);
      dibujarEtiqueta(ctx, espacio.nombre, espacio.area_obtenida, r);
    }

    // Street and dimensions.
    ctx.fillStyle = '#687169';
    ctx.font = `600 11px ${FUENTE}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    ctx.fillText(`Calle · frente ${formatArea(terreno.frente)} m`, lote.x + lote.w / 2, lote.y + lote.h + 9);
    ctx.save();
    ctx.translate(lote.x - 12, lote.y + lote.h / 2);
    ctx.rotate(-Math.PI / 2);
    ctx.textBaseline = 'bottom';
    ctx.fillText(`Fondo ${formatArea(terreno.fondo)} m`, 0, 0);
    ctx.restore();
  }, [geometria, planta, terreno, transformacion, seleccionadoId, enConflicto]);

  const recintos = espaciosDePlanta(geometria, planta).filter((espacio) => !espacio.es_circulacion);
  const descripcion = `Plano de la planta ${planta}, versión ${codigoVersion}: `
    + (recintos.length > 0
      ? recintos.map((recinto) => `${recinto.nombre} ${formatArea(recinto.area_obtenida)} m²`).join(', ')
      : 'solo circulación y escalera')
    + (edicion
      ? '. Modo edición: haga clic en un recinto para seleccionarlo, arrástrelo para moverlo o arrastre su esquina '
        + 'superior derecha para cambiar su tamaño. Con el teclado, las flechas lo mueven y Mayús + flechas cambian su tamaño.'
      : '');

  return (
    <canvas
      ref={canvasRef}
      className={edicion ? 'layout-canvas layout-canvas-editable' : 'layout-canvas'}
      width={transformacion.ancho}
      height={transformacion.alto}
      style={{
        maxWidth: `${transformacion.ancho}px`,
        aspectRatio: `${transformacion.ancho} / ${transformacion.alto}`,
      }}
      role={edicion ? 'application' : 'img'}
      aria-roledescription={edicion ? 'editor de plano' : undefined}
      aria-label={descripcion}
      tabIndex={edicion ? 0 : undefined}
      onPointerDown={edicion ? handlePointerDown : undefined}
      onPointerMove={edicion ? handlePointerMove : undefined}
      onPointerUp={edicion ? handlePointerUp : undefined}
      onPointerCancel={edicion ? handlePointerUp : undefined}
      onKeyDown={edicion ? handleKeyDown : undefined}
    />
  );
}
