import { useEffect, useRef, useState, type ChangeEvent, type FormEvent } from 'react';
import {
  Copy,
  FilePlus2,
  FolderOpen,
  Grid2X2,
  List,
  MoreHorizontal,
  Pin,
  Search,
  Share2,
  Star,
  Trash2,
  X,
} from 'lucide-react';
import {
  createPlan,
  deletePlan,
  duplicatePlan,
  listPlanPermissions,
  listPlans,
  savePlan,
  savePlanPermission,
} from '../api/plansClient';
import type { PlanPermission, PlanRecord } from '../api/plansClient';
import { parsePlanBackupText, PlanImportError, validatePlanBackupSize } from '../planos/importValidation';
import type { PlanType, UnitSystem } from '../types/plan';
import NewPlanModal from './NewPlanModal';
import PlanThumbnail from './PlanThumbnail';
import '../styles/planos-dashboard.css';

type PlanFilter = 'all' | 'single' | 'project';
type PlanSort = 'updated' | 'name' | 'created';
interface PlanosDashboardProps {
  refreshToken: number;
  onOpenPlan: (plan: PlanRecord) => void;
}

function messageFor(error: unknown): string {
  if (error instanceof PlanImportError) return error.message;
  return error instanceof Error ? error.message : 'Ocurrió un error al guardar el plano.';
}

function dateLabel(value: string): string {
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? 'Sin fecha'
    : date.toLocaleString('es-SV', { dateStyle: 'medium', timeStyle: 'short' });
}

function planArea(plan: PlanRecord): number {
  return plan.floors.reduce((total, floor) => total + floor.rooms.reduce((sum, room) => {
    return sum + (Number.isFinite(room.areaCm2) ? room.areaCm2 / 10_000 : 0);
  }, 0), 0);
}

function formatArea(value: number): string {
  return `${new Intl.NumberFormat('es-SV', { maximumFractionDigits: 1 }).format(value)} m²`;
}

function planTypeLabel(type: PlanType): string {
  return type === 'project' ? 'Proyecto' : 'Archivo suelto';
}

function planUnitsLabel(units: UnitSystem): string {
  const labels: Record<UnitSystem, string> = {
    'ft-in': 'ft-in',
    m: 'm',
    cm: 'cm',
    mm: 'mm',
    ft: 'ft',
    in: 'in',
  };
  return labels[units];
}

function filterFromValue(value: string): PlanFilter {
  if (value === 'single' || value === 'project') return value;
  return 'all';
}

function sortFromValue(value: string): PlanSort {
  if (value === 'name' || value === 'created') return value;
  return 'updated';
}

function hasEditAccess(plan: PlanRecord): boolean {
  return plan.access === 'owner' || plan.access === 'edit';
}

function sortPinnedFirst(plans: PlanRecord[]): PlanRecord[] {
  return [...plans].sort((first, second) => Number(second.pinned) - Number(first.pinned));
}

function planDeepLink(planId: string): string {
  const query = `?plan=${encodeURIComponent(planId)}`;
  return typeof window === 'undefined' ? query : `${window.location.pathname}${query}`;
}

export default function PlanosDashboard({ refreshToken, onOpenPlan }: PlanosDashboardProps) {
  const [plans, setPlans] = useState<PlanRecord[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [searchTerm, setSearchTerm] = useState('');
  const [planType, setPlanType] = useState<PlanFilter>('all');
  const [sort, setSort] = useState<PlanSort>('updated');
  const [view, setView] = useState<'grid' | 'list'>('grid');
  const [refreshKey, setRefreshKey] = useState(0);
  const [newPlanOpen, setNewPlanOpen] = useState(false);
  const [busyPlanId, setBusyPlanId] = useState<string | null>(null);
  const [menuPlanId, setMenuPlanId] = useState<string | null>(null);
  const [renamingPlanId, setRenamingPlanId] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState('');
  const [sharePlan, setSharePlan] = useState<PlanRecord | null>(null);
  const [sharePermissions, setSharePermissions] = useState<PlanPermission[]>([]);
  const [shareLoading, setShareLoading] = useState(false);
  const [shareBusy, setShareBusy] = useState(false);
  const [shareEmail, setShareEmail] = useState('');
  const [sharePermission, setSharePermission] = useState<'read' | 'edit'>('read');
  const [shareError, setShareError] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const shareDialogRef = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const dialog = shareDialogRef.current;
    if (!dialog) return;
    if (sharePlan && !dialog.open) dialog.showModal();
    else if (!sharePlan && dialog.open) dialog.close();
  }, [sharePlan]);

  useEffect(() => {
    const timer = window.setTimeout(() => setSearchTerm(search.trim()), 220);
    return () => window.clearTimeout(timer);
  }, [search]);

  useEffect(() => {
    let isActive = true;
    setIsLoading(true);
    setLoadError(null);
    listPlans({ search: searchTerm, planType, sort })
      .then((result) => {
        if (!isActive) return;
        setPlans(sortPinnedFirst(result));
        setIsLoading(false);
      })
      .catch((error: unknown) => {
        if (!isActive) return;
        setLoadError(messageFor(error));
        setIsLoading(false);
      });
    return () => {
      isActive = false;
    };
  }, [searchTerm, planType, sort, refreshKey, refreshToken]);

  function refresh() {
    setRefreshKey((current) => current + 1);
  }

  async function handleCreate(input: { name: string; planType: PlanType; units: UnitSystem }) {
    setActionError(null);
    const created = await createPlan(input);
    setPlans((current) => sortPinnedFirst([created, ...current]));
    setNewPlanOpen(false);
    onOpenPlan(created);
  }

  async function handleImport(file: File | undefined) {
    if (!file) return;
    setActionError(null);
    setBusyPlanId('import');
    try {
      validatePlanBackupSize(file.size);
      const parsed = parsePlanBackupText(await file.text());
      const created = await createPlan({
        name: parsed.name,
        planType: parsed.planType,
        units: parsed.units,
        data: parsed,
      });
      setPlans((current) => sortPinnedFirst([created, ...current]));
      onOpenPlan(created);
    } catch (error: unknown) {
      setActionError(messageFor(error));
    } finally {
      setBusyPlanId(null);
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  }

  function startRename(plan: PlanRecord) {
    setMenuPlanId(null);
    setRenamingPlanId(plan.id);
    setRenameDraft(plan.name);
  }

  async function commitRename(plan: PlanRecord) {
    if (renamingPlanId !== plan.id) return;
    const cleanName = renameDraft.trim();
    setRenamingPlanId(null);
    if (!cleanName || cleanName === plan.name) return;
    setBusyPlanId(plan.id);
    setActionError(null);
    try {
      const saved = await savePlan(plan.id, { revision: plan.revision, name: cleanName });
      setPlans((current) => sortPinnedFirst(current.map((item) => item.id === saved.id ? saved : item)));
    } catch (error: unknown) {
      setActionError(messageFor(error));
      refresh();
    } finally {
      setBusyPlanId(null);
    }
  }

  async function handlePin(plan: PlanRecord) {
    setBusyPlanId(plan.id);
    setMenuPlanId(null);
    setActionError(null);
    try {
      const saved = await savePlan(plan.id, { revision: plan.revision, pinned: !plan.pinned });
      setPlans((current) => sortPinnedFirst(current.map((item) => item.id === saved.id ? saved : item)));
    } catch (error: unknown) {
      setActionError(messageFor(error));
      refresh();
    } finally {
      setBusyPlanId(null);
    }
  }

  async function handleDuplicate(plan: PlanRecord) {
    setBusyPlanId(plan.id);
    setMenuPlanId(null);
    setActionError(null);
    try {
      const copy = await duplicatePlan(plan.id);
      setPlans((current) => sortPinnedFirst([copy, ...current]));
      onOpenPlan(copy);
    } catch (error: unknown) {
      setActionError(messageFor(error));
    } finally {
      setBusyPlanId(null);
    }
  }

  async function handleDelete(plan: PlanRecord) {
    if (!window.confirm(`¿Eliminar el plano “${plan.name}”? Esta acción no se puede deshacer.`)) return;
    setBusyPlanId(plan.id);
    setMenuPlanId(null);
    setActionError(null);
    try {
      await deletePlan(plan.id);
      setPlans((current) => current.filter((item) => item.id !== plan.id));
    } catch (error: unknown) {
      setActionError(messageFor(error));
    } finally {
      setBusyPlanId(null);
    }
  }

  async function openShareDialog(plan: PlanRecord) {
    setSharePlan(plan);
    setSharePermissions([]);
    setShareLoading(true);
    setShareError(null);
    setShareEmail('');
    setSharePermission('read');
    setMenuPlanId(null);
    try {
      const permissions = await listPlanPermissions(plan.id);
      setSharePermissions(permissions);
    } catch (error: unknown) {
      setShareError(messageFor(error));
    } finally {
      setShareLoading(false);
    }
  }

  async function reloadSharePermissions(planId: string) {
    const permissions = await listPlanPermissions(planId);
    setSharePermissions(permissions);
  }

  async function saveShare(email: string, permission: 'read' | 'edit' | null) {
    if (!sharePlan) return;
    setShareBusy(true);
    setShareError(null);
    try {
      await savePlanPermission(sharePlan.id, { email, permission });
      await reloadSharePermissions(sharePlan.id);
      setShareEmail('');
    } catch (error: unknown) {
      setShareError(messageFor(error));
    } finally {
      setShareBusy(false);
    }
  }

  async function submitNewShare(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const email = shareEmail.trim();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      setShareError('Escribe la dirección de correo exacta de la persona.');
      return;
    }
    await saveShare(email, sharePermission);
  }

  async function handleFileChange(event: ChangeEvent<HTMLInputElement>) {
    await handleImport(event.currentTarget.files?.[0]);
  }

  return (
    <section className="workspace-card planos-dashboard" aria-labelledby="planos-heading">
      <header className="planos-header">
        <div>
          <p className="eyebrow">SpacePlanner 2D</p>
          <h1 id="planos-heading">Planos libres</h1>
          <p className="workspace-description">Crea, organiza y comparte tus bocetos de distribución.</p>
        </div>
        <div className="planos-header-actions">
          <input ref={fileInputRef} className="sr-only" type="file" accept=".json,application/json" onChange={(event) => void handleFileChange(event)} />
          <button className="button button-outline" type="button" disabled={busyPlanId === 'import'} onClick={() => fileInputRef.current?.click()}>
            <FolderOpen size={15} aria-hidden="true" /> {busyPlanId === 'import' ? 'Importando…' : 'Importar JSON'}
          </button>
          <button className="button button-primary" type="button" onClick={() => setNewPlanOpen(true)}>
            <FilePlus2 size={15} aria-hidden="true" /> Nuevo plano
          </button>
        </div>
      </header>

      {actionError && <p className="notice planos-error" role="alert">{actionError}</p>}
      {loadError && (
        <p className="notice planos-error" role="alert">
          {loadError} <button type="button" className="text-button" onClick={refresh}>Intentar de nuevo</button>
        </p>
      )}

      <div className="planos-toolbar">
        <label className="planos-search" htmlFor="plan-search">
          <Search size={16} aria-hidden="true" />
          <input
            id="plan-search"
            type="search"
            value={search}
            placeholder="Buscar por nombre"
            onChange={(event) => setSearch(event.currentTarget.value)}
          />
        </label>
        <span className="planos-count" aria-live="polite">{plans.length} {plans.length === 1 ? 'plano' : 'planos'}</span>
        <label className="planos-filter" htmlFor="plan-type-filter">
          <span>Tipo</span>
          <select id="plan-type-filter" value={planType} onChange={(event) => setPlanType(filterFromValue(event.currentTarget.value))}>
            <option value="all">Todos los tipos</option>
            <option value="single">Archivo suelto</option>
            <option value="project">Proyecto</option>
          </select>
        </label>
        <label className="planos-filter" htmlFor="plan-sort">
          <span>Orden</span>
          <select id="plan-sort" value={sort} onChange={(event) => setSort(sortFromValue(event.currentTarget.value))}>
            <option value="updated">Última edición</option>
            <option value="name">Nombre A–Z</option>
            <option value="created">Más recientes</option>
          </select>
        </label>
        <div className="planos-view-toggle" role="group" aria-label="Vista de planos">
          <button className={view === 'grid' ? 'active' : ''} type="button" aria-label="Vista de cuadrícula" aria-pressed={view === 'grid'} onClick={() => setView('grid')}>
            <Grid2X2 size={16} aria-hidden="true" />
          </button>
          <button className={view === 'list' ? 'active' : ''} type="button" aria-label="Vista de lista" aria-pressed={view === 'list'} onClick={() => setView('list')}>
            <List size={17} aria-hidden="true" />
          </button>
        </div>
      </div>

      {isLoading && <p className="loading-state">Cargando planos…</p>}
      {!isLoading && plans.length === 0 && !loadError && (
        <div className="planos-empty">
          <span className="planos-empty-icon"><FilePlus2 size={24} aria-hidden="true" /></span>
          <h2>{searchTerm ? 'No encontramos planos' : 'Todavía no tienes planos libres'}</h2>
          <p>{searchTerm ? 'Prueba con otro nombre.' : 'Crea tu primer boceto o importa un archivo JSON.'}</p>
          {!searchTerm && <button className="button button-primary" type="button" onClick={() => setNewPlanOpen(true)}>Crear un plano</button>}
        </div>
      )}

      {!isLoading && plans.length > 0 && (
        <div className={view === 'grid' ? 'planos-grid' : 'planos-list'}>
          {plans.map((plan) => {
            const canEdit = hasEditAccess(plan);
            const isOwner = plan.access === 'owner';
            const area = planArea(plan);
            const isBusy = busyPlanId === plan.id;
            return (
              <article className={`plan-card${plan.pinned ? ' plan-card-pinned' : ''}`} key={plan.id}>
                <button className="plan-card-open" type="button" onClick={() => onOpenPlan(plan)} aria-label={`Abrir ${plan.name}`}>
                  <PlanThumbnail plan={plan} />
                  <span className={`plan-access-badge access-${plan.access}`}>
                    {plan.access === 'owner' ? 'Mío' : plan.access === 'edit' ? 'Puede editar' : 'Solo lectura'}
                  </span>
                  {plan.pinned && <span className="plan-pinned-badge"><Star size={12} fill="currentColor" aria-hidden="true" /> Fijado</span>}
                </button>

                <div className="plan-card-content">
                  <div className="plan-card-title-row">
                    {renamingPlanId === plan.id ? (
                      <form className="plan-rename-form" onSubmit={(event) => { event.preventDefault(); void commitRename(plan); }}>
                        <input
                          autoFocus
                          aria-label="Nuevo nombre del plano"
                          maxLength={120}
                          value={renameDraft}
                          onChange={(event) => setRenameDraft(event.currentTarget.value)}
                          onKeyDown={(event) => {
                            if (event.key === 'Escape') setRenamingPlanId(null);
                          }}
                        />
                        <button className="button button-quiet" type="submit" aria-label="Guardar nombre">Guardar</button>
                        <button className="button button-quiet" type="button" aria-label="Cancelar renombrado" onClick={() => setRenamingPlanId(null)}>
                          <X size={14} aria-hidden="true" />
                        </button>
                      </form>
                    ) : (
                      <button className="plan-card-title" type="button" onClick={() => onOpenPlan(plan)}>{plan.name}</button>
                    )}

                    {(canEdit || isOwner) && (
                      <details className="plan-card-menu" open={menuPlanId === plan.id} onToggle={(event) => {
                        if (!event.currentTarget.open && menuPlanId === plan.id) setMenuPlanId(null);
                      }}>
                        <summary aria-label={`Opciones de ${plan.name}`} onClick={(event) => {
                          event.preventDefault();
                          setMenuPlanId((current) => current === plan.id ? null : plan.id);
                        }}>
                          <MoreHorizontal size={17} aria-hidden="true" />
                        </summary>
                        {menuPlanId === plan.id && (
                          <div className="plan-card-menu-list">
                            <a href={planDeepLink(plan.id)} target="_blank" rel="noreferrer">
                              <FolderOpen size={14} aria-hidden="true" /> Abrir en otra pestaña
                            </a>
                            {canEdit && (
                              <button type="button" onClick={() => startRename(plan)}>
                                <MoreHorizontal size={14} aria-hidden="true" /> Renombrar
                              </button>
                            )}
                            {isOwner && (
                              <button type="button" disabled={isBusy} onClick={() => void handlePin(plan)}>
                                <Pin size={14} aria-hidden="true" /> {plan.pinned ? 'Quitar fijación' : 'Fijar arriba'}
                              </button>
                            )}
                            {canEdit && (
                              <button type="button" disabled={isBusy} onClick={() => void handleDuplicate(plan)}>
                                <Copy size={14} aria-hidden="true" /> Duplicar
                              </button>
                            )}
                            {isOwner && (
                              <button type="button" disabled={isBusy} onClick={() => void openShareDialog(plan)}>
                                <Share2 size={14} aria-hidden="true" /> Compartir
                              </button>
                            )}
                            {isOwner && (
                              <button className="plan-menu-danger" type="button" disabled={isBusy} onClick={() => void handleDelete(plan)}>
                                <Trash2 size={14} aria-hidden="true" /> Eliminar
                              </button>
                            )}
                          </div>
                        )}
                      </details>
                    )}
                  </div>
                  <div className="plan-card-dates">
                    <span>Creado {dateLabel(plan.createdAt)}</span>
                    <span>Actualizado {dateLabel(plan.updatedAt)}</span>
                  </div>
                  <div className="plan-card-tags">
                    <span className="plan-tag">{planTypeLabel(plan.planType)}</span>
                    <span className="plan-tag">{planUnitsLabel(plan.units)}</span>
                    <span className="plan-tag">{plan.floors.length} {plan.floors.length === 1 ? 'planta' : 'plantas'}</span>
                    {area > 0 && <span className="plan-tag">{formatArea(area)}</span>}
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      )}

      <NewPlanModal open={newPlanOpen} onClose={() => setNewPlanOpen(false)} onCreate={handleCreate} />
      {sharePlan && (
        <dialog ref={shareDialogRef} className="planos-dialog share-plan-dialog" aria-labelledby="share-plan-title" onClose={() => setSharePlan(null)} onClick={(event) => {
          if (event.target === event.currentTarget) setSharePlan(null);
        }}>
          <header className="planos-dialog-header">
            <div>
              <p className="eyebrow">Compartir plano</p>
              <h2 id="share-plan-title">{sharePlan.name}</h2>
            </div>
            <button className="button button-quiet" type="button" aria-label="Cerrar" onClick={() => setSharePlan(null)}>
              <X size={16} aria-hidden="true" />
            </button>
          </header>
          <div className="share-plan-body">
            <p className="field-hint">Comparte con la dirección exacta de una cuenta registrada.</p>
            <form className="share-plan-form" onSubmit={(event) => void submitNewShare(event)}>
              <label className="field" htmlFor="share-email">
                <span>Correo electrónico</span>
                <input id="share-email" type="email" autoComplete="email" required value={shareEmail} onChange={(event) => {
                  setShareEmail(event.currentTarget.value);
                  setShareError(null);
                }} />
              </label>
              <label className="field" htmlFor="share-permission">
                <span>Permiso</span>
                <select id="share-permission" value={sharePermission} onChange={(event) => setSharePermission(event.currentTarget.value === 'edit' ? 'edit' : 'read')}>
                  <option value="read">Puede consultar</option>
                  <option value="edit">Puede editar</option>
                </select>
              </label>
              <button className="button button-primary" type="submit" disabled={shareBusy || shareLoading}>
                {shareBusy ? 'Guardando…' : 'Guardar acceso'}
              </button>
            </form>

            {shareError && <p className="auth-error" role="alert">{shareError}</p>}
            <section className="share-permissions-list" aria-labelledby="share-permissions-heading">
              <h3 id="share-permissions-heading">Personas con acceso</h3>
              {shareLoading ? <p className="loading-state">Cargando accesos…</p> : sharePermissions.length === 0 ? (
                <p className="empty-state">Este plano todavía no está compartido.</p>
              ) : (
                <ul>
                  {sharePermissions.map((permission) => (
                    <li key={permission.email}>
                      <span>{permission.email}</span>
                      <span>{permission.permission === 'edit' ? 'Edición' : 'Solo lectura'}</span>
                      <button className="button button-quiet" type="button" disabled={shareBusy} onClick={() => void saveShare(permission.email, null)}>
                        Revocar
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          </div>
        </dialog>
      )}
    </section>
  );
}
