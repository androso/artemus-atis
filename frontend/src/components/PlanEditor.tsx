import { useCallback, useEffect, useRef, useState, type MouseEvent, type RefObject } from 'react';
import { ArrowLeft, Download, Maximize2, Pencil, Plus, Redo2, Undo2 } from 'lucide-react';
import { usePlanStore, type PlanSaveStatus } from '../store/usePlanStore';
import type { Floor, Plan, Point, UnitSystem, Wall } from '../types/plan';
import './planEditor.css';

export interface PlanEditorProps {
  planId: string;
  accountId: string;
  onClose?: () => void;
  beforeNavigateRef?: RefObject<(() => Promise<boolean>) | null>;
}

interface Bounds {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}

interface CanvasTransform {
  scale: number;
  offsetX: number;
  offsetY: number;
}

interface PlanPreviewProps {
  floor: Floor;
  units: UnitSystem;
  gridStepCm: number;
  zoomPct: number;
  wallMode: boolean;
  pendingPoint: Point | null;
  canWrite: boolean;
  onPickPoint: (point: Point) => void;
}

const CANVAS_WIDTH = 1100;
const CANVAS_HEIGHT = 680;
const UNIT_OPTIONS: readonly { value: UnitSystem; label: string }[] = [
  { value: 'ft-in', label: 'Pies y pulgadas (ft-in)' },
  { value: 'm', label: 'Metros (m)' },
  { value: 'cm', label: 'Centímetros (cm)' },
  { value: 'mm', label: 'Milímetros (mm)' },
  { value: 'ft', label: 'Pies decimales (ft)' },
  { value: 'in', label: 'Pulgadas (in)' },
];

function boundsFor(floor: Floor): Bounds {
  const points: Point[] = [];
  for (const wall of floor.walls) points.push(wall.a, wall.b);
  for (const room of floor.rooms) points.push(...room.polygon);
  for (const furniture of floor.furniture) {
    points.push(
      { x: furniture.x - furniture.widthCm / 2, y: furniture.y - furniture.depthCm / 2 },
      { x: furniture.x + furniture.widthCm / 2, y: furniture.y + furniture.depthCm / 2 },
    );
  }
  if (points.length === 0) return { minX: 0, minY: 0, maxX: 1000, maxY: 700 };
  const minX = Math.min(...points.map((point) => point.x));
  const minY = Math.min(...points.map((point) => point.y));
  const maxX = Math.max(...points.map((point) => point.x));
  const maxY = Math.max(...points.map((point) => point.y));
  const margin = 100;
  return {
    minX: minX - margin,
    minY: minY - margin,
    maxX: Math.max(maxX + margin, minX + 300),
    maxY: Math.max(maxY + margin, minY + 300),
  };
}

function transformFor(floor: Floor, zoomPct: number): { bounds: Bounds; transform: CanvasTransform } {
  const bounds = boundsFor(floor);
  const worldWidth = Math.max(1, bounds.maxX - bounds.minX);
  const worldHeight = Math.max(1, bounds.maxY - bounds.minY);
  const scale = Math.min((CANVAS_WIDTH - 100) / worldWidth, (CANVAS_HEIGHT - 100) / worldHeight) * zoomPct / 100;
  const drawnWidth = worldWidth * scale;
  const drawnHeight = worldHeight * scale;
  return {
    bounds,
    transform: {
      scale,
      offsetX: (CANVAS_WIDTH - drawnWidth) / 2 - bounds.minX * scale,
      offsetY: (CANVAS_HEIGHT - drawnHeight) / 2 - bounds.minY * scale,
    },
  };
}

function setLine(ctx: CanvasRenderingContext2D, a: Point, b: Point, transform: CanvasTransform) {
  ctx.moveTo(transform.offsetX + a.x * transform.scale, transform.offsetY + a.y * transform.scale);
  ctx.lineTo(transform.offsetX + b.x * transform.scale, transform.offsetY + b.y * transform.scale);
}

function drawPlan(ctx: CanvasRenderingContext2D, floor: Floor, gridStepCm: number, zoomPct: number, pendingPoint: Point | null) {
  const { bounds, transform } = transformFor(floor, zoomPct);
  const pointToCanvas = (point: Point) => ({
    x: transform.offsetX + point.x * transform.scale,
    y: transform.offsetY + point.y * transform.scale,
  });

  ctx.clearRect(0, 0, CANVAS_WIDTH, CANVAS_HEIGHT);
  ctx.fillStyle = '#fbfcf9';
  ctx.fillRect(0, 0, CANVAS_WIDTH, CANVAS_HEIGHT);
  ctx.save();
  ctx.beginPath();
  ctx.rect(18, 18, CANVAS_WIDTH - 36, CANVAS_HEIGHT - 36);
  ctx.clip();

  const gridStep = Math.max(10, Number.isFinite(gridStepCm) ? gridStepCm : 50);
  const gridLines = Math.ceil((bounds.maxX - bounds.minX) / gridStep) + Math.ceil((bounds.maxY - bounds.minY) / gridStep);
  if (gridLines < 600) {
    ctx.strokeStyle = '#e8ece4';
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (let x = Math.ceil(bounds.minX / gridStep) * gridStep; x <= bounds.maxX; x += gridStep) {
      setLine(ctx, { x, y: bounds.minY }, { x, y: bounds.maxY }, transform);
    }
    for (let y = Math.ceil(bounds.minY / gridStep) * gridStep; y <= bounds.maxY; y += gridStep) {
      setLine(ctx, { x: bounds.minX, y }, { x: bounds.maxX, y }, transform);
    }
    ctx.stroke();
  }

  for (const [index, room] of floor.rooms.entries()) {
    if (room.polygon.length < 3) continue;
    const first = pointToCanvas(room.polygon[0]);
    ctx.beginPath();
    ctx.moveTo(first.x, first.y);
    for (const point of room.polygon.slice(1)) {
      const position = pointToCanvas(point);
      ctx.lineTo(position.x, position.y);
    }
    ctx.closePath();
    ctx.fillStyle = index % 2 === 0 ? 'rgba(111, 154, 116, .15)' : 'rgba(100, 128, 170, .13)';
    ctx.fill();
    ctx.strokeStyle = '#8c998a';
    ctx.lineWidth = 1;
    ctx.stroke();
    const center = room.polygon.reduce((total, point) => ({ x: total.x + point.x, y: total.y + point.y }), { x: 0, y: 0 });
    const label = pointToCanvas({ x: center.x / room.polygon.length, y: center.y / room.polygon.length });
    ctx.fillStyle = '#47534a';
    ctx.font = '600 13px Inter, ui-sans-serif, system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(room.name, label.x, label.y);
  }

  for (const wall of floor.walls) drawWall(ctx, wall, transform);
  for (const opening of floor.openings) {
    const wall = floor.walls.find((item) => item.id === opening.wallId);
    if (!wall) continue;
    const dx = wall.b.x - wall.a.x;
    const dy = wall.b.y - wall.a.y;
    const length = Math.hypot(dx, dy);
    if (length === 0) continue;
    const ux = dx / length;
    const uy = dy / length;
    const half = opening.widthCm / 2;
    const start = pointToCanvas({ x: wall.a.x + ux * (opening.offsetCm - half), y: wall.a.y + uy * (opening.offsetCm - half) });
    const end = pointToCanvas({ x: wall.a.x + ux * (opening.offsetCm + half), y: wall.a.y + uy * (opening.offsetCm + half) });
    ctx.strokeStyle = '#fbfcf9';
    ctx.lineWidth = 5;
    ctx.beginPath();
    ctx.moveTo(start.x, start.y);
    ctx.lineTo(end.x, end.y);
    ctx.stroke();
    ctx.strokeStyle = opening.kind === 'window' ? '#3d7fb0' : '#98662f';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(start.x, start.y);
    ctx.lineTo(end.x, end.y);
    ctx.stroke();
  }

  for (const furniture of floor.furniture) {
    const center = pointToCanvas({ x: furniture.x, y: furniture.y });
    ctx.save();
    ctx.translate(center.x, center.y);
    ctx.rotate(furniture.rotation * Math.PI / 180);
    ctx.fillStyle = '#f4e7d3';
    ctx.strokeStyle = '#aa8758';
    ctx.lineWidth = 1.2;
    ctx.fillRect(-furniture.widthCm * transform.scale / 2, -furniture.depthCm * transform.scale / 2,
      furniture.widthCm * transform.scale, furniture.depthCm * transform.scale);
    ctx.strokeRect(-furniture.widthCm * transform.scale / 2, -furniture.depthCm * transform.scale / 2,
      furniture.widthCm * transform.scale, furniture.depthCm * transform.scale);
    ctx.restore();
  }

  for (const dimension of floor.dimensions) {
    const start = pointToCanvas(dimension.a);
    const end = pointToCanvas(dimension.b);
    ctx.strokeStyle = '#6b7688';
    ctx.lineWidth = 1;
    ctx.setLineDash([4, 3]);
    ctx.beginPath();
    ctx.moveTo(start.x, start.y);
    ctx.lineTo(end.x, end.y);
    ctx.stroke();
    ctx.setLineDash([]);
  }

  if (pendingPoint) {
    const marker = pointToCanvas(pendingPoint);
    ctx.fillStyle = '#426b52';
    ctx.beginPath();
    ctx.arc(marker.x, marker.y, 5, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();
}

function drawWall(ctx: CanvasRenderingContext2D, wall: Wall, transform: CanvasTransform) {
  ctx.strokeStyle = wall.wallType === 'brick' ? '#77463b' : wall.wallType === 'timber' ? '#8e7047' : '#48524a';
  ctx.lineWidth = Math.max(2, wall.thicknessCm * transform.scale);
  ctx.lineCap = 'square';
  ctx.beginPath();
  setLine(ctx, wall.a, wall.b, transform);
  ctx.stroke();
}

function statusLabel(status: PlanSaveStatus): string {
  switch (status) {
    case 'loading': return 'Cargando plano…';
    case 'saved': return 'Guardado';
    case 'dirty': return 'Cambios pendientes';
    case 'saving': return 'Guardando…';
    case 'error': return 'No se pudo guardar';
    case 'conflict': return 'Conflicto de cambios';
    default: {
      const exhaustive: never = status;
      return exhaustive;
    }
  }
}

function exportPlan(plan: Plan) {
  const blob = new Blob([JSON.stringify(plan, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  const safeName = plan.name.trim().replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-|-$/gu, '') || 'plano';
  anchor.href = url;
  anchor.download = `${safeName}.spaceplanner.json`;
  anchor.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 0);
}

function PlanPreview({ floor, units, gridStepCm, zoomPct, wallMode, pendingPoint, canWrite, onPickPoint }: PlanPreviewProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    const context = canvas?.getContext('2d');
    if (canvas && context) drawPlan(context, floor, gridStepCm, zoomPct, pendingPoint);
  }, [floor, gridStepCm, zoomPct, pendingPoint]);

  function handleCanvasClick(event: MouseEvent<HTMLCanvasElement>) {
    const canvas = canvasRef.current;
    if (!canvas || !wallMode || !canWrite) return;
    const rectangle = canvas.getBoundingClientRect();
    if (rectangle.width === 0 || rectangle.height === 0) return;
    const canvasX = (event.clientX - rectangle.left) * (CANVAS_WIDTH / rectangle.width);
    const canvasY = (event.clientY - rectangle.top) * (CANVAS_HEIGHT / rectangle.height);
    const { transform } = transformFor(floor, zoomPct);
    onPickPoint({
      x: (canvasX - transform.offsetX) / transform.scale,
      y: (canvasY - transform.offsetY) / transform.scale,
    });
  }

  return (
    <figure className={wallMode ? 'plan-preview wall-mode' : 'plan-preview'} aria-label={`Vista previa de ${floor.name}`}>
      <canvas
        ref={canvasRef}
        width={CANVAS_WIDTH}
        height={CANVAS_HEIGHT}
        aria-label={`Plano de ${floor.name} en ${units}`}
        onClick={handleCanvasClick}
      />
      <figcaption>
        {wallMode
          ? pendingPoint ? 'Selecciona el extremo del muro.' : 'Selecciona el inicio del muro.'
          : 'Vista previa del plano. Usa “Dibujar muro” para agregar un primer trazo.'}
      </figcaption>
    </figure>
  );
}

export default function PlanEditor({ planId, accountId, onClose, beforeNavigateRef }: PlanEditorProps) {
  const store = usePlanStore({ planId, accountId });
  const [zoomPct, setZoomPct] = useState(100);
  const [wallMode, setWallMode] = useState(false);
  const [pendingPoint, setPendingPoint] = useState<Point | null>(null);
  const [editingPlanName, setEditingPlanName] = useState(false);
  const [draftPlanName, setDraftPlanName] = useState('');
  const [editingFloorName, setEditingFloorName] = useState(false);
  const [draftFloorName, setDraftFloorName] = useState('');
  const [isClosing, setIsClosing] = useState(false);
  const plan = store.plan;
  const activeFloor = store.activeFloor;
  const canWrite = store.canWrite;

  useEffect(() => {
    setDraftPlanName(plan?.name ?? '');
  }, [plan?.name]);

  useEffect(() => {
    setDraftFloorName(activeFloor?.name ?? '');
    setEditingFloorName(false);
  }, [activeFloor?.id, activeFloor?.name]);

  useEffect(() => {
    function handleShortcut(event: KeyboardEvent) {
      const target = event.target;
      if (target instanceof HTMLElement && (
        target.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT', 'BUTTON'].includes(target.tagName)
      )) return;
      if (!(event.ctrlKey || event.metaKey)) return;
      const key = event.key.toLowerCase();
      if (key === 'z') {
        event.preventDefault();
        if (event.shiftKey) store.redo();
        else store.undo();
      } else if (key === 'y') {
        event.preventDefault();
        store.redo();
      }
    }
    window.addEventListener('keydown', handleShortcut);
    return () => window.removeEventListener('keydown', handleShortcut);
  }, [store.redo, store.undo]);

  useEffect(() => {
    if (!plan || plan.access === 'owner' || store.saveStatus === 'saved' || store.saveStatus === 'loading') return;
    function warnBeforeLeaving(event: BeforeUnloadEvent) {
      event.preventDefault();
      event.returnValue = '';
    }
    window.addEventListener('beforeunload', warnBeforeLeaving);
    return () => window.removeEventListener('beforeunload', warnBeforeLeaving);
  }, [plan?.access, store.saveStatus]);

  const confirmLeave = useCallback(async () => {
    if (!canWrite) return true;
    if (isClosing) return false;
    setIsClosing(true);
    try {
      if (await store.flushNow()) return true;
      return window.confirm(plan?.access === 'owner'
        ? 'Hay cambios sin guardar. ¿Deseas salir y conservar el borrador local si está disponible?'
        : 'Hay cambios sin guardar. Si sales, los cambios pendientes se perderán. ¿Deseas continuar?');
    } finally { setIsClosing(false); }
  }, [canWrite, store.saveStatus, store.flushNow, isClosing, plan?.access]);

  useEffect(() => {
    if (!beforeNavigateRef) return;
    beforeNavigateRef.current = confirmLeave;
    return () => {
      if (beforeNavigateRef.current === confirmLeave) beforeNavigateRef.current = null;
    };
  }, [beforeNavigateRef, confirmLeave]);

  if (store.loadState === 'loading') {
    return <section className="plan-editor-loading" aria-live="polite"><p>Cargando plano…</p></section>;
  }
  if (store.loadState === 'failed' || !plan) {
    return (
      <section className="plan-editor-error" aria-labelledby="plan-editor-error-heading">
        <h1 id="plan-editor-error-heading">No se pudo abrir el plano</h1>
        <p role="alert">{store.loadError ?? 'No se encontró el plano solicitado.'}</p>
        {onClose && <button className="plan-editor-button quiet" type="button" onClick={onClose}><ArrowLeft size={15} aria-hidden="true" /> Volver a mis planos</button>}
      </section>
    );
  }

  const isReadOnly = plan.access === 'read';

  function commitPlanName() {
    setEditingPlanName(false);
    const nextName = draftPlanName.trim();
    const currentName = plan?.name ?? '';
    if (nextName && nextName !== currentName) store.renamePlan(nextName);
    else setDraftPlanName(currentName);
  }

  function commitFloorName() {
    if (!activeFloor) return;
    const nextName = draftFloorName.trim();
    if (nextName) store.renameFloor(activeFloor.id, nextName);
    setEditingFloorName(false);
  }

  function handleCanvasPoint(point: Point) {
    if (!pendingPoint) {
      setPendingPoint(point);
      return;
    }
    store.addWallSegment(pendingPoint, point);
    setPendingPoint(null);
    setWallMode(false);
  }

  async function requestClose() {
    if (onClose && await confirmLeave()) onClose();
  }

  const status = isReadOnly ? 'Solo lectura' : statusLabel(store.saveStatus);

  return (
    <section className="plan-editor" aria-label="Editor de plano">
      <header className="plan-editor-toolbar">
        <div className="plan-editor-leading">
          {onClose && (
            <button className="plan-editor-icon-button" type="button" disabled={isClosing} onClick={() => void requestClose()} aria-label="Volver a mis planos" title="Volver a mis planos">
              <ArrowLeft size={16} aria-hidden="true" />
            </button>
          )}
          <div className="plan-editor-title-group">
            {editingPlanName && canWrite ? (
              <input
                className="plan-editor-title-input"
                aria-label="Nombre del plano"
                autoFocus
                value={draftPlanName}
                onChange={(event) => setDraftPlanName(event.currentTarget.value)}
                onBlur={commitPlanName}
                onKeyDown={(event) => {
                  if (event.key === 'Enter') commitPlanName();
                  if (event.key === 'Escape') {
                    setDraftPlanName(plan.name);
                    setEditingPlanName(false);
                  }
                }}
              />
            ) : (
              <button
                className="plan-editor-title"
                type="button"
                disabled={!canWrite}
                onClick={() => setEditingPlanName(true)}
                title={canWrite ? 'Renombrar plano' : undefined}
              >
                {plan.name}
              </button>
            )}
            <span className={`plan-save-indicator status-${store.saveStatus}`} role="status" aria-live="polite">{status}</span>
          </div>
          {isReadOnly && <span className="plan-readonly-badge">Solo lectura</span>}
        </div>

        <div className="plan-editor-controls">
          <div className="plan-floor-control">
            <label htmlFor="plan-floor-select">Planta</label>
            <select
              id="plan-floor-select"
              aria-label="Seleccionar planta"
              value={plan.activeFloorId}
              onChange={(event) => store.selectFloor(event.currentTarget.value)}
            >
              {plan.floors.map((floor) => <option key={floor.id} value={floor.id}>{floor.name}</option>)}
            </select>
            {canWrite && (
              <button className="plan-editor-button small" type="button" onClick={store.addFloor}>
                <Plus size={14} aria-hidden="true" /> Agregar planta
              </button>
            )}
          </div>

          <div className="plan-editor-actions">
            <button className="plan-editor-icon-button" type="button" disabled={!canWrite || !store.canUndo} onClick={store.undo} aria-label="Deshacer" title="Deshacer (Ctrl+Z)">
              <Undo2 size={16} aria-hidden="true" />
            </button>
            <button className="plan-editor-icon-button" type="button" disabled={!canWrite || !store.canRedo} onClick={store.redo} aria-label="Rehacer" title="Rehacer (Ctrl+Y / Ctrl+Shift+Z)">
              <Redo2 size={16} aria-hidden="true" />
            </button>
            <label className="plan-units-control" htmlFor="plan-units-select">
              <span>Unidades</span>
              <select id="plan-units-select" value={plan.units} disabled={!canWrite} onChange={(event) => {
                const unit = UNIT_OPTIONS.find((option) => option.value === event.currentTarget.value)?.value;
                if (unit) store.setUnits(unit);
              }}>
                {UNIT_OPTIONS.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
              </select>
            </label>
            <button className="plan-editor-button export" type="button" onClick={() => exportPlan(plan)}>
              <Download size={15} aria-hidden="true" /> Exportar JSON
            </button>
          </div>
        </div>
      </header>

      {store.saveError && (
        <section className={store.saveStatus === 'conflict' ? 'plan-editor-banner conflict' : 'plan-editor-banner error'} role="alert">
          <p>{store.saveError}</p>
          {store.saveStatus === 'conflict' ? (
            <div className="plan-editor-banner-actions">
              <button className="plan-editor-button quiet" type="button" onClick={() => void store.reloadServerVersion()}>Recargar versión del servidor</button>
              {canWrite && <button className="plan-editor-button primary" type="button" onClick={() => void store.overwriteServerVersion()}>Guardar mi borrador sobre esos cambios</button>}
            </div>
          ) : store.saveStatus === 'error' && canWrite ? (
            <button className="plan-editor-button quiet" type="button" onClick={store.retrySave}>Reintentar guardado</button>
          ) : null}
        </section>
      )}

      <div className="plan-editor-content">
        <aside className="plan-editor-sidebar" aria-label="Herramientas del plano">
          <section className="plan-editor-tool-card">
            <p className="plan-editor-overline">Boceto</p>
            <h2>Herramientas base</h2>
            <button
              className={wallMode ? 'plan-editor-tool active' : 'plan-editor-tool'}
              type="button"
              disabled={!canWrite}
              aria-pressed={wallMode}
              onClick={() => {
                setWallMode((enabled) => !enabled);
                setPendingPoint(null);
              }}
            >
              <Pencil size={16} aria-hidden="true" /> Dibujar muro
            </button>
            <p className="plan-editor-help">Haz clic en el canvas para marcar los dos extremos del primer muro.</p>
          </section>
          <section className="plan-editor-floor-card" aria-labelledby="plan-floor-heading">
            <p className="plan-editor-overline">Nivel activo</p>
            <h2 id="plan-floor-heading">{activeFloor?.name ?? 'Sin planta'}</h2>
            {editingFloorName && activeFloor && canWrite ? (
              <div className="plan-floor-rename">
                <input
                  aria-label="Nuevo nombre de planta"
                  autoFocus
                  value={draftFloorName}
                  onChange={(event) => setDraftFloorName(event.currentTarget.value)}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter') commitFloorName();
                    if (event.key === 'Escape') {
                      setDraftFloorName(activeFloor.name);
                      setEditingFloorName(false);
                    }
                  }}
                />
                <button className="plan-editor-button small" type="button" onClick={commitFloorName}>Guardar nombre</button>
              </div>
            ) : canWrite && activeFloor ? (
              <button className="plan-editor-button quiet small" type="button" onClick={() => setEditingFloorName(true)}>Renombrar planta</button>
            ) : null}
          </section>
          {plan.floors.length > 1 && (
            <section className="plan-editor-floor-list" aria-label="Plantas del plano">
              <h3>Plantas</h3>
              {plan.floors.map((floor, index) => (
                <button
                  className={floor.id === plan.activeFloorId ? 'plan-floor-item active' : 'plan-floor-item'}
                  type="button"
                  key={floor.id}
                  onClick={() => store.selectFloor(floor.id)}
                >
                  <span className="plan-floor-index">{index + 1}</span>
                  <span>{floor.name}</span>
                </button>
              ))}
            </section>
          )}
        </aside>

        <section className="plan-editor-workspace" aria-label="Área de dibujo">
          <div className="plan-canvas-toolbar">
            <div className="plan-canvas-floor-name">
              <span>{activeFloor?.name ?? 'Sin planta'}</span>
              {activeFloor && <small>Elevación {activeFloor.elevationCm} cm</small>}
            </div>
            <div className="plan-canvas-view-controls">
              <button className="plan-editor-button quiet small" type="button" onClick={() => setZoomPct((zoom) => Math.max(50, zoom - 10))} aria-label="Alejar">−</button>
              <label htmlFor="plan-zoom-range">Zoom {zoomPct}%</label>
              <input id="plan-zoom-range" type="range" min={50} max={200} step={10} value={zoomPct} onChange={(event) => setZoomPct(Number(event.currentTarget.value))} />
              <button className="plan-editor-button quiet small" type="button" onClick={() => setZoomPct((zoom) => Math.min(200, zoom + 10))} aria-label="Acercar">+</button>
              <button className="plan-editor-button quiet small" type="button" onClick={() => setZoomPct(100)}>
                <Maximize2 size={13} aria-hidden="true" /> Ajustar vista
              </button>
            </div>
          </div>
          {activeFloor ? (
            <PlanPreview
              floor={activeFloor}
              units={plan.units}
              gridStepCm={plan.gridStepCm}
              zoomPct={zoomPct}
              wallMode={wallMode && canWrite}
              pendingPoint={pendingPoint}
              canWrite={canWrite}
              onPickPoint={handleCanvasPoint}
            />
          ) : <p className="plan-editor-empty">Este plano todavía no tiene plantas.</p>}
          <div className="plan-editor-footnote">
            <span>{activeFloor?.walls.length ?? 0} muros</span>
            <span>{activeFloor?.rooms.length ?? 0} recintos</span>
            <span>{activeFloor?.furniture.length ?? 0} muebles</span>
            <span>{plan.planType === 'single' ? 'Plano libre' : 'Proyecto multi-planta'}</span>
            <span>{statusLabel(store.saveStatus)}</span>
          </div>
        </section>
      </div>
    </section>
  );
}
