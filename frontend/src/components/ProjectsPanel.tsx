import { useEffect, useRef, useState, type FormEvent } from 'react';
import { ChevronRight, FolderPlus, Trash2 } from 'lucide-react';
import {
  ArtemusApiError,
  createArtemusProject,
  deleteArtemusProject,
  listArtemusProjects,
} from '../api/artemusClient';
import type { ArtemusProject, AuthSession } from '../types/artemus';
import ArtemusProjectPanel from './ArtemusProjectPanel';

interface ProjectsPanelProps {
  session: AuthSession;
}

type ProjectField = 'nombre' | 'descripcion';
const PROJECT_REFRESH_MS = 5_000;

function getErrorMessage(error: unknown): string {
  if (error instanceof ArtemusApiError) {
    return error.message;
  }
  return 'No se pudo conectar con Artemus. Inténtalo de nuevo.';
}

function formatDate(isoDate: string): string {
  const date = new Date(isoDate);
  return Number.isNaN(date.getTime()) ? '' : date.toLocaleDateString('es', { dateStyle: 'medium' });
}

export default function ProjectsPanel({ session }: ProjectsPanelProps) {
  const isOwner = session.usuario.rol === 'PROPIETARIO';
  const [projects, setProjects] = useState<ArtemusProject[] | null>(null);
  const [selected, setSelected] = useState<ArtemusProject | null>(null);
  const [listError, setListError] = useState<string | null>(null);
  const [nombre, setNombre] = useState('');
  const [descripcion, setDescripcion] = useState('');
  const [fieldErrors, setFieldErrors] = useState<Partial<Record<ProjectField, string>>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [isCreating, setIsCreating] = useState(false);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  // A refresh started before a local write must not overwrite the newer result.
  const localRevision = useRef(0);

  useEffect(() => {
    let isActive = true;
    let isRefreshing = false;

    async function refreshProjects() {
      if (isRefreshing) return;
      isRefreshing = true;
      const revision = localRevision.current;
      try {
        const items = await listArtemusProjects();
        if (!isActive || revision !== localRevision.current) return;
        setProjects(items);
        setListError(null);
        setSelected((current) => current
          ? items.find((project) => project.proyecto_id === current.proyecto_id) ?? null
          : null);
      } catch (error: unknown) {
        if (!isActive) return;
        setListError(getErrorMessage(error));
        setProjects((previous) => previous ?? []);
      } finally {
        isRefreshing = false;
      }
    }

    function refreshWhenVisible() {
      if (document.visibilityState === 'visible') void refreshProjects();
    }

    void refreshProjects();
    const interval = window.setInterval(refreshWhenVisible, PROJECT_REFRESH_MS);
    document.addEventListener('visibilitychange', refreshWhenVisible);
    return () => {
      isActive = false;
      window.clearInterval(interval);
      document.removeEventListener('visibilitychange', refreshWhenVisible);
    };
  }, [isOwner]);

  async function handleCreate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setFormError(null);
    if (nombre.trim() === '') {
      setFieldErrors({ nombre: 'Escribe el nombre del proyecto.' });
      return;
    }
    setFieldErrors({});
    setIsCreating(true);
    try {
      const project = await createArtemusProject({ nombre: nombre.trim(), descripcion: descripcion.trim() });
      localRevision.current += 1;
      setProjects((previous) => [project, ...(previous ?? [])]);
      setNombre('');
      setDescripcion('');
      setSelected(project);
    } catch (error: unknown) {
      if (error instanceof ArtemusApiError) {
        setFieldErrors({ nombre: error.campos.nombre, descripcion: error.campos.descripcion });
      }
      setFormError(getErrorMessage(error));
    } finally {
      setIsCreating(false);
    }
  }

  async function handleDelete(project: ArtemusProject) {
    if (!window.confirm(`¿Eliminar el proyecto "${project.nombre}" y su terreno? Esta acción no se puede deshacer.`)) {
      return;
    }
    setDeletingId(project.proyecto_id);
    setListError(null);
    try {
      await deleteArtemusProject(project.proyecto_id);
      localRevision.current += 1;
      setProjects((previous) => (previous ?? []).filter((item) => item.proyecto_id !== project.proyecto_id));
    } catch (error: unknown) {
      setListError(getErrorMessage(error));
    } finally {
      setDeletingId(null);
    }
  }

  if (selected) {
    return (
      <ArtemusProjectPanel
        project={selected}
        readOnly={!isOwner}
        canExport={isOwner
          ? selected.usuario_id === session.usuario.usuario_id
          : session.usuario.rol === 'ARQUITECTO'}
        onBack={() => setSelected(null)}
        onAccepted={(estado) => {
          localRevision.current += 1;
          const actualizado = { ...selected, estado };
          setSelected((actual) => actual?.proyecto_id === actualizado.proyecto_id ? actualizado : actual);
          setProjects((actual) => actual?.map((project) =>
            project.proyecto_id === actualizado.proyecto_id ? actualizado : project
          ) ?? null);
        }}
      />
    );
  }

  return (
    <section className="workspace-card" aria-labelledby="projects-title">
      <header className="workspace-header">
        <p className="eyebrow">Panel de {isOwner ? 'propietario' : 'arquitecto'}</p>
        <h1 id="projects-title">{isOwner ? 'Mis proyectos residenciales' : 'Proyectos para revisión'}</h1>
        <p className="workspace-description">
          {isOwner
            ? 'Crea un proyecto y registra su terreno para preparar la propuesta de tu vivienda.'
            : 'Consulta los proyectos de los propietarios y los datos de su terreno.'}
        </p>
      </header>

      {isOwner && (
        <form className="project-create" onSubmit={(event) => void handleCreate(event)} noValidate>
          <label className="field" htmlFor="proyecto-nombre">
            <span>Nombre del proyecto</span>
            <input
              id="proyecto-nombre"
              value={nombre}
              maxLength={120}
              placeholder="Ej.: Casa familiar en Santa Ana"
              aria-invalid={Boolean(fieldErrors.nombre)}
              aria-describedby={fieldErrors.nombre ? 'proyecto-nombre-error' : undefined}
              onChange={(event) => {
                setNombre(event.currentTarget.value);
                setFieldErrors({});
                setFormError(null);
              }}
            />
            {fieldErrors.nombre && <span className="field-error" id="proyecto-nombre-error">{fieldErrors.nombre}</span>}
          </label>
          <label className="field" htmlFor="proyecto-descripcion">
            <span>Descripción (opcional)</span>
            <input
              id="proyecto-descripcion"
              value={descripcion}
              maxLength={500}
              aria-invalid={Boolean(fieldErrors.descripcion)}
              onChange={(event) => setDescripcion(event.currentTarget.value)}
            />
            {fieldErrors.descripcion && <span className="field-error">{fieldErrors.descripcion}</span>}
          </label>
          <button className="button button-primary" type="submit" disabled={isCreating}>
            <FolderPlus size={16} aria-hidden="true" />
            {isCreating ? 'Creando…' : 'Crear proyecto'}
          </button>
          {formError && <p className="auth-error" role="alert">{formError}</p>}
        </form>
      )}

      {listError && <p className="notice" role="alert">{listError}</p>}
      {projects === null && <p className="loading-state">Cargando proyectos…</p>}
      {projects !== null && projects.length === 0 && !listError && (
        <p className="empty-state">
          {isOwner ? 'Todavía no tienes proyectos. Crea el primero arriba.' : 'Todavía no hay proyectos registrados.'}
        </p>
      )}
      {projects !== null && projects.length > 0 && (
        <ul className="project-list">
          {projects.map((project) => (
            <li key={project.proyecto_id} className="project-item">
              <button className="project-open" type="button" onClick={() => setSelected(project)}>
                <span className="project-name">{project.nombre}</span>
                <span className="project-meta">
                  {isOwner ? '' : `${project.propietario_nombre} · `}
                  {formatDate(project.fecha_creacion)} · {project.estado === 'ACEPTADA_PENDIENTE_REVISION'
                    ? 'Aceptada — Pendiente de revisión' : project.estado}
                </span>
                <ChevronRight size={16} aria-hidden="true" />
              </button>
              {isOwner && (
                <button
                  className="button button-quiet"
                  type="button"
                  aria-label={`Eliminar ${project.nombre}`}
                  disabled={deletingId === project.proyecto_id}
                  onClick={() => void handleDelete(project)}
                >
                  <Trash2 size={15} aria-hidden="true" />
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
