import { ArrowLeft } from 'lucide-react';
import type { ArtemusProject } from '../types/artemus';
import TerrenoForm from './TerrenoForm';

interface ArtemusProjectPanelProps {
  project: ArtemusProject;
  readOnly: boolean;
  onBack: () => void;
}

/** Project stages. Only "Terreno" (US-02) exists; later stories enable the rest. */
const STAGES = [
  { id: 'terreno', label: '1. Terreno', enabled: true },
  { id: 'espacios', label: '2. Espacios', enabled: false },
  { id: 'preferencias', label: '3. Preferencias', enabled: false },
  { id: 'resumen', label: '4. Resumen', enabled: false },
  { id: 'propuesta', label: '5. Propuesta 2D', enabled: false },
  { id: 'revision', label: '6. Revisión', enabled: false },
] as const;

export default function ArtemusProjectPanel({ project, readOnly, onBack }: ArtemusProjectPanelProps) {
  return (
    <section className="workspace-card" aria-labelledby="project-title">
      <button className="button button-quiet back-button" type="button" onClick={onBack}>
        <ArrowLeft size={15} aria-hidden="true" /> Proyectos
      </button>

      <header className="workspace-header">
        <p className="eyebrow">{readOnly ? `Proyecto de ${project.propietario_nombre}` : 'Proyecto'}</p>
        <h1 id="project-title">{project.nombre}</h1>
        {project.descripcion && <p className="workspace-description">{project.descripcion}</p>}
      </header>

      <nav className="stage-tabs" aria-label="Etapas del proyecto">
        {STAGES.map((stage) => (
          <button
            key={stage.id}
            type="button"
            className={stage.id === 'terreno' ? 'stage-tab active' : 'stage-tab'}
            aria-current={stage.id === 'terreno' ? 'step' : undefined}
            disabled={!stage.enabled}
            title={stage.enabled ? undefined : 'Disponible próximamente'}
          >
            {stage.label}
          </button>
        ))}
      </nav>

      <TerrenoForm project={project} readOnly={readOnly} />
    </section>
  );
}
