import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Bell,
  Building2,
  Check,
  Copy,
  ExternalLink,
  LayoutGrid,
  List,
  LogIn,
  LogOut,
  MoreHorizontal,
  Pencil,
  Pin,
  Plus,
  Search,
  Star,
  Trash2,
  Upload,
  UserCheck,
} from 'lucide-react';
import type { ArtemusProject, ArtemusUser, NotificacionArtemus } from '../types/artemus';
import type { Plan } from '../types/plan';
import { getFloorBounds, wallNormal } from '../utils/geometry';
import { drawFurnitureSymbol } from '../utils/symbolRenderer';
import { formatArea, UNIT_LABELS } from '../utils/units';

interface DashboardProps {
  plans: Plan[];
  loading: boolean;
  user: ArtemusUser | null;
  artemusProjects: ArtemusProject[];
  artemusLoading: boolean;
  notifications: NotificacionArtemus[];
  onMarkNotificationRead: (notifId: string) => Promise<void>;
  activeSection: 'plans' | 'projects';
  onSectionChange: (section: 'plans' | 'projects') => void;
  onOpenAuth: () => void;
  onLogout: () => void;
  onOpenArtemusProject: (project: ArtemusProject) => void;
  onCreateArtemusProject: (name: string, description: string) => Promise<void>;
  onDeleteArtemusProject: (projectId: string) => Promise<void>;
  onOpenPlan: (planId: string) => void;
  onNewPlanClick: () => void;
  onImportJsonPlan: (rawPlan: Partial<Plan>) => void;
  onDuplicatePlan: (planId: string) => void;
  onRenamePlan: (planId: string, name: string) => void;
  onTogglePin: (plan: Plan) => void;
  onDeletePlan: (planId: string) => void;
}

function relativeTimeEs(iso: string, prefix = ''): string {
  const timestamp = Date.parse(iso);
  if (!Number.isFinite(timestamp)) return 'Fecha no disponible';

  const diffSec = Math.max(0, Math.floor((Date.now() - timestamp) / 1000));
  if (diffSec < 60) return `${prefix}hace unos segundos`;
  const mins = Math.floor(diffSec / 60);
  if (mins < 60) return `${prefix}hace ${mins} min`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${prefix}hace ${hrs} h`;
  const days = Math.floor(hrs / 24);
  return `${prefix}hace ${days} día${days === 1 ? '' : 's'}`;
}

export const Dashboard: React.FC<DashboardProps> = ({
  plans,
  loading,
  user,
  artemusProjects,
  artemusLoading,
  notifications,
  onMarkNotificationRead,
  activeSection,
  onSectionChange,
  onOpenAuth,
  onLogout,
  onOpenArtemusProject,
  onCreateArtemusProject,
  onDeleteArtemusProject,
  onOpenPlan,
  onNewPlanClick,
  onImportJsonPlan,
  onDuplicatePlan,
  onRenamePlan,
  onTogglePin,
  onDeletePlan,
}) => {
  const [search, setSearch] = useState('');
  const [typeFilter, setTypeFilter] = useState<'all' | 'single' | 'project'>('all');
  const [sortBy, setSortBy] = useState<'updated' | 'name' | 'created'>('updated');
  const [viewMode, setViewMode] = useState<'grid' | 'list'>('grid');
  const [openMenuId, setOpenMenuId] = useState<string | null>(null);
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState('');
  const [newProjOpen, setNewProjOpen] = useState(false);
  const [newProjName, setNewProjName] = useState('');
  const [newProjDesc, setNewProjDesc] = useState('');
  const [creatingProj, setCreatingProj] = useState(false);
  const importInputRef = useRef<HTMLInputElement>(null);

  const handleCreateProjectSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newProjName.trim()) return;
    setCreatingProj(true);
    try {
      await onCreateArtemusProject(newProjName.trim(), newProjDesc.trim());
      setNewProjName('');
      setNewProjDesc('');
      setNewProjOpen(false);
    } finally {
      setCreatingProj(false);
    }
  };

  const handleFileImport = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      const text = await file.text();
      const parsed = JSON.parse(text);
      if (parsed && Array.isArray(parsed.floors)) {
        onImportJsonPlan(parsed);
      }
    } catch {
      // Ignore invalid JSON files
    }
  };

  const visiblePlans = useMemo(() => {
    const q = search.trim().toLowerCase();
    const filtered = plans.filter((p) => {
      if (typeFilter !== 'all' && p.planType !== typeFilter) return false;
      if (q && !p.name.toLowerCase().includes(q)) return false;
      return true;
    });
    return [...filtered].sort((a, b) => {
      if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
      if (sortBy === 'name') return a.name.localeCompare(b.name, 'es');
      if (sortBy === 'created') return b.createdAt.localeCompare(a.createdAt);
      return b.updatedAt.localeCompare(a.updatedAt);
    });
  }, [plans, search, sortBy, typeFilter]);

  const startRename = (plan: Plan) => {
    setOpenMenuId(null);
    setRenamingId(plan.id);
    setRenameDraft(plan.name);
  };

  const commitRename = (planId: string) => {
    const trimmed = renameDraft.trim();
    if (trimmed) onRenamePlan(planId, trimmed);
    setRenamingId(null);
  };

  return (
    <div className="dashboard-shell" onClick={() => setOpenMenuId(null)}>
      {/* Top navigation header (exact match to 00:13 in video) */}
      <header className="dash-header">
        <div className="dash-brand">
          <span className="brand-square lg" aria-hidden="true">
            <svg width="16" height="16" viewBox="0 0 16 16" fill="none">
              <path d="M2.5 3.5H13.5V12.5H2.5V3.5Z" stroke="currentColor" strokeWidth="1.6" />
              <path d="M8 3.5V9M8 9H13.5" stroke="currentColor" strokeWidth="1.5" />
            </svg>
          </span>
          <span className="dash-brand-name">SpacePlanner</span>
        </div>

        <nav className="dash-nav" aria-label="Principal">
          <button
            type="button"
            className={`dash-nav-item ${activeSection === 'plans' ? 'active' : ''}`}
            onClick={() => onSectionChange('plans')}
          >
            Planos libres
          </button>
          <button
            type="button"
            className={`dash-nav-item ${activeSection === 'projects' ? 'active' : ''}`}
            onClick={() => onSectionChange('projects')}
          >
            <Building2 size={14} style={{ marginRight: 5, verticalAlign: '-2px' }} />
            Proyectos Artemus
          </button>
        </nav>

        <div className="dash-actions">
          {user ? (
            <div className="artemus-user-chip">
              <UserCheck size={14} />
              <span className="artemus-user-name">{user.nombre_completo}</span>
              <span className="artemus-role-badge">{user.rol}</span>
              <button
                type="button"
                className="icon-btn-sm"
                onClick={onLogout}
                title="Cerrar sesión"
                aria-label="Cerrar sesión"
              >
                <LogOut size={13} />
              </button>
            </div>
          ) : (
            <button type="button" className="btn-ghost-sm" onClick={onOpenAuth}>
              <LogIn size={14} />
              <span>Iniciar sesión</span>
            </button>
          )}
          <input
            ref={importInputRef}
            type="file"
            accept=".json,application/json"
            style={{ display: 'none' }}
            onChange={handleFileImport}
          />
          {activeSection === 'plans' ? (
            <>
              <button
                type="button"
                className="btn-ghost-sm dash-import-btn"
                onClick={() => importInputRef.current?.click()}
                title="Importar archivo de plano (.json)"
              >
                <Upload size={14} />
                <span>Importar JSON</span>
              </button>
              <button type="button" className="btn-navy-primary" onClick={onNewPlanClick}>
                <Plus size={15} />
                <span>Nuevo plano</span>
              </button>
            </>
          ) : (
            user?.rol === 'PROPIETARIO' && (
              <button
                type="button"
                className="btn-navy-primary"
                onClick={() => setNewProjOpen((v) => !v)}
              >
                <Plus size={15} />
                <span>Nuevo proyecto</span>
              </button>
            )
          )}
        </div>
      </header>

      <main className="dash-main">
        {activeSection === 'projects' ? (
          <div className="artemus-projects-section">
            <div className="dash-heading-row">
              <div>
                <h1 className="dash-title">
                  {user?.rol === 'ARQUITECTO'
                    ? 'Consola de Proyectos Residenciales'
                    : 'Mis Proyectos Artemus'}
                </h1>
                <p className="dash-subtitle">
                  Registra terreno, programa de espacios, preferencias y genera propuestas 2D para
                  editar en SpacePlanner.
                </p>
              </div>
            </div>

            {!user ? (
              <div className="artemus-card artemus-auth-cta">
                <Building2 size={32} />
                <h2>Inicia sesión para gestionar proyectos Artemus</h2>
                <p>
                  Usa una cuenta de <strong>Propietario</strong> o <strong>Arquitecto</strong> para
                  registrar terreno (US-02), definir espacios (US-03), preferencias (US-04) y
                  generar layouts conceptuales 2D (US-05).
                </p>
                <button type="button" className="btn-navy-primary" onClick={onOpenAuth}>
                  <LogIn size={15} />
                  <span>Iniciar sesión o registrarse</span>
                </button>
              </div>
            ) : (
              <>
                {notifications.some((n) => !n.leida) && (
                  <div className="artemus-notifs-card">
                    <div className="artemus-notifs-head">
                      <Bell size={15} />
                      <strong>Notificaciones de revisión técnica (US-09)</strong>
                    </div>
                    <div className="artemus-notifs-list">
                      {notifications
                        .filter((n) => !n.leida)
                        .map((n) => (
                          <div key={n.id} className="artemus-notif-row">
                            <span>{n.mensaje}</span>
                            <button
                              type="button"
                              className="btn-ghost-xs"
                              onClick={() => onMarkNotificationRead(n.id)}
                            >
                              <Check size={12} /> Marcar leída
                            </button>
                          </div>
                        ))}
                    </div>
                  </div>
                )}

                {newProjOpen && user.rol === 'PROPIETARIO' && (
                  <form
                    className="artemus-card artemus-new-project-form"
                    onSubmit={handleCreateProjectSubmit}
                  >
                    <h3>Crear nuevo proyecto residencial</h3>
                    <div className="artemus-form-grid">
                      <label className="form-field">
                        <span className="form-label">Nombre del proyecto</span>
                        <input
                          type="text"
                          className="form-input"
                          placeholder="Ej. Casa Residencial San Miguel"
                          value={newProjName}
                          onChange={(e) => setNewProjName(e.target.value)}
                          required
                        />
                      </label>
                      <label className="form-field">
                        <span className="form-label">Descripción breve</span>
                        <input
                          type="text"
                          className="form-input"
                          placeholder="Ej. Vivienda de 1 planta con 3 dormitorios"
                          value={newProjDesc}
                          onChange={(e) => setNewProjDesc(e.target.value)}
                        />
                      </label>
                    </div>
                    <div className="artemus-form-actions">
                      <button
                        type="button"
                        className="btn-ghost-sm"
                        onClick={() => setNewProjOpen(false)}
                      >
                        Cancelar
                      </button>
                      <button type="submit" className="btn-navy-primary" disabled={creatingProj}>
                        {creatingProj ? 'Creando...' : 'Crear proyecto'}
                      </button>
                    </div>
                  </form>
                )}

                {artemusLoading ? (
                  <div className="dash-empty">Cargando proyectos Artemus...</div>
                ) : artemusProjects.length === 0 ? (
                  <div className="dash-empty">
                    No hay proyectos aún.{' '}
                    {user.rol === 'PROPIETARIO' && 'Haz clic en "Nuevo proyecto" para comenzar.'}
                  </div>
                ) : (
                  <div className="artemus-projects-grid">
                    {artemusProjects.map((proj) => (
                      <div key={proj.id} className="artemus-project-card">
                        <div className="artemus-project-card-head">
                          <h3>{proj.nombre}</h3>
                          <span className="artemus-pill">{proj.estado}</span>
                        </div>
                        <p className="artemus-project-desc">
                          {proj.descripcion || 'Proyecto residencial sin descripción.'}
                        </p>
                        <div className="artemus-project-card-foot">
                          <span className="muted">
                            {relativeTimeEs(proj.fecha_creacion, 'Creado ')}
                          </span>
                          <div className="artemus-btn-group">
                            <button
                              type="button"
                              className="btn-navy-primary"
                              onClick={() => onOpenArtemusProject(proj)}
                            >
                              Abrir proyecto
                            </button>
                            {user.rol === 'PROPIETARIO' && proj.usuario_id === user.id && (
                              <button
                                type="button"
                                className="icon-btn-sm danger"
                                title="Eliminar proyecto"
                                onClick={() => onDeleteArtemusProject(proj.id)}
                              >
                                <Trash2 size={14} />
                              </button>
                            )}
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </>
            )}
          </div>
        ) : (
          <>
        <div className="dash-heading-row">
          <div>
            <h1 className="dash-title">Mis planos</h1>
            <p className="dash-subtitle">Todos los planos que has creado.</p>
          </div>
        </div>

        {/* Search, count, filters, sort, grid/list toggle */}
        <div className="dash-toolbar">
          <div className="dash-search-wrap">
            <Search size={15} className="dash-search-icon" />
            <input
              type="search"
              className="dash-search-input"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Buscar planos por nombre..."
            />
          </div>

          <div className="dash-toolbar-right">
            <span className="dash-count">
              {visiblePlans.length} plano{visiblePlans.length === 1 ? '' : 's'}
            </span>

            <select
              className="dash-select"
              value={typeFilter}
              onChange={(e) => setTypeFilter(e.target.value as 'all' | 'single' | 'project')}
              aria-label="Filtrar por tipo"
            >
              <option value="all">Todos los tipos</option>
              <option value="single">Archivo suelto</option>
              <option value="project">Proyecto</option>
            </select>

            <select
              className="dash-select"
              value={sortBy}
              onChange={(e) => setSortBy(e.target.value as 'updated' | 'name' | 'created')}
              aria-label="Ordenar por"
            >
              <option value="updated">Última edición</option>
              <option value="name">Nombre A-Z</option>
              <option value="created">Más recientes</option>
            </select>

            <div className="view-toggle-group">
              <button
                type="button"
                className={viewMode === 'grid' ? 'active' : ''}
                onClick={() => setViewMode('grid')}
                title="Vista de cuadrícula"
                aria-label="Vista de cuadrícula"
              >
                <LayoutGrid size={15} />
              </button>
              <button
                type="button"
                className={viewMode === 'list' ? 'active' : ''}
                onClick={() => setViewMode('list')}
                title="Vista de lista"
                aria-label="Vista de lista"
              >
                <List size={15} />
              </button>
            </div>
          </div>
        </div>

        {/* Skeleton or Plan Cards */}
        {loading ? (
          <div className="plans-grid">
            {[1, 2, 3].map((k) => (
              <div key={k} className="plan-card skeleton" />
            ))}
          </div>
        ) : visiblePlans.length === 0 ? (
          <div className="dash-empty-card">
            <h2>No se encontraron planos</h2>
            <p>Crea un nuevo plano en blanco para empezar a dibujar habitaciones a medida.</p>
            <button type="button" className="btn-navy-primary" onClick={onNewPlanClick}>
              <Plus size={15} />
              <span>Nuevo plano</span>
            </button>
          </div>
        ) : (
          <div className={viewMode === 'grid' ? 'plans-grid' : 'plans-list'}>
            {visiblePlans.map((plan) => {
              const firstFloor = plan.floors[0];
              const totalArea = firstFloor
                ? firstFloor.rooms.reduce((s, r) => s + r.areaCm2, 0)
                : 0;
              return (
                <article
                  key={plan.id}
                  className={`plan-card ${viewMode}`}
                  onClick={() => {
                    if (renamingId !== plan.id) onOpenPlan(plan.id);
                  }}
                >
                  <div className="plan-card-preview">
                    <PlanThumbnail plan={plan} />
                    <span className="plan-owner-badge">Míos</span>
                    {plan.pinned && (
                      <span className="plan-pin-badge" title="Fijado arriba">
                        <Star size={11} fill="currentColor" />
                      </span>
                    )}
                  </div>

                  <div className="plan-card-body">
                    <div className="plan-card-top">
                      {renamingId === plan.id ? (
                        <input
                          type="text"
                          className="plan-rename-input"
                          value={renameDraft}
                          autoFocus
                          onClick={(e) => e.stopPropagation()}
                          onChange={(e) => setRenameDraft(e.target.value)}
                          onBlur={() => commitRename(plan.id)}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') commitRename(plan.id);
                            if (e.key === 'Escape') setRenamingId(null);
                          }}
                        />
                      ) : (
                        <h3 className="plan-card-title">{plan.name}</h3>
                      )}

                      <div className="card-menu-wrap" onClick={(e) => e.stopPropagation()}>
                        <button
                          type="button"
                          className="icon-btn-sm"
                          aria-label="Opciones del plano"
                          onClick={() =>
                            setOpenMenuId(openMenuId === plan.id ? null : plan.id)
                          }
                        >
                          <MoreHorizontal size={15} />
                        </button>
                        {openMenuId === plan.id && (
                          <div className="card-context-menu">
                            <button
                              type="button"
                              onClick={() => {
                                setOpenMenuId(null);
                                window.open(`?plan=${encodeURIComponent(plan.id)}`, '_blank');
                              }}
                            >
                              <ExternalLink size={14} />
                              <span>Abrir en una pestaña nueva</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setOpenMenuId(null);
                                onDuplicatePlan(plan.id);
                              }}
                            >
                              <Copy size={14} />
                              <span>Duplicar</span>
                            </button>
                            <button type="button" onClick={() => startRename(plan)}>
                              <Pencil size={14} />
                              <span>Renombrar</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setOpenMenuId(null);
                                onTogglePin(plan);
                              }}
                            >
                              <Pin size={14} />
                              <span>{plan.pinned ? 'Quitar fijación' : 'Fijar arriba'}</span>
                            </button>
                            <div className="dropdown-divider" />
                            <button
                              type="button"
                              className="danger"
                              onClick={() => {
                                setOpenMenuId(null);
                                onDeletePlan(plan.id);
                              }}
                            >
                              <Trash2 size={14} />
                              <span>Eliminar</span>
                            </button>
                          </div>
                        )}
                      </div>
                    </div>

                    <div className="plan-card-time">{relativeTimeEs(plan.updatedAt)}</div>

                    <div className="plan-card-tags">
                      <span className="plan-tag">
                        {plan.planType === 'project' ? 'Proyecto' : 'Archivo suelto'}
                      </span>
                      <span className="plan-tag mono">{UNIT_LABELS[plan.units].short}</span>
                      {totalArea > 0 && (
                        <span className="plan-tag mono">{formatArea(totalArea, plan.units)}</span>
                      )}
                    </div>
                  </div>
                </article>
              );
            })}
          </div>
        )}
          </>
        )}
      </main>
    </div>
  );
};

/** Live vector mini-canvas thumbnail for each plan card */
const PlanThumbnail: React.FC<{ plan: Plan }> = ({ plan }) => {
  const ref = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = ref.current;
    if (!canvas) return;
    const floor = plan.floors[0];
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const W = 280;
    const H = 160;
    canvas.width = W * dpr;
    canvas.height = H * dpr;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    ctx.save();
    ctx.scale(dpr, dpr);
    ctx.fillStyle = '#f8f7f3';
    ctx.fillRect(0, 0, W, H);

    // Light blueprint dots
    ctx.strokeStyle = '#eceae3';
    ctx.lineWidth = 1;
    for (let x = 20; x < W; x += 20) {
      ctx.beginPath();
      ctx.moveTo(x + 0.5, 0);
      ctx.lineTo(x + 0.5, H);
      ctx.stroke();
    }
    for (let y = 20; y < H; y += 20) {
      ctx.beginPath();
      ctx.moveTo(0, y + 0.5);
      ctx.lineTo(W, y + 0.5);
      ctx.stroke();
    }

    if (!floor || (floor.walls.length === 0 && floor.furniture.length === 0)) {
      ctx.fillStyle = '#c9c6be';
      ctx.strokeStyle = '#c9c6be';
      ctx.lineWidth = 1.5;
      ctx.strokeRect(W / 2 - 22, H / 2 - 26, 44, 52);
      ctx.beginPath();
      ctx.moveTo(W / 2 - 12, H / 2 - 8);
      ctx.lineTo(W / 2 + 12, H / 2 - 8);
      ctx.moveTo(W / 2 - 12, H / 2 + 2);
      ctx.lineTo(W / 2 + 6, H / 2 + 2);
      ctx.stroke();
      ctx.restore();
      return;
    }

    const b = getFloorBounds(floor);
    const pad = 45;
    const spanX = Math.max(80, b.maxX - b.minX + pad * 2);
    const spanY = Math.max(80, b.maxY - b.minY + pad * 2);
    const scale = Math.min((W - 36) / spanX, (H - 30) / spanY);
    const cx = (b.minX + b.maxX) / 2;
    const cy = (b.minY + b.maxY) / 2;

    const toPx = (wx: number, wy: number) => ({
      x: W / 2 + (wx - cx) * scale,
      y: H / 2 + (wy - cy) * scale,
    });

    // Rooms
    for (const r of floor.rooms) {
      if (r.polygon.length < 3) continue;
      ctx.beginPath();
      r.polygon.forEach((p, idx) => {
        const sp = toPx(p.x, p.y);
        if (idx === 0) ctx.moveTo(sp.x, sp.y);
        else ctx.lineTo(sp.x, sp.y);
      });
      ctx.closePath();
      ctx.fillStyle = '#ffffff';
      ctx.fill();
    }

    // Furniture
    for (const item of floor.furniture) {
      const sp = toPx(item.x, item.y);
      ctx.save();
      ctx.translate(sp.x, sp.y);
      ctx.rotate((item.rotation * Math.PI) / 180);
      ctx.scale(scale, scale);
      drawFurnitureSymbol(ctx, item.catalogId, item.widthCm, item.depthCm, item.finish, {
        lineWidth: 0.9 / scale,
      });
      ctx.restore();
    }

    // Walls
    for (const w of floor.walls) {
      const n = wallNormal(w);
      const ht = Math.max(w.thicknessCm / 2, 4 / scale);
      const pts = [
        toPx(w.a.x + n.x * ht, w.a.y + n.y * ht),
        toPx(w.b.x + n.x * ht, w.b.y + n.y * ht),
        toPx(w.b.x - n.x * ht, w.b.y - n.y * ht),
        toPx(w.a.x - n.x * ht, w.a.y - n.y * ht),
      ];
      ctx.beginPath();
      ctx.moveTo(pts[0].x, pts[0].y);
      ctx.lineTo(pts[1].x, pts[1].y);
      ctx.lineTo(pts[2].x, pts[2].y);
      ctx.lineTo(pts[3].x, pts[3].y);
      ctx.closePath();
      ctx.fillStyle = '#c8c6c0';
      ctx.fill();
      ctx.strokeStyle = '#3f4248';
      ctx.lineWidth = 1;
      ctx.stroke();
    }

    ctx.restore();
  }, [plan]);

  return <canvas ref={ref} className="plan-thumb-canvas" />;
};
