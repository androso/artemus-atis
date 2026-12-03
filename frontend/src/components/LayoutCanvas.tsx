import { useEffect, useMemo, useRef } from 'react';
import type { EspacioZona, PropuestaElemento, PropuestaLayout } from '../types/artemus';
import { formatArea } from '../espacios/validation';
import { crearTransformacion, elementosDePlanta, etiquetaRecinto, type PixelRect } from '../propuesta/layout';

interface LayoutCanvasProps {
  propuesta: PropuestaLayout;
  planta: number;
}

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

function trazarRect(ctx: CanvasRenderingContext2D, r: PixelRect) {
  ctx.beginPath();
  ctx.rect(r.x, r.y, r.w, r.h);
}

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

function dibujarElemento(ctx: CanvasRenderingContext2D, elemento: PropuestaElemento, r: PixelRect) {
  if (elemento.categoria === 'ESCALERA') {
    dibujarEscalera(ctx, r);
    return;
  }
  if (elemento.categoria === 'CIRCULACION') {
    ctx.fillStyle = '#e7e8e1';
    ctx.fillRect(r.x, r.y, r.w, r.h);
    return;
  }
  const colores = COLORES_ZONA[elemento.zona ?? 'social'];
  ctx.fillStyle = colores.relleno;
  ctx.fillRect(r.x, r.y, r.w, r.h);
  ctx.strokeStyle = colores.trazo;
  ctx.lineWidth = 1.5;
  ctx.strokeRect(r.x, r.y, r.w, r.h);

  const medir = (texto: string, tamano: number) => {
    ctx.font = `600 ${tamano}px ${FUENTE}`;
    return ctx.measureText(texto).width;
  };
  const etiqueta = etiquetaRecinto(elemento.nombre, elemento.area_obtenida, r, medir);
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

/** Read-only 2D drawing of one floor of a proposal: plot, setbacks, rooms and circulation. */
export default function LayoutCanvas({ propuesta, planta }: LayoutCanvasProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const { terreno } = propuesta;
  const transformacion = useMemo(
    () => crearTransformacion(terreno, ANCHO_LIENZO, MARGEN, ALTO_MAXIMO),
    [terreno],
  );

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
      trazarRect(ctx, linea);
      ctx.stroke();
      ctx.setLineDash([]);
    }
    const construible = transformacion.rect(retiro, retiro, terreno.ancho_construible, terreno.fondo_construible);
    ctx.fillStyle = 'rgba(66, 107, 82, 0.05)';
    ctx.fillRect(construible.x, construible.y, construible.w, construible.h);

    for (const elemento of elementosDePlanta(propuesta, planta)) {
      dibujarElemento(ctx, elemento, transformacion.rect(elemento.x, elemento.y, elemento.ancho, elemento.alto));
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
  }, [propuesta, planta, terreno, transformacion]);

  const recintos = elementosDePlanta(propuesta, planta).filter((elemento) => elemento.categoria === 'RECINTO');
  const descripcion = `Plano de la planta ${planta}, versión ${propuesta.etiqueta}: `
    + recintos.map((recinto) => `${recinto.nombre} ${formatArea(recinto.area_obtenida)} m²`).join(', ');

  return (
    <canvas
      ref={canvasRef}
      className="layout-canvas"
      width={transformacion.ancho}
      height={transformacion.alto}
      style={{
        maxWidth: `${transformacion.ancho}px`,
        aspectRatio: `${transformacion.ancho} / ${transformacion.alto}`,
      }}
      role="img"
      aria-label={descripcion}
    />
  );
}
