import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  CheckCircle2,
  ClipboardCheck,
  ClipboardList,
  Compass,
  Download,
  FileCode2,
  FileText,
  GitCompare,
  Grid2x2,
  History,
  LayoutDashboard,
  Lock,
  Pencil,
  Plus,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
  Sliders,
  Sparkles,
  Trash2,
} from 'lucide-react';
import {
  ArtemusApiError,
  acceptVersionLayout,
  addEspacio,
  compareVersions,
  deleteEspacio,
  downloadArtemusExport,
  generatePropuesta,
  getFichaAuditoria,
  getPreferencias,
  getPropuesta,
  getResumen,
  getTerreno,
  listEspacios,
  listExportaciones,
  regeneratePropuesta,
  restoreVersionLayout,
  savePreferencias,
  saveTerreno,
  submitRevision,
  updateEspacio,
} from '../api/artemusClient';
import type {
  ArtemusProject,
  ArtemusUser,
  ComparacionVersiones,
  EspacioCatalogoItem,
  EspacioRequerido,
  ExportacionRegistro,
  FichaAuditoria,
  Preferencias,
  PropuestaResponse,
  ResumenProyecto,
  Terreno,
  VersionLayout,
} from '../types/artemus';
import { downloadBlob } from '../utils/exportClient';

type ProjectTab = 'terreno' | 'espacios' | 'preferencias' | 'resumen' | 'propuesta' | 'auditoria';

interface ArtemusProjectPanelProps {
  project: ArtemusProject;
  user: ArtemusUser;
  onBack: () => void;
  onOpenVersionInEditor: (project: ArtemusProject, version: VersionLayout) => void;
}

const DEFAULT_STYLES = [
  'Moderno',
  'Contemporáneo',
  'Minimalista',
  'Tradicional',
  'Tropical',
  'Industrial',
];

export const ArtemusProjectPanel: React.FC<ArtemusProjectPanelProps> = ({
  project,
  user,
  onBack,
  onOpenVersionInEditor,
}) => {
  const isOwner = user.rol === 'PROPIETARIO' && project.usuario_id === user.id;
  const isArchitect = user.rol === 'ARQUITECTO';
  const [tab, setTab] = useState<ProjectTab>(isArchitect ? 'auditoria' : 'terreno');
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [feedback, setFeedback] = useState<{ kind: 'ok' | 'warn' | 'err'; text: string } | null>(
    null
  );

  // US-02: Terreno
  const [terreno, setTerreno] = useState<Terreno>({
    frente: 12,
    fondo: 18,
    area_total: 216,
    orientacion: 'NORTE',
    retiro: 1,
  });
  const [hasTerreno, setHasTerreno] = useState(false);

  // US-03: Espacios
  const [espacios, setEspacios] = useState<EspacioRequerido[]>([]);
  const [catalogo, setCatalogo] = useState<EspacioCatalogoItem[]>([]);
  const [areaSolicitada, setAreaSolicitada] = useState(0);
  const [areaConstruible, setAreaConstruible] = useState<number | null>(null);
  const [sobreocupacionMsg, setSobreocupacionMsg] = useState<string | null>(null);
  const [editingSpaceId, setEditingSpaceId] = useState<string | null>(null);
  const [spaceForm, setSpaceForm] = useState<{
    tipo: string;
    zona: 'social' | 'privada' | 'servicio';
    cantidad: number;
    area_deseada: number;
  }>({
    tipo: 'Sala-Comedor',
    zona: 'social',
    cantidad: 1,
    area_deseada: 26,
  });

  // US-04: Preferencias
  const [estilos, setEstilos] = useState<string[]>(DEFAULT_STYLES);
  const [prefs, setPrefs] = useState<Preferencias>({
    estilo: 'Contemporáneo',
    numero_plantas: 1,
    estacionamientos: 1,
    ampliacion: false,
    distribucion_niveles: {},
  });

  // US-10: Resumen
  const [resumen, setResumen] = useState<ResumenProyecto | null>(null);

  // US-05 / US-06 / US-07 / US-08: Propuesta, versiones y exportaciones
  const [propuestaData, setPropuestaData] = useState<PropuestaResponse | null>(null);
  const [pendientesGen, setPendientesGen] = useState<string[]>([]);
  const [compareV1, setCompareV1] = useState<string>('');
  const [compareV2, setCompareV2] = useState<string>('');
  const [compareResult, setCompareResult] = useState<ComparacionVersiones['comparacion'] | null>(
    null
  );
  const [acceptTarget, setAcceptTarget] = useState<VersionLayout | null>(null);
  const [exportaciones, setExportaciones] = useState<ExportacionRegistro[]>([]);
  const [exportBusy, setExportBusy] = useState<string | null>(null);

  // US-09: Auditoría y revisión técnica
  const [ficha, setFicha] = useState<FichaAuditoria['ficha'] | null>(null);
  const [decision, setDecision] = useState<'APROBADO' | 'REQUIERE_AJUSTES'>('APROBADO');
  const [comentarios, setComentarios] = useState('');

  const loadAll = useCallback(async () => {
    setLoading(true);
    try {
      const [terr, espResp, prefResp, resResp, propResp, expList, audResp] = await Promise.all([
        getTerreno(project.id),
        listEspacios(project.id),
        getPreferencias(project.id),
        getResumen(project.id),
        getPropuesta(project.id),
        listExportaciones(project.id).catch(() => []),
        getFichaAuditoria(project.id).catch(() => null),
      ]);

      if (terr) {
        setTerreno({
          frente: terr.frente,
          fondo: terr.fondo,
          area_total: terr.area_total,
          orientacion: terr.orientacion || 'NORTE',
          retiro: terr.retiro ?? 1,
          area_construible_planta: terr.area_construible_planta,
        });
        setHasTerreno(true);
      } else {
        setHasTerreno(false);
      }

      setEspacios(espResp.espacios || []);
      setCatalogo(espResp.catalogo || []);
      setAreaSolicitada(espResp.area_total_solicitada || 0);
      setAreaConstruible(espResp.area_maxima_construible ?? null);
      setSobreocupacionMsg(espResp.advertencia || null);

      if (prefResp.estilos?.length) setEstilos(prefResp.estilos);
      if (prefResp.preferencias) {
        setPrefs({
          estilo: prefResp.preferencias.estilo || 'Contemporáneo',
          numero_plantas: prefResp.preferencias.numero_plantas || 1,
          estacionamientos: prefResp.preferencias.estacionamientos ?? 0,
          ampliacion: Boolean(prefResp.preferencias.ampliacion),
          distribucion_niveles: prefResp.preferencias.distribucion_niveles || {},
        });
      }

      setResumen(resResp);
      setPropuestaData(propResp);
      setExportaciones(expList);
      if (audResp?.ficha) setFicha(audResp.ficha);
      if (propResp.versiones.length >= 2) {
        setCompareV1(propResp.versiones[propResp.versiones.length - 1].id);
        setCompareV2(propResp.versiones[0].id);
      }
    } catch (err) {
      setFeedback({
        kind: 'err',
        text: err instanceof Error ? err.message : 'Error al cargar los datos del proyecto.',
      });
    } finally {
      setLoading(false);
    }
  }, [project.id]);

  useEffect(() => {
    loadAll();
  }, [loadAll]);

  const refreshSummaryAndSpaces = async () => {
    const [espResp, resResp] = await Promise.all([
      listEspacios(project.id),
      getResumen(project.id),
    ]);
    setEspacios(espResp.espacios || []);
    setAreaSolicitada(espResp.area_total_solicitada || 0);
    setAreaConstruible(espResp.area_maxima_construible ?? null);
    setSobreocupacionMsg(espResp.advertencia || null);
    setResumen(resResp);
  };

  // === Handlers US-02 ===
  const handleSaveTerreno = async (e: React.FormEvent) => {
    e.preventDefault();
    setFeedback(null);
    setSaving(true);
    try {
      const resp = await saveTerreno(project.id, {
        frente: Number(terreno.frente),
        fondo: Number(terreno.fondo),
        area_total: Number(terreno.area_total),
        orientacion: terreno.orientacion,
        retiro: Number(terreno.retiro),
      });
      setHasTerreno(true);
      setTerreno((prev) => ({
        ...prev,
        area_construible_planta: resp.terreno.area_construible_planta,
      }));
      await refreshSummaryAndSpaces();
      setFeedback({
        kind: resp.advertencia ? 'warn' : 'ok',
        text: resp.advertencia
          ? `Terreno guardado con advertencia: ${resp.advertencia}`
          : 'Datos del terreno guardados correctamente.',
      });
    } catch (err) {
      setFeedback({
        kind: 'err',
        text: err instanceof Error ? err.message : 'No se pudo guardar el terreno.',
      });
    } finally {
      setSaving(false);
    }
  };

  // === Handlers US-03 ===
  const handleSaveSpace = async (e: React.FormEvent) => {
    e.preventDefault();
    setFeedback(null);
    setSaving(true);
    try {
      const payload = {
        tipo: spaceForm.tipo.trim(),
        zona: spaceForm.zona,
        cantidad: Number(spaceForm.cantidad),
        area_deseada: Number(spaceForm.area_deseada),
      };
      const resp = editingSpaceId
        ? await updateEspacio(project.id, editingSpaceId, payload)
        : await addEspacio(project.id, payload);
      setEspacios(resp.espacios || []);
      setAreaSolicitada(resp.area_total_solicitada || 0);
      setAreaConstruible(resp.area_maxima_construible ?? null);
      setSobreocupacionMsg(resp.advertencia || null);
      setEditingSpaceId(null);
      setResumen(await getResumen(project.id));
      setFeedback({
        kind: resp.advertencia ? 'warn' : 'ok',
        text: resp.advertencia || 'Programa de espacios actualizado.',
      });
    } catch (err) {
      setFeedback({
        kind: 'err',
        text: err instanceof Error ? err.message : 'Error al guardar el espacio.',
      });
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteSpace = async (espacioId: string) => {
    setFeedback(null);
    setSaving(true);
    try {
      const resp = await deleteEspacio(project.id, espacioId);
      setEspacios(resp.espacios || []);
      setAreaSolicitada(resp.area_total_solicitada || 0);
      setAreaConstruible(resp.area_maxima_construible ?? null);
      setSobreocupacionMsg(resp.advertencia || null);
      setResumen(await getResumen(project.id));
    } catch (err) {
      setFeedback({
        kind: 'err',
        text: err instanceof Error ? err.message : 'Error al eliminar el espacio.',
      });
    } finally {
      setSaving(false);
    }
  };

  const handleQuickAddCatalog = (item: EspacioCatalogoItem) => {
    setEditingSpaceId(null);
    setSpaceForm({
      tipo: item.tipo,
      zona: item.zona,
      cantidad: 1,
      area_deseada: item.area_sugerida,
    });
  };

  // === Handlers US-04 ===
  const handleSavePrefs = async (e: React.FormEvent) => {
    e.preventDefault();
    setFeedback(null);
    setSaving(true);
    try {
      await savePreferencias(project.id, {
        estilo: prefs.estilo,
        numero_plantas: Number(prefs.numero_plantas),
        estacionamientos: Number(prefs.estacionamientos),
        ampliacion: prefs.ampliacion,
        distribucion_niveles: prefs.numero_plantas >= 2 ? prefs.distribucion_niveles : {},
      });
      await refreshSummaryAndSpaces();
      setFeedback({ kind: 'ok', text: 'Preferencias de vivienda guardadas.' });
    } catch (err) {
      setFeedback({
        kind: 'err',
        text: err instanceof Error ? err.message : 'Error al guardar preferencias.',
      });
    } finally {
      setSaving(false);
    }
  };

  // === Handlers US-05 ===
  const handleGenerate = async (regenerate = false) => {
    setFeedback(null);
    setPendientesGen([]);
    setSaving(true);
    try {
      const resp = regenerate
        ? await regeneratePropuesta(project.id)
        : await generatePropuesta(project.id);
      const propResp = await getPropuesta(project.id);
      setPropuestaData(propResp);
      setResumen(await getResumen(project.id));
      const tag = resp.version.codigo_version || resp.version.numero || 'v1.0';
      setFeedback({
        kind: 'ok',
        text: `Propuesta conceptual 2D generada correctamente (${tag}).`,
      });
    } catch (err) {
      if (err instanceof ArtemusApiError && Array.isArray(err.detalles?.pendientes)) {
        setPendientesGen(err.detalles.pendientes as string[]);
      }
      setFeedback({
        kind: 'err',
        text: err instanceof Error ? err.message : 'No se pudo generar la propuesta 2D.',
      });
    } finally {
      setSaving(false);
    }
  };

  // === Handlers US-06: Restaurar y Comparar ===
  const handleRestoreVersion = async (versionId: string) => {
    setFeedback(null);
    setSaving(true);
    try {
      const resp = await restoreVersionLayout(project.id, versionId);
      setPropuestaData(await getPropuesta(project.id));
      setFeedback({ kind: 'ok', text: resp.mensaje });
    } catch (err) {
      setFeedback({
        kind: 'err',
        text: err instanceof Error ? err.message : 'No se pudo restaurar la versión.',
      });
    } finally {
      setSaving(false);
    }
  };

  const handleCompareVersions = async () => {
    if (!compareV1 || !compareV2 || compareV1 === compareV2) return;
    setFeedback(null);
    setSaving(true);
    try {
      const resp = await compareVersions(project.id, compareV1, compareV2);
      setCompareResult(resp.comparacion);
    } catch (err) {
      setFeedback({
        kind: 'err',
        text: err instanceof Error ? err.message : 'No se pudieron comparar las versiones.',
      });
    } finally {
      setSaving(false);
    }
  };

  // === Handlers US-07: Aceptar propuesta ===
  const handleConfirmAccept = async () => {
    if (!acceptTarget) return;
    setFeedback(null);
    setSaving(true);
    try {
      const resp = await acceptVersionLayout(project.id, acceptTarget.id, true);
      setAcceptTarget(null);
      const [propResp, audResp] = await Promise.all([
        getPropuesta(project.id),
        getFichaAuditoria(project.id).catch(() => null),
      ]);
      setPropuestaData(propResp);
      if (audResp?.ficha) setFicha(audResp.ficha);
      setFeedback({
        kind: 'ok',
        text: resp.mensaje || 'Propuesta aceptada y congelada en modo de solo lectura.',
      });
    } catch (err) {
      setAcceptTarget(null);
      setFeedback({
        kind: 'err',
        text: err instanceof Error ? err.message : 'No se pudo aceptar la versión.',
      });
    } finally {
      setSaving(false);
    }
  };

  // === Handlers US-08: Exportar PDF / DXF oficial ===
  const handleOfficialExport = async (format: 'pdf' | 'dxf', versionId?: string) => {
    setFeedback(null);
    setExportBusy(format);
    try {
      const { blob, filename } = await downloadArtemusExport(project.id, format, versionId);
      downloadBlob(blob, filename);
      setExportaciones(await listExportaciones(project.id));
      setFeedback({
        kind: 'ok',
        text: `Archivo ${format.toUpperCase()} descargado: ${filename}`,
      });
    } catch (err) {
      setFeedback({
        kind: 'err',
        text: err instanceof Error ? err.message : `Error al exportar ${format.toUpperCase()}.`,
      });
    } finally {
      setExportBusy(null);
    }
  };

  // === Handlers US-09: Revisión por arquitecto ===
  const handleSubmitRevision = async (e: React.FormEvent) => {
    e.preventDefault();
    setFeedback(null);
    if (decision === 'REQUIERE_AJUSTES' && comentarios.trim().length < 20) {
      setFeedback({
        kind: 'err',
        text: 'Cuando el dictamen es "Requiere Ajustes", ingresa al menos 20 caracteres de observaciones técnicas.',
      });
      return;
    }
    setSaving(true);
    try {
      const resp = await submitRevision(project.id, {
        decision,
        comentarios_tecnicos: comentarios.trim(),
        version_id: ficha?.version_aceptada?.id,
      });
      setComentarios('');
      const [propResp, audResp] = await Promise.all([
        getPropuesta(project.id),
        getFichaAuditoria(project.id).catch(() => null),
      ]);
      setPropuestaData(propResp);
      if (audResp?.ficha) setFicha(audResp.ficha);
      setFeedback({ kind: 'ok', text: resp.mensaje });
    } catch (err) {
      setFeedback({
        kind: 'err',
        text: err instanceof Error ? err.message : 'No se pudo registrar el dictamen.',
      });
    } finally {
      setSaving(false);
    }
  };

  const versions = propuestaData?.versiones || [];
  const acceptedVersion = versions.find((v) => v.estado === 'ACEPTADA') || ficha?.version_aceptada || null;
  const activeVersion: VersionLayout | null =
    versions.find((v) => v.estado === 'BORRADOR' || v.es_activa) ||
    acceptedVersion ||
    versions[0] ||
    null;

  return (
    <div className="dashboard-shell">
      <header className="dash-header">
        <div className="dash-brand">
          <button type="button" className="icon-btn" onClick={onBack} title="Volver al panel">
            <ArrowLeft size={16} />
          </button>
          <div>
            <div className="dash-brand-name">{project.nombre}</div>
            <div className="artemus-project-meta">
              Proyecto Artemus · Estado: <strong>{project.estado}</strong>
              {!isOwner && ' · Solo lectura'}
            </div>
          </div>
        </div>

        <nav className="artemus-step-tabs" aria-label="Etapas del proyecto">
          {(
            [
              ['terreno', '1. Terreno', Compass],
              ['espacios', '2. Espacios', Grid2x2],
              ['preferencias', '3. Preferencias', Sliders],
              ['resumen', '4. Resumen', ClipboardList],
              ['propuesta', '5. Propuesta 2D', Sparkles],
              ['auditoria', '6. Revisión', ClipboardCheck],
            ] as const
          ).map(([id, label, Icon]) => (
            <button
              key={id}
              type="button"
              className={`artemus-step-btn ${tab === id ? 'active' : ''}`}
              onClick={() => {
                setTab(id);
                setFeedback(null);
              }}
            >
              <Icon size={14} />
              <span>{label}</span>
            </button>
          ))}
        </nav>

        <div className="dash-actions">
          {activeVersion && (
            <button
              type="button"
              className="btn-navy-primary"
              onClick={() => onOpenVersionInEditor(project, activeVersion)}
            >
              <LayoutDashboard size={15} />
              <span>Abrir en SpacePlanner 2D</span>
            </button>
          )}
        </div>
      </header>

      <main className="dash-main artemus-main">
        {feedback && (
          <div
            className={`artemus-alert ${
              feedback.kind === 'ok'
                ? 'artemus-alert-ok'
                : feedback.kind === 'warn'
                ? 'artemus-alert-warn'
                : 'artemus-alert-error'
            }`}
            role="status"
          >
            {feedback.text}
          </div>
        )}

        {loading ? (
          <div className="dash-empty">Cargando requisitos del proyecto...</div>
        ) : (
          <>
            {/* US-02: TERRENO */}
            {tab === 'terreno' && (
              <section className="artemus-card">
                <div className="artemus-card-head">
                  <div>
                    <h2>US-02 · Registrar terreno del proyecto</h2>
                    <p>Define frente, fondo, área total y orientación cardinal del lote.</p>
                  </div>
                  {hasTerreno && terreno.area_construible_planta != null && (
                    <span className="artemus-pill ok">
                      Área construible/planta: {terreno.area_construible_planta.toFixed(1)} m²
                    </span>
                  )}
                </div>

                <form className="artemus-form-grid" onSubmit={handleSaveTerreno}>
                  <label className="form-field">
                    <span className="form-label">Frente (m)</span>
                    <input
                      type="number"
                      step="0.1"
                      min="1"
                      className="form-input"
                      disabled={!isOwner}
                      value={terreno.frente}
                      onChange={(e) => {
                        const frente = Number(e.target.value);
                        setTerreno((t) => ({
                          ...t,
                          frente,
                          area_total: Math.round(frente * t.fondo * 100) / 100,
                        }));
                      }}
                      required
                    />
                  </label>

                  <label className="form-field">
                    <span className="form-label">Fondo (m)</span>
                    <input
                      type="number"
                      step="0.1"
                      min="1"
                      className="form-input"
                      disabled={!isOwner}
                      value={terreno.fondo}
                      onChange={(e) => {
                        const fondo = Number(e.target.value);
                        setTerreno((t) => ({
                          ...t,
                          fondo,
                          area_total: Math.round(t.frente * fondo * 100) / 100,
                        }));
                      }}
                      required
                    />
                  </label>

                  <label className="form-field">
                    <span className="form-label">Área total (m²)</span>
                    <input
                      type="number"
                      step="0.1"
                      min="1"
                      className="form-input"
                      disabled={!isOwner}
                      value={terreno.area_total}
                      onChange={(e) =>
                        setTerreno((t) => ({ ...t, area_total: Number(e.target.value) }))
                      }
                      required
                    />
                  </label>

                  <label className="form-field">
                    <span className="form-label">Orientación cardinal del frente</span>
                    <select
                      className="form-select"
                      disabled={!isOwner}
                      value={terreno.orientacion}
                      onChange={(e) =>
                        setTerreno((t) => ({
                          ...t,
                          orientacion: e.target.value as Terreno['orientacion'],
                        }))
                      }
                    >
                      <option value="NORTE">Norte</option>
                      <option value="SUR">Sur</option>
                      <option value="ESTE">Este</option>
                      <option value="OESTE">Oeste</option>
                    </select>
                  </label>

                  <label className="form-field">
                    <span className="form-label">Retiro perimetral (m)</span>
                    <input
                      type="number"
                      step="0.1"
                      min="0"
                      max="5"
                      className="form-input"
                      disabled={!isOwner}
                      value={terreno.retiro}
                      onChange={(e) =>
                        setTerreno((t) => ({ ...t, retiro: Number(e.target.value) }))
                      }
                    />
                  </label>

                  {isOwner && (
                    <div className="artemus-form-actions">
                      <button type="submit" className="btn-navy-primary" disabled={saving}>
                        {saving ? 'Guardando...' : 'Guardar terreno'}
                      </button>
                      <button
                        type="button"
                        className="btn-ghost-sm"
                        onClick={() => setTab('espacios')}
                      >
                        Continuar a Espacios →
                      </button>
                    </div>
                  )}
                </form>
              </section>
            )}

            {/* US-03: ESPACIOS */}
            {tab === 'espacios' && (
              <section className="artemus-card">
                <div className="artemus-card-head">
                  <div>
                    <h2>US-03 · Definir espacios y habitaciones</h2>
                    <p>Selecciona recintos del catálogo zonificado o agrega espacios personalizados.</p>
                  </div>
                  <div className="artemus-area-summary">
                    <span className="artemus-pill">
                      Solicitado: <strong>{areaSolicitada.toFixed(1)} m²</strong>
                    </span>
                    {areaConstruible != null && (
                      <span className={`artemus-pill ${sobreocupacionMsg ? 'warn' : 'ok'}`}>
                        Construible: <strong>{areaConstruible.toFixed(1)} m²</strong>
                      </span>
                    )}
                  </div>
                </div>

                {sobreocupacionMsg && (
                  <div className="artemus-alert artemus-alert-warn">
                    <AlertTriangle size={15} />
                    <span>{sobreocupacionMsg}</span>
                  </div>
                )}

                {isOwner && (
                  <>
                    <div className="artemus-catalog-chips">
                      {catalogo.map((item) => (
                        <button
                          key={item.tipo}
                          type="button"
                          className={`artemus-chip zone-${item.zona}`}
                          onClick={() => handleQuickAddCatalog(item)}
                          title={`Zona ${item.zona} · Mín ${item.area_minima} m²`}
                        >
                          <Plus size={12} />
                          <span>{item.tipo}</span>
                          <small>{item.area_sugerida} m²</small>
                        </button>
                      ))}
                    </div>

                    <form className="artemus-inline-form" onSubmit={handleSaveSpace}>
                      <label className="form-field">
                        <span className="form-label">Espacio</span>
                        <input
                          type="text"
                          className="form-input"
                          value={spaceForm.tipo}
                          onChange={(e) => setSpaceForm({ ...spaceForm, tipo: e.target.value })}
                          required
                        />
                      </label>
                      <label className="form-field">
                        <span className="form-label">Zona</span>
                        <select
                          className="form-select"
                          value={spaceForm.zona}
                          onChange={(e) =>
                            setSpaceForm({
                              ...spaceForm,
                              zona: e.target.value as 'social' | 'privada' | 'servicio',
                            })
                          }
                        >
                          <option value="social">Social</option>
                          <option value="privada">Privada</option>
                          <option value="servicio">Servicio</option>
                        </select>
                      </label>
                      <label className="form-field">
                        <span className="form-label">Cantidad</span>
                        <input
                          type="number"
                          min="1"
                          max="10"
                          className="form-input"
                          value={spaceForm.cantidad}
                          onChange={(e) =>
                            setSpaceForm({ ...spaceForm, cantidad: Number(e.target.value) })
                          }
                          required
                        />
                      </label>
                      <label className="form-field">
                        <span className="form-label">Área c/u (m²)</span>
                        <input
                          type="number"
                          step="0.5"
                          min="2"
                          className="form-input"
                          value={spaceForm.area_deseada}
                          onChange={(e) =>
                            setSpaceForm({ ...spaceForm, area_deseada: Number(e.target.value) })
                          }
                          required
                        />
                      </label>
                      <div className="artemus-inline-submit">
                        <button type="submit" className="btn-navy-primary" disabled={saving}>
                          {editingSpaceId ? 'Actualizar' : 'Agregar'}
                        </button>
                        {editingSpaceId && (
                          <button
                            type="button"
                            className="btn-ghost-xs"
                            onClick={() => setEditingSpaceId(null)}
                          >
                            Cancelar
                          </button>
                        )}
                      </div>
                    </form>
                  </>
                )}

                <table className="artemus-table">
                  <thead>
                    <tr>
                      <th>Espacio</th>
                      <th>Zona</th>
                      <th>Cant.</th>
                      <th>Área c/u</th>
                      <th>Subtotal</th>
                      {isOwner && <th>Acciones</th>}
                    </tr>
                  </thead>
                  <tbody>
                    {espacios.length === 0 ? (
                      <tr>
                        <td colSpan={isOwner ? 6 : 5} className="artemus-empty-cell">
                          Aún no has agregado espacios. Usa el catálogo superior o el formulario.
                        </td>
                      </tr>
                    ) : (
                      espacios.map((esp) => (
                        <tr key={esp.id}>
                          <td>{esp.tipo}</td>
                          <td>
                            <span className={`artemus-zone-badge zone-${esp.zona}`}>
                              {esp.zona}
                            </span>
                          </td>
                          <td>{esp.cantidad}</td>
                          <td className="mono">{esp.area_deseada.toFixed(1)} m²</td>
                          <td className="mono">
                            {(esp.cantidad * esp.area_deseada).toFixed(1)} m²
                          </td>
                          {isOwner && (
                            <td className="artemus-row-actions">
                              <button
                                type="button"
                                className="icon-btn-sm"
                                title="Editar"
                                onClick={() => {
                                  setEditingSpaceId(esp.id);
                                  setSpaceForm({
                                    tipo: esp.tipo,
                                    zona: esp.zona,
                                    cantidad: esp.cantidad,
                                    area_deseada: esp.area_deseada,
                                  });
                                }}
                              >
                                <Pencil size={13} />
                              </button>
                              <button
                                type="button"
                                className="icon-btn-sm danger"
                                title="Eliminar"
                                onClick={() => handleDeleteSpace(esp.id)}
                              >
                                <Trash2 size={13} />
                              </button>
                            </td>
                          )}
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </section>
            )}

            {/* US-04: PREFERENCIAS */}
            {tab === 'preferencias' && (
              <section className="artemus-card">
                <div className="artemus-card-head">
                  <div>
                    <h2>US-04 · Capturar preferencias de vivienda</h2>
                    <p>Estilo arquitectónico, niveles, estacionamiento y previsión de ampliación.</p>
                  </div>
                </div>

                <form className="artemus-form-grid" onSubmit={handleSavePrefs}>
                  <label className="form-field">
                    <span className="form-label">Estilo arquitectónico</span>
                    <select
                      className="form-select"
                      disabled={!isOwner}
                      value={prefs.estilo}
                      onChange={(e) => setPrefs({ ...prefs, estilo: e.target.value })}
                    >
                      {estilos.map((est) => (
                        <option key={est} value={est}>
                          {est}
                        </option>
                      ))}
                    </select>
                  </label>

                  <label className="form-field">
                    <span className="form-label">Número de plantas (1–3)</span>
                    <select
                      className="form-select"
                      disabled={!isOwner}
                      value={prefs.numero_plantas}
                      onChange={(e) =>
                        setPrefs({ ...prefs, numero_plantas: Number(e.target.value) })
                      }
                    >
                      <option value={1}>1 planta</option>
                      <option value={2}>2 plantas</option>
                      <option value={3}>3 plantas</option>
                    </select>
                  </label>

                  <label className="form-field">
                    <span className="form-label">Plazas de estacionamiento</span>
                    <input
                      type="number"
                      min="0"
                      max="10"
                      className="form-input"
                      disabled={!isOwner}
                      value={prefs.estacionamientos}
                      onChange={(e) =>
                        setPrefs({ ...prefs, estacionamientos: Number(e.target.value) })
                      }
                      required
                    />
                  </label>

                  <label className="check-row" style={{ alignSelf: 'end', paddingBottom: 8 }}>
                    <input
                      type="checkbox"
                      disabled={!isOwner}
                      checked={prefs.ampliacion}
                      onChange={(e) => setPrefs({ ...prefs, ampliacion: e.target.checked })}
                    />
                    <span>Dejar previsión para futura ampliación</span>
                  </label>

                  {prefs.numero_plantas >= 2 && espacios.length > 0 && (
                    <div className="artemus-levels-box">
                      <div className="form-label">Distribución preferente por niveles</div>
                      <div className="artemus-levels-grid">
                        {espacios.map((esp) => (
                          <label key={esp.id} className="artemus-level-row">
                            <span>
                              {esp.tipo} ({esp.zona})
                            </span>
                            <select
                              className="form-select"
                              disabled={!isOwner}
                              value={prefs.distribucion_niveles[esp.id] || 1}
                              onChange={(e) =>
                                setPrefs({
                                  ...prefs,
                                  distribucion_niveles: {
                                    ...prefs.distribucion_niveles,
                                    [esp.id]: Number(e.target.value),
                                  },
                                })
                              }
                            >
                              {Array.from({ length: prefs.numero_plantas }, (_, i) => i + 1).map(
                                (lvl) => (
                                  <option key={lvl} value={lvl}>
                                    Planta {lvl}
                                  </option>
                                )
                              )}
                            </select>
                          </label>
                        ))}
                      </div>
                    </div>
                  )}

                  {isOwner && (
                    <div className="artemus-form-actions">
                      <button type="submit" className="btn-navy-primary" disabled={saving}>
                        {saving ? 'Guardando...' : 'Guardar preferencias'}
                      </button>
                      <button
                        type="button"
                        className="btn-ghost-sm"
                        onClick={() => setTab('resumen')}
                      >
                        Revisar Resumen →
                      </button>
                    </div>
                  )}
                </form>
              </section>
            )}

            {/* US-10: RESUMEN */}
            {tab === 'resumen' && resumen && (
              <section className="artemus-card">
                <div className="artemus-card-head">
                  <div>
                    <h2>US-10 · Resumen de requisitos del proyecto</h2>
                    <p>Vista consolidada de terreno, programa arquitectónico y preferencias.</p>
                  </div>
                  <span className={`artemus-pill ${resumen.listo_para_generar ? 'ok' : 'warn'}`}>
                    {resumen.listo_para_generar ? (
                      <>
                        <CheckCircle2 size={14} /> Listo para generar 2D
                      </>
                    ) : (
                      <>
                        <AlertTriangle size={14} /> Faltan requisitos
                      </>
                    )}
                  </span>
                </div>

                {resumen.alertas.length > 0 && (
                  <div className="artemus-alerts-stack">
                    {resumen.alertas.map((a, idx) => (
                      <div key={idx} className="artemus-alert artemus-alert-warn">
                        <AlertTriangle size={15} />
                        <span>{a.mensaje}</span>
                      </div>
                    ))}
                  </div>
                )}

                <div className="artemus-summary-grid">
                  <div className="artemus-summary-box">
                    <div className="artemus-summary-box-head">
                      <h3>Terreno</h3>
                      {isOwner && (
                        <button
                          type="button"
                          className="btn-ghost-xs"
                          onClick={() => setTab('terreno')}
                        >
                          Editar
                        </button>
                      )}
                    </div>
                    {resumen.terreno ? (
                      <ul className="artemus-kv-list">
                        <li>
                          <span>Dimensiones:</span>
                          <strong>
                            {resumen.terreno.frente} m × {resumen.terreno.fondo} m
                          </strong>
                        </li>
                        <li>
                          <span>Área total:</span>
                          <strong>{resumen.terreno.area_total} m²</strong>
                        </li>
                        <li>
                          <span>Orientación:</span>
                          <strong>{resumen.terreno.orientacion}</strong>
                        </li>
                        <li>
                          <span>Retiro:</span>
                          <strong>{resumen.terreno.retiro} m</strong>
                        </li>
                      </ul>
                    ) : (
                      <p className="muted">Terreno aún no registrado.</p>
                    )}
                  </div>

                  <div className="artemus-summary-box">
                    <div className="artemus-summary-box-head">
                      <h3>Preferencias</h3>
                      {isOwner && (
                        <button
                          type="button"
                          className="btn-ghost-xs"
                          onClick={() => setTab('preferencias')}
                        >
                          Editar
                        </button>
                      )}
                    </div>
                    {resumen.preferencias ? (
                      <ul className="artemus-kv-list">
                        <li>
                          <span>Estilo:</span>
                          <strong>{resumen.preferencias.estilo}</strong>
                        </li>
                        <li>
                          <span>Plantas:</span>
                          <strong>{resumen.preferencias.numero_plantas}</strong>
                        </li>
                        <li>
                          <span>Estacionamientos:</span>
                          <strong>{resumen.preferencias.estacionamientos}</strong>
                        </li>
                        <li>
                          <span>Ampliación futura:</span>
                          <strong>{resumen.preferencias.ampliacion ? 'Sí' : 'No'}</strong>
                        </li>
                      </ul>
                    ) : (
                      <p className="muted">Preferencias aún no registradas.</p>
                    )}
                  </div>

                  <div className="artemus-summary-box full">
                    <div className="artemus-summary-box-head">
                      <h3>
                        Programa de espacios ({resumen.totales.total_espacios} recintos ·{' '}
                        {resumen.totales.area_solicitada.toFixed(1)} m²)
                      </h3>
                      {isOwner && (
                        <button
                          type="button"
                          className="btn-ghost-xs"
                          onClick={() => setTab('espacios')}
                        >
                          Editar
                        </button>
                      )}
                    </div>
                    <table className="artemus-table compact">
                      <thead>
                        <tr>
                          <th>Espacio</th>
                          <th>Zona</th>
                          <th>Cant.</th>
                          <th>Área deseada</th>
                          <th>Subtotal</th>
                        </tr>
                      </thead>
                      <tbody>
                        {resumen.espacios.map((e) => (
                          <tr key={e.id}>
                            <td>{e.tipo}</td>
                            <td>{e.zona}</td>
                            <td>{e.cantidad}</td>
                            <td className="mono">{e.area_deseada.toFixed(1)} m²</td>
                            <td className="mono">
                              {(e.cantidad * e.area_deseada).toFixed(1)} m²
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>

                <div className="artemus-form-actions" style={{ marginTop: 16 }}>
                  <button
                    type="button"
                    className="btn-navy-primary"
                    onClick={() => setTab('propuesta')}
                  >
                    <Sparkles size={15} />
                    <span>Ir a Generación 2D →</span>
                  </button>
                </div>
              </section>
            )}

            {/* US-05: GENERAR PROPUESTA 2D */}
            {tab === 'propuesta' && (
              <section className="artemus-card">
                <div className="artemus-card-head">
                  <div>
                    <h2>US-05 · Generar propuesta conceptual 2D</h2>
                    <p>
                      Genera automáticamente una distribución 2D sin solapes y ábrela en el editor
                      interactivo SpacePlanner 2D.
                    </p>
                  </div>
                  {isOwner && (
                    <div className="artemus-btn-group">
                      <button
                        type="button"
                        className="btn-navy-primary"
                        disabled={saving}
                        onClick={() => handleGenerate(false)}
                      >
                        <Sparkles size={15} />
                        <span>
                          {saving
                            ? 'Generando...'
                            : activeVersion
                            ? 'Generar nueva propuesta'
                            : 'Generar propuesta 2D'}
                        </span>
                      </button>
                      {activeVersion && (
                        <button
                          type="button"
                          className="btn-ghost-sm"
                          disabled={saving}
                          onClick={() => handleGenerate(true)}
                        >
                          <RefreshCw size={14} />
                          <span>Regenerar alternativa</span>
                        </button>
                      )}
                    </div>
                  )}
                </div>

                {pendientesGen.length > 0 && (
                  <div className="artemus-alert artemus-alert-error">
                    <div>
                      <strong>Requisitos pendientes para generar:</strong>
                      <ul style={{ margin: '6px 0 0 18px' }}>
                        {pendientesGen.map((p, idx) => (
                          <li key={idx}>{p}</li>
                        ))}
                      </ul>
                    </div>
                  </div>
                )}

                {activeVersion ? (
                  <div className="artemus-proposal-result">
                    <div className="artemus-proposal-banner">
                      <div>
                        <div className="artemus-proposal-title">
                          Versión activa:{' '}
                          <strong>
                            {activeVersion.codigo_version || activeVersion.numero || 'v1.0'}
                          </strong>
                          <span className="artemus-pill ok" style={{ marginLeft: 8 }}>
                            {activeVersion.estado}
                          </span>
                        </div>
                        <p className="muted">
                          {activeVersion.geometria.espacios.length} recintos ·{' '}
                          {activeVersion.geometria.numero_plantas} planta(s) ·{' '}
                          {activeVersion.geometria.puertas.length} puertas ·{' '}
                          {activeVersion.geometria.ventanas.length} ventanas
                        </p>
                      </div>
                      <div className="artemus-btn-group">
                        {isOwner && activeVersion.estado === 'BORRADOR' && (
                          <button
                            type="button"
                            className="btn-ghost-sm"
                            disabled={saving}
                            onClick={() => setAcceptTarget(activeVersion)}
                          >
                            <Lock size={14} />
                            <span>Aceptar propuesta (US-07)</span>
                          </button>
                        )}
                        <button
                          type="button"
                          className="btn-navy-primary"
                          onClick={() => onOpenVersionInEditor(project, activeVersion)}
                        >
                          <LayoutDashboard size={15} />
                          <span>
                            {activeVersion.estado === 'ACEPTADA'
                              ? 'Ver en SpacePlanner 2D (solo lectura)'
                              : 'Editar en SpacePlanner 2D'}
                          </span>
                        </button>
                      </div>
                    </div>

                    {/* US-08: Exportación oficial PDF / DXF */}
                    {acceptedVersion && (
                      <div className="artemus-export-bar">
                        <div>
                          <strong>US-08 · Exportación técnica habilitada</strong>
                          <p className="muted">
                            Versión aceptada{' '}
                            <strong>
                              {acceptedVersion.codigo_version || acceptedVersion.numero}
                            </strong>{' '}
                            congelada en solo lectura. Descarga el PDF oficial o el DXF editable
                            en escala métrica 1:1.
                          </p>
                        </div>
                        <div className="artemus-btn-group">
                          <button
                            type="button"
                            className="btn-navy-primary"
                            disabled={exportBusy !== null}
                            onClick={() => handleOfficialExport('pdf', acceptedVersion.id)}
                          >
                            <FileText size={14} />
                            <span>
                              {exportBusy === 'pdf' ? 'Generando PDF...' : 'Exportar PDF'}
                            </span>
                          </button>
                          <button
                            type="button"
                            className="btn-ghost-sm"
                            disabled={exportBusy !== null}
                            onClick={() => handleOfficialExport('dxf', acceptedVersion.id)}
                          >
                            <FileCode2 size={14} />
                            <span>
                              {exportBusy === 'dxf' ? 'Generando DXF...' : 'Exportar DXF (CAD 1:1)'}
                            </span>
                          </button>
                        </div>
                      </div>
                    )}

                    {/* US-06: Historial inmutable de versiones + comparador */}
                    {versions.length > 0 && (
                      <div className="artemus-versions-wrap">
                        <div className="artemus-summary-box-head">
                          <h3>
                            <History size={15} style={{ verticalAlign: '-2px', marginRight: 6 }} />
                            US-06 · Historial inmutable de versiones ({versions.length})
                          </h3>
                        </div>
                        <table className="artemus-table compact">
                          <thead>
                            <tr>
                              <th>Versión</th>
                              <th>Estado</th>
                              <th>Recintos</th>
                              <th>Fecha</th>
                              <th>Acciones</th>
                            </tr>
                          </thead>
                          <tbody>
                            {versions.map((ver) => {
                              const tag = ver.codigo_version || ver.numero || ver.id.slice(0, 6);
                              const isAccepted = ver.estado === 'ACEPTADA';
                              return (
                                <tr key={ver.id}>
                                  <td className="mono">
                                    <strong>{tag}</strong>
                                  </td>
                                  <td>
                                    <span
                                      className={`artemus-pill ${
                                        isAccepted
                                          ? 'ok'
                                          : ver.estado === 'BORRADOR'
                                          ? 'warn'
                                          : ''
                                      }`}
                                    >
                                      {isAccepted && <Lock size={11} />}
                                      {ver.estado}
                                    </span>
                                  </td>
                                  <td>{ver.geometria.espacios.length}</td>
                                  <td className="muted">
                                    {new Date(ver.creado_en).toLocaleString('es-SV')}
                                  </td>
                                  <td className="artemus-row-actions">
                                    <button
                                      type="button"
                                      className="btn-ghost-xs"
                                      onClick={() => onOpenVersionInEditor(project, ver)}
                                    >
                                      Abrir 2D
                                    </button>
                                    {isOwner && ver.estado !== 'BORRADOR' && (
                                      <button
                                        type="button"
                                        className="btn-ghost-xs"
                                        disabled={saving}
                                        onClick={() => handleRestoreVersion(ver.id)}
                                      >
                                        <RotateCcw size={12} /> Restaurar
                                      </button>
                                    )}
                                    {isOwner && ver.estado === 'BORRADOR' && (
                                      <button
                                        type="button"
                                        className="btn-ghost-xs"
                                        disabled={saving}
                                        onClick={() => setAcceptTarget(ver)}
                                      >
                                        <Lock size={12} /> Aceptar
                                      </button>
                                    )}
                                  </td>
                                </tr>
                              );
                            })}
                          </tbody>
                        </table>

                        {versions.length >= 2 && (
                          <div className="artemus-compare-bar">
                            <GitCompare size={15} />
                            <select
                              className="form-select"
                              value={compareV1}
                              onChange={(e) => setCompareV1(e.target.value)}
                            >
                              {versions.map((v) => (
                                <option key={v.id} value={v.id}>
                                  {v.codigo_version || v.numero} ({v.estado})
                                </option>
                              ))}
                            </select>
                            <span>vs.</span>
                            <select
                              className="form-select"
                              value={compareV2}
                              onChange={(e) => setCompareV2(e.target.value)}
                            >
                              {versions.map((v) => (
                                <option key={v.id} value={v.id}>
                                  {v.codigo_version || v.numero} ({v.estado})
                                </option>
                              ))}
                            </select>
                            <button
                              type="button"
                              className="btn-ghost-sm"
                              disabled={saving || !compareV1 || !compareV2 || compareV1 === compareV2}
                              onClick={handleCompareVersions}
                            >
                              Comparar
                            </button>
                          </div>
                        )}

                        {compareResult && (
                          <div className="artemus-compare-result">
                            <strong>
                              Comparación {compareResult.v1} → {compareResult.v2}
                            </strong>
                            {compareResult.resumen && <p className="muted">{compareResult.resumen}</p>}
                            {compareResult.cambios && compareResult.cambios.length > 0 && (
                              <table className="artemus-table compact">
                                <thead>
                                  <tr>
                                    <th>Recinto</th>
                                    <th>Área V1</th>
                                    <th>Área V2</th>
                                    <th>Δ Área</th>
                                  </tr>
                                </thead>
                                <tbody>
                                  {compareResult.cambios.map((c, idx) => (
                                    <tr key={idx}>
                                      <td>{c.nombre}</td>
                                      <td className="mono">{(c.area_v1 ?? 0).toFixed(2)} m²</td>
                                      <td className="mono">{(c.area_v2 ?? 0).toFixed(2)} m²</td>
                                      <td className="mono">
                                        {(c.delta_area ?? 0) >= 0 ? '+' : ''}
                                        {(c.delta_area ?? 0).toFixed(2)} m²
                                      </td>
                                    </tr>
                                  ))}
                                </tbody>
                              </table>
                            )}
                          </div>
                        )}
                      </div>
                    )}

                    {exportaciones.length > 0 && (
                      <div className="artemus-versions-wrap">
                        <h3>
                          <Download size={14} style={{ verticalAlign: '-2px', marginRight: 6 }} />
                          Historial de exportaciones ({exportaciones.length})
                        </h3>
                        <table className="artemus-table compact">
                          <thead>
                            <tr>
                              <th>Formato</th>
                              <th>Archivo</th>
                              <th>Fecha</th>
                            </tr>
                          </thead>
                          <tbody>
                            {exportaciones.map((ex) => (
                              <tr key={ex.id}>
                                <td>
                                  <span className="artemus-pill">{ex.formato}</span>
                                </td>
                                <td className="mono">{ex.nombre_archivo}</td>
                                <td className="muted">
                                  {new Date(ex.fecha_exportacion).toLocaleString('es-SV')}
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    )}

                    {activeVersion.geometria.balance_areas && (
                      <div className="artemus-balance-wrap">
                        <h3>Balance dimensional (Solicitado vs. Obtenido)</h3>
                        <div className="artemus-balance-kpis">
                          <div className="artemus-kpi">
                            <span>Solicitado</span>
                            <strong className="mono">
                              {activeVersion.geometria.balance_areas.total_solicitada.toFixed(2)} m²
                            </strong>
                          </div>
                          <div className="artemus-kpi">
                            <span>Obtenido</span>
                            <strong className="mono">
                              {activeVersion.geometria.balance_areas.total_obtenida.toFixed(2)} m²
                            </strong>
                          </div>
                          <div className="artemus-kpi">
                            <span>Circulación</span>
                            <strong className="mono">
                              {activeVersion.geometria.balance_areas.total_circulacion.toFixed(2)} m²
                            </strong>
                          </div>
                          <div className="artemus-kpi">
                            <span>Total construido</span>
                            <strong className="mono">
                              {activeVersion.geometria.balance_areas.total_construida.toFixed(2)} m²
                            </strong>
                          </div>
                        </div>

                        <table className="artemus-table compact">
                          <thead>
                            <tr>
                              <th>Recinto</th>
                              <th>Zona</th>
                              <th>Planta</th>
                              <th>Solicitado</th>
                              <th>Obtenido</th>
                              <th>Diferencia</th>
                            </tr>
                          </thead>
                          <tbody>
                            {activeVersion.geometria.balance_areas.detalle.map((row) => (
                              <tr key={row.id}>
                                <td>{row.nombre}</td>
                                <td>{row.zona}</td>
                                <td>P{row.planta}</td>
                                <td className="mono">{row.area_solicitada.toFixed(2)} m²</td>
                                <td className="mono">{row.area_obtenida.toFixed(2)} m²</td>
                                <td className="mono">
                                  {row.diferencia >= 0 ? '+' : ''}
                                  {row.diferencia.toFixed(2)} m²
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    )}
                  </div>
                ) : (
                  <div className="dash-empty">
                    Aún no hay una propuesta 2D generada para este proyecto. Completa Terreno,
                    Espacios y Preferencias y haz clic en <strong>Generar propuesta 2D</strong>.
                  </div>
                )}
              </section>
            )}

            {/* US-09: REVISIÓN POR ARQUITECTO */}
            {tab === 'auditoria' && (
              <section className="artemus-card">
                <div className="artemus-card-head">
                  <div>
                    <h2>US-09 · Consola de Auditoría y Revisión Técnica</h2>
                    <p>
                      Ficha técnica consolidada, plano aceptado y dictámenes formales emitidos por
                      el arquitecto colegiado.
                    </p>
                  </div>
                  {ficha?.version_aceptada && (
                    <div className="artemus-btn-group">
                      <button
                        type="button"
                        className="btn-navy-primary"
                        onClick={() => onOpenVersionInEditor(project, ficha.version_aceptada!)}
                      >
                        <LayoutDashboard size={14} />
                        <span>Inspeccionar plano en SpacePlanner 2D</span>
                      </button>
                      <button
                        type="button"
                        className="btn-ghost-sm"
                        disabled={exportBusy !== null}
                        onClick={() => handleOfficialExport('pdf', ficha.version_aceptada!.id)}
                      >
                        <FileText size={14} />
                        <span>PDF</span>
                      </button>
                      <button
                        type="button"
                        className="btn-ghost-sm"
                        disabled={exportBusy !== null}
                        onClick={() => handleOfficialExport('dxf', ficha.version_aceptada!.id)}
                      >
                        <FileCode2 size={14} />
                        <span>DXF</span>
                      </button>
                    </div>
                  )}
                </div>

                {!ficha?.version_aceptada ? (
                  <div className="artemus-alert artemus-alert-warn">
                    <AlertTriangle size={15} />
                    <span>
                      Este proyecto aún no tiene una propuesta aceptada por el propietario. Una vez
                      aceptada (US-07), se habilitará la auditoría técnica y los dictámenes.
                    </span>
                  </div>
                ) : (
                  <>
                    <div className="artemus-summary-grid" style={{ marginBottom: 18 }}>
                      <div className="artemus-summary-box">
                        <h3>Versión aceptada</h3>
                        <ul className="artemus-kv-list">
                          <li>
                            <span>Versión:</span>
                            <strong className="mono">
                              {ficha.version_aceptada.codigo_version ||
                                ficha.version_aceptada.numero}
                            </strong>
                          </li>
                          <li>
                            <span>Estado propuesta:</span>
                            <strong>{ficha.propuesta?.estado || project.estado}</strong>
                          </li>
                          <li>
                            <span>Recintos:</span>
                            <strong>{ficha.version_aceptada.geometria.espacios.length}</strong>
                          </li>
                        </ul>
                      </div>
                      <div className="artemus-summary-box">
                        <h3>Terreno y preferencias</h3>
                        <ul className="artemus-kv-list">
                          <li>
                            <span>Lote:</span>
                            <strong>
                              {ficha.terreno
                                ? `${ficha.terreno.frente}m × ${ficha.terreno.fondo}m (${ficha.terreno.orientacion})`
                                : 'No registrado'}
                            </strong>
                          </li>
                          <li>
                            <span>Estilo / Plantas:</span>
                            <strong>
                              {ficha.preferencias
                                ? `${ficha.preferencias.estilo} · ${ficha.preferencias.numero_plantas} planta(s)`
                                : 'No registrado'}
                            </strong>
                          </li>
                          <li>
                            <span>Estacionamientos:</span>
                            <strong>{ficha.preferencias?.estacionamientos ?? 0}</strong>
                          </li>
                        </ul>
                      </div>
                    </div>

                    {isArchitect && (
                      <form className="artemus-audit-form" onSubmit={handleSubmitRevision}>
                        <h3>
                          <ShieldCheck size={16} style={{ verticalAlign: '-3px', marginRight: 6 }} />
                          Emitir dictamen técnico
                        </h3>
                        <div className="artemus-form-grid">
                          <label className="form-field">
                            <span className="form-label">Dictamen reglado</span>
                            <select
                              className="form-select"
                              value={decision}
                              onChange={(e) =>
                                setDecision(e.target.value as 'APROBADO' | 'REQUIERE_AJUSTES')
                              }
                            >
                              <option value="APROBADO">Aprobado</option>
                              <option value="REQUIERE_AJUSTES">Requiere Ajustes</option>
                            </select>
                          </label>
                        </div>
                        <label className="form-field" style={{ marginTop: 10 }}>
                          <span className="form-label">
                            Observaciones técnicas{' '}
                            {decision === 'REQUIERE_AJUSTES'
                              ? '(obligatorias, mínimo 20 caracteres)'
                              : '(opcionales)'}
                          </span>
                          <textarea
                            className="form-input"
                            rows={3}
                            placeholder="Detalla la factibilidad constructiva, retiros, ventilación o ajustes requeridos..."
                            value={comentarios}
                            onChange={(e) => setComentarios(e.target.value)}
                            required={decision === 'REQUIERE_AJUSTES'}
                          />
                        </label>
                        <div className="artemus-form-actions" style={{ marginTop: 10 }}>
                          <button type="submit" className="btn-navy-primary" disabled={saving}>
                            {saving ? 'Registrando dictamen...' : 'Registrar dictamen y notificar'}
                          </button>
                        </div>
                      </form>
                    )}
                  </>
                )}

                <div className="artemus-versions-wrap">
                  <h3>Historial de dictámenes ({ficha?.revisiones?.length || 0})</h3>
                  {!ficha?.revisiones?.length ? (
                    <p className="muted">Aún no se han emitido dictámenes técnicos para este proyecto.</p>
                  ) : (
                    <div className="artemus-revisions-list">
                      {ficha.revisiones.map((rev) => (
                        <div key={rev.id} className="artemus-revision-item">
                          <div className="artemus-revision-head">
                            <span
                              className={`artemus-pill ${
                                rev.decision === 'APROBADO' ? 'ok' : 'warn'
                              }`}
                            >
                              {rev.decision === 'APROBADO' ? 'Aprobado' : 'Requiere Ajustes'}
                            </span>
                            <span className="muted">
                              {rev.arquitecto_nombre || 'Arquitecto'} ·{' '}
                              {new Date(rev.fecha_revision).toLocaleString('es-SV')}
                            </span>
                          </div>
                          {rev.comentarios_tecnicos && <p>{rev.comentarios_tecnicos}</p>}
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </section>
            )}
          </>
        )}
      </main>

      {/* US-07: Modal de confirmación explícita para aceptar y congelar versión */}
      {acceptTarget && (
        <div className="artemus-modal-backdrop" role="dialog" aria-modal="true">
          <div className="artemus-confirm-modal">
            <h3>
              <Lock size={16} style={{ verticalAlign: '-2px', marginRight: 6 }} />
              Confirmar aceptación de propuesta (US-07)
            </h3>
            <p>
              ¿Deseas marcar formalmente la versión{' '}
              <strong>{acceptTarget.codigo_version || acceptTarget.numero}</strong> como{' '}
              <strong>Aceptada — Pendiente de revisión</strong>?
            </p>
            <p className="muted">
              Esta versión quedará congelada en modo de solo lectura y se habilitarán la exportación
              PDF/DXF (US-08) y el envío a la bandeja de auditoría del arquitecto (US-09).
            </p>
            <div className="artemus-form-actions" style={{ justifyContent: 'flex-end', marginTop: 16 }}>
              <button
                type="button"
                className="btn-ghost-sm"
                disabled={saving}
                onClick={() => setAcceptTarget(null)}
              >
                Cancelar
              </button>
              <button
                type="button"
                className="btn-navy-primary"
                disabled={saving}
                onClick={handleConfirmAccept}
              >
                {saving ? 'Aceptando...' : 'Sí, aceptar y congelar versión'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
