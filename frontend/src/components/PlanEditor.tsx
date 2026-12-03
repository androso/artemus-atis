import { useCallback, useEffect, useState, type RefObject } from 'react';
import { ArrowLeft, Download, Maximize2, Plus, Redo2, Undo2 } from 'lucide-react';
import { usePlanStore, type PlanSaveStatus } from '../store/usePlanStore';
import type { UnitSystem } from '../types/plan';
import './planEditor.css';
import './cad.css';
import { FloorPlanCanvas } from './FloorPlanCanvas';
import { LeftToolbar } from './LeftToolbar';
import { RightInspector } from './RightInspector';
import { SlideOutDrawer } from './SlideOutDrawer';
import { ExportModal } from './ExportModal';
import { CommandPalette } from './CommandPalette';
import { FURNITURE_CATALOG } from '../utils/catalog';


export interface PlanEditorProps {
  planId: string;
  accountId: string;
  onClose?: () => void;
  beforeNavigateRef?: RefObject<(() => Promise<boolean>) | null>;
}

const UNIT_OPTIONS: readonly { value: UnitSystem; label: string }[] = [
  { value: 'ft-in', label: 'Pies y pulgadas (ft-in)' },
  { value: 'm', label: 'Metros (m)' },
  { value: 'cm', label: 'Centímetros (cm)' },
  { value: 'mm', label: 'Milímetros (mm)' },
  { value: 'ft', label: 'Pies decimales (ft)' },
  { value: 'in', label: 'Pulgadas (in)' },
];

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

export default function PlanEditor({ planId, accountId, onClose, beforeNavigateRef }: PlanEditorProps) {
  const store = usePlanStore({ planId, accountId });
  const [zoomPct, setZoomPct] = useState(100);
  const [fitKey, setFitKey] = useState(0);
  const [exportOpen, setExportOpen] = useState(false);
  const [cmdOpen, setCmdOpen] = useState(false);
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

  // Global SpacePlanner keyboard shortcuts
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName;
      const inInput = tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || (e.target as HTMLElement | null)?.isContentEditable;

      // Ctrl+K / Cmd+K Command Palette works everywhere
      if (canWrite && (e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setCmdOpen((v) => !v);
        return;
      }

      // Undo / Redo always active outside inputs
      if (!canWrite || exportOpen || cmdOpen || !activeFloor) return;
      if ((e.ctrlKey || e.metaKey) && !inInput) {
        if (e.key.toLowerCase() === 'z') {
          e.preventDefault();
          if (e.shiftKey) store.redo();
          else store.undo();
          return;
        }
        if (e.key.toLowerCase() === 'y') {
          e.preventDefault();
          store.redo();
          return;
        }
        if (e.key.toLowerCase() === 'd' && store.selection) {
          e.preventDefault();
          store.duplicateSelection();
          return;
        }
      }

      if (inInput || e.ctrlKey || e.metaKey || e.altKey) return;

      const k = e.key.toLowerCase();
      if (k === 'v' || k === 'escape') {
        store.setTool('select');
        if (k === 'escape') store.setSelection(null);
      } else if (k === 'h') {
        store.setTool('pan');
      } else if (k === 'w') {
        store.setSelection(null);
        store.setTool('wall');
      } else if (k === 'r') {
        store.setSelection(null);
        store.setTool('room');
      } else if (k === 'd') {
        store.setSelection(null);
        store.setTool('door');
      } else if (k === 'n') {
        store.setSelection(null);
        store.setTool('window');
      } else if (k === 'p') {
        store.setSelection(null);
        store.setTool('passthrough');
      } else if (k === 'b') {
        store.setSelection(null);
        if (!store.activeCatalogId) store.setActiveCatalogId(FURNITURE_CATALOG[0].id);
        store.setTool('furniture');
      } else if (k === 'm') {
        store.setTool('measure');
      } else if (k === 'i') {
        store.setTool('dimension');
      } else if (e.key === 'Delete' || e.key === 'Backspace') {
        if (store.selection) {
          e.preventDefault();
          store.deleteSelection();
        }
      } else if (
        store.selection?.type === 'furniture' &&
        ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.key)
      ) {
        e.preventDefault();
        const item = activeFloor.furniture.find((f) => f.id === store.selection?.id);
        if (item && !item.locked) {
          const step = e.shiftKey ? 20 : 5;
          const dx = e.key === 'ArrowRight' ? step : e.key === 'ArrowLeft' ? -step : 0;
          const dy = e.key === 'ArrowDown' ? step : e.key === 'ArrowUp' ? -step : 0;
          store.updateFurniture(item.id, { x: item.x + dx, y: item.y + dy });
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [cmdOpen, exportOpen, store]);

  const handleOpenFurnitureCategory = (cat: string) => {
    store.setSelection(null);
    store.setFurnitureCategoryFilter(cat);
    if (!store.activeCatalogId) {
      const first =
        FURNITURE_CATALOG.find((c) => cat === 'Todos' || c.category === cat) ||
        FURNITURE_CATALOG[0];
      store.setActiveCatalogId(first.id);
    }
    store.setTool('furniture');
  };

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
            {canWrite && <button className="plan-editor-button quiet" type="button" onClick={() => setCmdOpen(true)}>Buscar (Ctrl+K)</button>}
            <button className="plan-editor-button export" type="button" onClick={() => setExportOpen(true)}>
              <Download size={15} aria-hidden="true" /> Exportar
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

          <div className="plan-canvas-toolbar">
            <div className="plan-canvas-floor-name">
              <span>{activeFloor?.name ?? 'Sin planta'}</span>
              {activeFloor && <small>Elevación {activeFloor.elevationCm} cm</small>}
            </div>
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
            <div className="plan-canvas-view-controls">
              <button className="plan-editor-button quiet small" type="button" onClick={() => setZoomPct((zoom) => Math.max(25, zoom - 10))} aria-label="Alejar">−</button>
              <label htmlFor="plan-zoom-range">Zoom {zoomPct}%</label>
              <input id="plan-zoom-range" type="range" min={25} max={400} step={10} value={zoomPct} onChange={(event) => setZoomPct(Number(event.currentTarget.value))} />
              <button className="plan-editor-button quiet small" type="button" onClick={() => setZoomPct((zoom) => Math.min(400, zoom + 10))} aria-label="Acercar">+</button>
              <button className="plan-editor-button quiet small" type="button" onClick={() => setFitKey((k) => k + 1)}>
                <Maximize2 size={13} aria-hidden="true" /> Ajustar vista
              </button>
            </div>
          </div>
      {activeFloor && <div className="editor-workspace">
        {canWrite && <LeftToolbar
          tool={store.tool}
          onSelectTool={(t) => {
            if (t !== 'select') store.setSelection(null);
            store.setTool(t);
          }}
          onOpenFurnitureCategory={handleOpenFurnitureCategory}
        />}

        {canWrite && <SlideOutDrawer
          tool={store.tool}
          units={plan.units}
          activeDoorStyleId={store.activeDoorStyleId}
          activeWindowStyleId={store.activeWindowStyleId}
          activeCatalogId={store.activeCatalogId}
          furnitureCategory={store.furnitureCategoryFilter}
          onSelectDoorStyle={(id) => store.setActiveDoorStyleId(id)}
          onSelectWindowStyle={(id) => store.setActiveWindowStyleId(id)}
          onSelectCatalogItem={(id) => store.setActiveCatalogId(id)}
          onFurnitureCategoryChange={store.setFurnitureCategoryFilter}
          onClose={() => store.setTool('select')}
        />}

        <div className="cad-canvas-wrapper" aria-label={`Vista previa de ${activeFloor.name}`}>
        <FloorPlanCanvas key={activeFloor.id}
          floor={activeFloor}
          units={plan.units}
          layers={plan.layers}
          tool={canWrite ? store.tool : 'pan'}
          setTool={canWrite ? store.setTool : () => {}}
          selection={store.selection}
          setSelection={store.setSelection}
          activeDoorStyleId={store.activeDoorStyleId}
          activeWindowStyleId={store.activeWindowStyleId}
          activeCatalogId={store.activeCatalogId}
          zoomPct={zoomPct}
          onZoomChange={setZoomPct}
          fitRequestKey={fitKey}
          onAddRectangleRoom={store.addRectangleRoom}
          onAddWallSegment={store.addWallSegment}
          onResizeWall={store.resizeWall}
          onMoveWalls={store.moveWallEndpoints}
          onRenameRoom={store.renameRoom}
          onFlipRoom={store.flipRoom}
          onAddOpening={store.addOpening}
          onUpdateOpening={store.updateOpening}
          onAddFurniture={store.addFurniture}
          onUpdateFurniture={store.updateFurniture}
          onAddCustomDimension={store.addCustomDimension}
          onDuplicateSelection={store.duplicateSelection}
          onDeleteSelection={store.deleteSelection}
          onPushHistory={store.pushHistorySnapshot}
        />
        </div>

        {canWrite && <RightInspector
          floor={activeFloor}
          units={plan.units}
          layers={plan.layers}
          tool={store.tool}
          selection={store.selection}
          wallDefaults={store.wallDefaults}
          onWallDefaultsChange={store.setWallDefaults}
          onClearSelection={() => store.setSelection(null)}
          onToggleLayer={store.toggleLayer}
          onRenameRoom={store.renameRoom}
          onSetRoomFinish={store.setRoomFinish}
          onFlipRoom={store.flipRoom}
          onResizeWall={store.resizeWall}
          onUpdateWallProps={store.updateWallProps}
          onUpdateOpening={store.updateOpening}
          onUpdateFurniture={store.updateFurniture}
          onDeleteSelection={store.deleteSelection}
        />}
      </div>}

      <ExportModal
        open={exportOpen}
        plan={plan}
        onClose={() => setExportOpen(false)}
      />

      {canWrite && <CommandPalette
        open={cmdOpen}
        onClose={() => setCmdOpen(false)}
        onSelectTool={(t) => {
          if (t !== 'select') store.setSelection(null);
          if (t === 'furniture' && !store.activeCatalogId) {
            store.setActiveCatalogId(FURNITURE_CATALOG[0].id);
          }
          store.setTool(t);
        }}
        onPlaceFurniture={(catId) => {
          store.setSelection(null);
          store.setActiveCatalogId(catId);
          store.setTool('furniture');
        }}
        onFitView={() => setFitKey((k) => k + 1)}
        onOpenExport={() => setExportOpen(true)}
        onSetUnits={store.setUnits}
        onAddFloor={store.addFloor}
      />}
    </section>
  );
}
