import React, { useCallback, useEffect, useState } from 'react';
import {
  ArtemusApiError,
  createArtemusProject,
  deleteArtemusProject,
  downloadArtemusExport,
  editVersionLayout,
  getCurrentUser,
  listArtemusProjects,
  listNotificaciones,
  logoutArtemus,
  markNotificationRead,
} from './api/artemusClient';
import {
  createPlan,
  deletePlan,
  duplicatePlan,
  getPlan,
  listPlans,
  savePlan,
} from './api/client';
import { ArtemusProjectPanel } from './components/ArtemusProjectPanel';
import { AuthModal } from './components/AuthModal';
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
import type {
  ArtemusProject,
  ArtemusUser,
  ConflictoEspacial,
  NotificacionArtemus,
  VersionLayout,
} from './types/artemus';
import type { Plan, PlanType, UnitSystem } from './types/plan';
import { artemusVersionToSpacePlan, spacePlanToArtemusSpaces } from './utils/artemusToPlan';
import { FURNITURE_CATALOG } from './utils/catalog';
import { downloadBlob } from './utils/exportClient';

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

  // Artemus US-01..US-05, US-10 state
  const [user, setUser] = useState<ArtemusUser | null>(null);
  const [authModalOpen, setAuthModalOpen] = useState(false);
  const [dashSection, setDashSection] = useState<'plans' | 'projects'>('plans');
  const [artemusProjects, setArtemusProjects] = useState<ArtemusProject[]>([]);
  const [artemusLoading, setArtemusLoading] = useState(false);
  const [activeArtemusProject, setActiveArtemusProject] = useState<ArtemusProject | null>(null);
  const [activeArtemusVersion, setActiveArtemusVersion] = useState<VersionLayout | null>(null);
  const [notifications, setNotifications] = useState<NotificacionArtemus[]>([]);

  const refreshArtemusProjects = useCallback(async (loggedUser: ArtemusUser | null) => {
    if (!loggedUser) {
      setArtemusProjects([]);
      setNotifications([]);
      return;
    }
    setArtemusLoading(true);
    try {
      const [list, notifResp] = await Promise.all([
        listArtemusProjects(),
        listNotificaciones().catch(() => ({ notificaciones: [], no_leidas: 0 })),
      ]);
      setArtemusProjects(list);
      setNotifications(notifResp.notificaciones);
    } catch {
      setArtemusProjects([]);
    } finally {
      setArtemusLoading(false);
    }
  }, []);

  useEffect(() => {
    (async () => {
      const u = await getCurrentUser();
      setUser(u);
      if (u) {
        await refreshArtemusProjects(u);
      }
    })();
  }, [refreshArtemusProjects]);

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

  const handleAuthenticated = async (authenticatedUser: ArtemusUser) => {
    setUser(authenticatedUser);
    setDashSection('projects');
    await refreshArtemusProjects(authenticatedUser);
  };

  const handleLogout = async () => {
    await logoutArtemus();
    setUser(null);
    setArtemusProjects([]);
    setActiveArtemusProject(null);
  };

  const handleCreateArtemusProject = async (nombre: string, descripcion: string) => {
    const created = await createArtemusProject({ nombre, descripcion });
    setArtemusProjects((prev) => [created, ...prev]);
    setActiveArtemusProject(created);
  };

  const handleDeleteArtemusProject = async (projectId: string) => {
    await deleteArtemusProject(projectId);
    setArtemusProjects((prev) => prev.filter((p) => p.id !== projectId));
    if (activeArtemusProject?.id === projectId) {
      setActiveArtemusProject(null);
    }
  };

  const handleMarkNotificationRead = async (notifId: string) => {
    await markNotificationRead(notifId);
    setNotifications((prev) =>
      prev.map((n) => (n.id === notifId ? { ...n, leida: true } : n))
    );
  };

  const handleOpenArtemusVersionInEditor = async (
    project: ArtemusProject,
    version: VersionLayout
  ) => {
    const converted = artemusVersionToSpacePlan(project, version);
    const created = await createPlan({
      name: converted.name,
      planType: 'project',
      units: 'm',
      data: converted,
    });
    setPlans((prev) => [created, ...prev.filter((p) => p.id !== created.id)]);
    setActiveArtemusProject(project);
    setActiveArtemusVersion(version);
    setActivePlan(created);
    window.history.replaceState(null, '', `?plan=${encodeURIComponent(created.id)}`);
  };

  if (activePlan) {
    const isArtemusEdit = Boolean(activeArtemusProject && activeArtemusVersion && user);
    return (
      <EditorWorkspace
        initialPlan={activePlan}
        onBack={async () => {
          setActivePlan(null);
          setActiveArtemusVersion(null);
          window.history.replaceState(null, '', window.location.pathname);
          await refreshPlans();
        }}
        artemusContext={
          isArtemusEdit && activeArtemusProject && activeArtemusVersion && user
            ? {
                project: activeArtemusProject,
                version: activeArtemusVersion,
                readOnly:
                  activeArtemusVersion.estado === 'ACEPTADA' ||
                  user.rol !== 'PROPIETARIO' ||
                  activeArtemusProject.usuario_id !== user.id,
                onSavedNewVersion: (newVer) => setActiveArtemusVersion(newVer),
              }
            : undefined
        }
      />
    );
  }

  if (activeArtemusProject && user) {
    return (
      <ArtemusProjectPanel
        project={activeArtemusProject}
        user={user}
        onBack={async () => {
          setActiveArtemusProject(null);
          await refreshArtemusProjects(user);
        }}
        onOpenVersionInEditor={handleOpenArtemusVersionInEditor}
      />
    );
  }

  return (
    <>
      <Dashboard
        plans={plans}
        loading={loading}
        user={user}
        artemusProjects={artemusProjects}
        artemusLoading={artemusLoading}
        notifications={notifications}
        onMarkNotificationRead={handleMarkNotificationRead}
        activeSection={dashSection}
        onSectionChange={setDashSection}
        onOpenAuth={() => setAuthModalOpen(true)}
        onLogout={handleLogout}
        onOpenArtemusProject={(proj) => setActiveArtemusProject(proj)}
        onCreateArtemusProject={handleCreateArtemusProject}
        onDeleteArtemusProject={handleDeleteArtemusProject}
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
      <AuthModal
        open={authModalOpen}
        onClose={() => setAuthModalOpen(false)}
        onAuthenticated={handleAuthenticated}
      />
    </>
  );
};

interface ArtemusEditorContext {
  project: ArtemusProject;
  version: VersionLayout;
  readOnly: boolean;
  onSavedNewVersion: (newVersion: VersionLayout) => void;
}

const EditorWorkspace: React.FC<{
  initialPlan: Plan;
  onBack: () => void;
  artemusContext?: ArtemusEditorContext;
}> = ({ initialPlan, onBack, artemusContext }) => {
  const store = usePlanStore(initialPlan);
  const [zoomPct, setZoomPct] = useState(115);
  const [fitKey, setFitKey] = useState(0);
  const [exportOpen, setExportOpen] = useState(false);
  const [cmdOpen, setCmdOpen] = useState(false);
  const [artemusSaving, setArtemusSaving] = useState(false);
  const [artemusBannerMsg, setArtemusBannerMsg] = useState<{
    kind: 'ok' | 'err';
    text: string;
    conflictos?: ConflictoEspacial[];
  } | null>(null);

  const handleSaveToArtemus = async () => {
    if (!artemusContext || artemusContext.readOnly) return;
    setArtemusBannerMsg(null);
    setArtemusSaving(true);
    try {
      const espacios = spacePlanToArtemusSpaces(store.plan, artemusContext.version);
      const resp = await editVersionLayout(
        artemusContext.project.id,
        artemusContext.version.id,
        espacios
      );
      artemusContext.onSavedNewVersion(resp.version);
      setArtemusBannerMsg({
        kind: 'ok',
        text: resp.mensaje || `Guardado como nueva versión inmutable (${resp.version.numero || 'nueva'}).`,
      });
    } catch (err) {
      if (err instanceof ArtemusApiError) {
        const conflictos = Array.isArray(err.detalles?.conflictos)
          ? (err.detalles?.conflictos as ConflictoEspacial[])
          : undefined;
        setArtemusBannerMsg({
          kind: 'err',
          text: err.message,
          conflictos,
        });
      } else {
        setArtemusBannerMsg({
          kind: 'err',
          text: err instanceof Error ? err.message : 'Error al validar y guardar en Artemus.',
        });
      }
    } finally {
      setArtemusSaving(false);
    }
  };

  const handleQuickOfficialExport = async (format: 'pdf' | 'dxf') => {
    if (!artemusContext) return;
    setArtemusBannerMsg(null);
    try {
      const { blob, filename } = await downloadArtemusExport(
        artemusContext.project.id,
        format,
        artemusContext.version.id
      );
      downloadBlob(blob, filename);
      setArtemusBannerMsg({ kind: 'ok', text: `Descargado: ${filename}` });
    } catch (err) {
      setArtemusBannerMsg({
        kind: 'err',
        text: err instanceof Error ? err.message : `No se pudo exportar ${format.toUpperCase()}.`,
      });
    }
  };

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

      {artemusContext && (
        <div
          className={`artemus-editor-bar ${
            artemusBannerMsg?.kind === 'err' ? 'has-collision' : ''
          }`}
        >
          <div className="artemus-editor-bar-left">
            <span className="artemus-role-badge">ARTEMUS</span>
            <strong>{artemusContext.project.nombre}</strong>
            <span className="mono">
              {artemusContext.version.codigo_version || artemusContext.version.numero || 'v1.0'}
            </span>
            <span className={`artemus-pill ${artemusContext.readOnly ? 'ok' : 'warn'}`}>
              {artemusContext.readOnly ? 'Solo lectura (congelada)' : 'Edición US-06'}
            </span>
          </div>
          <div className="artemus-editor-bar-right">
            {artemusContext.readOnly ? (
              <>
                {artemusContext.version.estado === 'ACEPTADA' && (
                  <>
                    <button
                      type="button"
                      className="btn-ghost-xs"
                      onClick={() => handleQuickOfficialExport('pdf')}
                    >
                      PDF oficial
                    </button>
                    <button
                      type="button"
                      className="btn-ghost-xs"
                      onClick={() => handleQuickOfficialExport('dxf')}
                    >
                      DXF (CAD 1:1)
                    </button>
                  </>
                )}
              </>
            ) : (
              <button
                type="button"
                className="btn-navy-primary"
                disabled={artemusSaving}
                onClick={handleSaveToArtemus}
              >
                {artemusSaving ? 'Validando colisiones...' : 'Guardar versión en Artemus (US-06)'}
              </button>
            )}
          </div>
          {artemusBannerMsg && (
            <div
              className={`artemus-editor-feedback ${
                artemusBannerMsg.kind === 'err' ? 'err' : 'ok'
              }`}
              role="alert"
            >
              <strong>{artemusBannerMsg.text}</strong>
              {artemusBannerMsg.conflictos && artemusBannerMsg.conflictos.length > 0 && (
                <ul>
                  {artemusBannerMsg.conflictos.map((c, idx) => (
                    <li key={idx}>{c.mensaje}</li>
                  ))}
                </ul>
              )}
            </div>
          )}
        </div>
      )}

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
