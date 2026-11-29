import React, { useCallback, useEffect, useState } from 'react';
import {
  createPlan,
  deletePlan,
  duplicatePlan,
  getPlan,
  listPlans,
  savePlan,
} from './api/client';
import { CommandPalette } from './components/CommandPalette';
import { Dashboard } from './components/Dashboard';
import { ExportModal } from './components/ExportModal';
import { FloorPlanCanvas } from './components/FloorPlanCanvas';
import { LeftToolbar } from './components/LeftToolbar';
import { NewPlanModal } from './components/NewPlanModal';
import { RightInspector } from './components/RightInspector';
import { SlideOutDrawer } from './components/SlideOutDrawer';
import { TopBar } from './components/TopBar';
import { usePlanStore } from './store/usePlanStore';
import type { Plan, PlanType, UnitSystem } from './types/plan';
import { FURNITURE_CATALOG } from './utils/catalog';

declare global {
  interface Window {
    __INITIAL_PLANS__?: Plan[];
  }
}

function getBootstrappedState(): { plans: Plan[]; activePlan: Plan | null; hasInitial: boolean } {
  const initial = Array.isArray(window.__INITIAL_PLANS__) ? window.__INITIAL_PLANS__ : null;
  if (!initial) return { plans: [], activePlan: null, hasInitial: false };
  const params = new URLSearchParams(window.location.search);
  const urlPlanId = params.get('plan');
  const activePlan = urlPlanId ? initial.find((p) => p.id === urlPlanId) ?? null : null;
  return { plans: initial, activePlan, hasInitial: true };
}

export const App: React.FC = () => {
  const boot = getBootstrappedState();
  const [plans, setPlans] = useState<Plan[]>(boot.plans);
  const [loading, setLoading] = useState(!boot.hasInitial);
  const [activePlan, setActivePlan] = useState<Plan | null>(boot.activePlan);
  const [newModalOpen, setNewModalOpen] = useState(false);

  const refreshPlans = useCallback(async (silent = false) => {
    if (!silent) setLoading(true);
    const list = await listPlans();
    setPlans(list);
    setLoading(false);
    return list;
  }, []);

  // Load plans & check URL ?plan=<id> on startup
  useEffect(() => {
    (async () => {
      const list = await refreshPlans(boot.hasInitial);
      const params = new URLSearchParams(window.location.search);
      const urlPlanId = params.get('plan');
      if (urlPlanId) {
        const found = list.find((p) => p.id === urlPlanId) || (await getPlan(urlPlanId));
        if (found) setActivePlan(found);
      }
    })();
  }, [refreshPlans]);

  const openPlan = async (planId: string) => {
    const fresh = (await getPlan(planId)) || plans.find((p) => p.id === planId) || null;
    if (fresh) {
      setActivePlan(fresh);
      window.history.replaceState(null, '', `?plan=${encodeURIComponent(fresh.id)}`);
    }
  };

  const backToDashboard = async () => {
    setActivePlan(null);
    window.history.replaceState(null, '', window.location.pathname);
    await refreshPlans();
  };

  const handleCreatePlan = async (input: {
    name: string;
    planType: PlanType;
    units: UnitSystem;
  }) => {
    setNewModalOpen(false);
    const created = await createPlan(input);
    setPlans((prev) => [created, ...prev]);
    setActivePlan(created);
    window.history.replaceState(null, '', `?plan=${encodeURIComponent(created.id)}`);
  };

  const handleImportJsonPlan = async (raw: Partial<Plan>) => {
    const created = await createPlan({
      name: (raw.name && `${raw.name} (importado)`) || 'Plano importado',
      planType: raw.planType === 'project' ? 'project' : 'single',
      units: raw.units || 'ft-in',
      data: raw,
    });
    setPlans((prev) => [created, ...prev]);
    setActivePlan(created);
    window.history.replaceState(null, '', `?plan=${encodeURIComponent(created.id)}`);
  };

  const handleDuplicate = async (planId: string) => {
    const copy = await duplicatePlan(planId);
    if (copy) await refreshPlans();
  };

  const handleRenameFromDash = async (planId: string, name: string) => {
    const target = plans.find((p) => p.id === planId);
    if (!target) return;
    await savePlan({ ...target, name });
    await refreshPlans();
  };

  const handleTogglePin = async (plan: Plan) => {
    await savePlan({ ...plan, pinned: !plan.pinned });
    await refreshPlans();
  };

  const handleDelete = async (planId: string) => {
    await deletePlan(planId);
    await refreshPlans();
  };

  if (activePlan) {
    return <EditorWorkspace initialPlan={activePlan} onBack={backToDashboard} />;
  }

  return (
    <>
      <Dashboard
        plans={plans}
        loading={loading}
        onOpenPlan={openPlan}
        onNewPlanClick={() => setNewModalOpen(true)}
        onImportJsonPlan={handleImportJsonPlan}
        onDuplicatePlan={handleDuplicate}
        onRenamePlan={handleRenameFromDash}
        onTogglePin={handleTogglePin}
        onDeletePlan={handleDelete}
      />
      <NewPlanModal
        open={newModalOpen}
        onClose={() => setNewModalOpen(false)}
        onCreate={handleCreatePlan}
      />
    </>
  );
};

const EditorWorkspace: React.FC<{ initialPlan: Plan; onBack: () => void }> = ({
  initialPlan,
  onBack,
}) => {
  const store = usePlanStore(initialPlan);
  const [zoomPct, setZoomPct] = useState(115);
  const [fitKey, setFitKey] = useState(0);
  const [exportOpen, setExportOpen] = useState(false);
  const [cmdOpen, setCmdOpen] = useState(false);

  // Optional URL deep-link inspection support (?tool=furniture, ?export=1, ?select=furniture:0)
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const reqTool = params.get('tool');
    if (reqTool === 'furniture') {
      store.setActiveCatalogId(FURNITURE_CATALOG[0].id);
      store.setTool('furniture');
    } else if (reqTool === 'door' || reqTool === 'window' || reqTool === 'room') {
      store.setTool(reqTool);
    }
    if (params.get('export') === '1') {
      setExportOpen(true);
    }
    const selParam = params.get('select');
    if (selParam === 'furniture' && store.activeFloor.furniture[0]) {
      store.setSelection({ type: 'furniture', id: store.activeFloor.furniture[0].id });
    } else if (selParam === 'opening' && store.activeFloor.openings[0]) {
      store.setSelection({ type: 'opening', id: store.activeFloor.openings[0].id });
    }
  }, [initialPlan.id]);

  // Global SpacePlanner keyboard shortcuts
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName;
      const inInput = tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT';

      // Ctrl+K / Cmd+K Command Palette works everywhere
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setCmdOpen((v) => !v);
        return;
      }

      // Undo / Redo always active outside inputs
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

      if (inInput || exportOpen || cmdOpen) return;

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
        const item = store.activeFloor.furniture.find((f) => f.id === store.selection?.id);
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

  return (
    <div className="editor-shell">
      <TopBar
        planName={store.plan.name}
        saveStatus={store.saveStatus}
        floors={store.plan.floors}
        activeFloorId={store.plan.activeFloorId}
        units={store.plan.units}
        zoomPct={zoomPct}
        canUndo={store.canUndo}
        canRedo={store.canRedo}
        onBackToDashboard={onBack}
        onRenamePlan={store.renamePlan}
        onSelectFloor={store.selectFloor}
        onAddFloor={store.addFloor}
        onUndo={store.undo}
        onRedo={store.redo}
        onZoomChange={setZoomPct}
        onFitView={() => setFitKey((k) => k + 1)}
        onUnitsChange={store.setUnits}
        onOpenCommandPalette={() => setCmdOpen(true)}
        onOpenExport={() => setExportOpen(true)}
      />

      <div className="editor-workspace">
        <LeftToolbar
          tool={store.tool}
          onSelectTool={(t) => {
            if (t !== 'select') store.setSelection(null);
            store.setTool(t);
          }}
          onOpenFurnitureCategory={handleOpenFurnitureCategory}
        />

        <SlideOutDrawer
          tool={store.tool}
          units={store.plan.units}
          activeDoorStyleId={store.activeDoorStyleId}
          activeWindowStyleId={store.activeWindowStyleId}
          activeCatalogId={store.activeCatalogId}
          furnitureCategory={store.furnitureCategoryFilter}
          onSelectDoorStyle={(id) => store.setActiveDoorStyleId(id)}
          onSelectWindowStyle={(id) => store.setActiveWindowStyleId(id)}
          onSelectCatalogItem={(id) => store.setActiveCatalogId(id)}
          onFurnitureCategoryChange={store.setFurnitureCategoryFilter}
          onClose={() => store.setTool('select')}
        />

        <FloorPlanCanvas
          floor={store.activeFloor}
          units={store.plan.units}
          layers={store.plan.layers}
          tool={store.tool}
          setTool={store.setTool}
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

        <RightInspector
          floor={store.activeFloor}
          units={store.plan.units}
          layers={store.plan.layers}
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
        />
      </div>

      <ExportModal
        open={exportOpen}
        plan={store.plan}
        onClose={() => setExportOpen(false)}
      />

      <CommandPalette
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
      />
    </div>
  );
};
