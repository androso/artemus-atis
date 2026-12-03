import { useState } from 'react';
import { ArrowLeft } from 'lucide-react';
import type { ArtemusProject } from '../types/artemus';
import EspaciosPanel from './EspaciosPanel';
import PreferenciasPanel from './PreferenciasPanel';
import PropuestaPanel from './PropuestaPanel';
import ResumenPanel from './ResumenPanel';
import TerrenoForm from './TerrenoForm';
import RevisionPanel from './RevisionPanel';

interface ArtemusProjectPanelProps {
  project: ArtemusProject;
  readOnly: boolean;
  canExport: boolean;
  onBack: () => void;
  onAccepted: (estado: string) => void;
}

/** Project stages currently available in the workspace. */
const STAGES = [
  { id: 'terreno', label: '1. Terreno', enabled: true },
  { id: 'espacios', label: '2. Espacios', enabled: true },
  { id: 'preferencias', label: '3. Preferencias', enabled: true },
  { id: 'resumen', label: '4. Resumen', enabled: true },
  { id: 'propuesta', label: '5. Propuesta 2D', enabled: true },
  { id: 'revision', label: '6. Revisión', enabled: true },
] as const;

type Stage = (typeof STAGES)[number]['id'];

export default function ArtemusProjectPanel({ project, readOnly, canExport, onBack, onAccepted }: ArtemusProjectPanelProps) {
  const requisitosCongelados = ['ACEPTADA_PENDIENTE_REVISION', 'APROBADO', 'REQUIERE_AJUSTES'].includes(project.estado);
  const [activeStage, setActiveStage] = useState<Stage>(readOnly ? 'revision' : 'terreno');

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
        {STAGES.map((stage) => {
          const enabled = stage.enabled;
          return (
            <button
              key={stage.id}
              type="button"
              className={stage.id === activeStage ? 'stage-tab active' : 'stage-tab'}
              aria-current={stage.id === activeStage ? 'step' : undefined}
              disabled={!enabled}
              title={enabled ? undefined : 'Disponible próximamente'}
              onClick={() => setActiveStage(stage.id)}
            >
              {stage.label}
            </button>
          );
        })}
      </nav>

      {activeStage === 'terreno' && <TerrenoForm project={project} readOnly={readOnly || requisitosCongelados} />}
      {activeStage === 'espacios' && <EspaciosPanel projectId={project.proyecto_id} readOnly={readOnly || requisitosCongelados} />}
      {activeStage === 'preferencias' && <PreferenciasPanel projectId={project.proyecto_id} readOnly={readOnly || requisitosCongelados} />}
      {activeStage === 'resumen' && (
        <ResumenPanel
          projectId={project.proyecto_id}
          canEdit={!readOnly && !requisitosCongelados}
          onNavigate={(stage) => setActiveStage(stage)}
        />
      )}
      {activeStage === 'propuesta' && (
        <PropuestaPanel key={project.proyecto_id} project={project} readOnly={readOnly} canExport={canExport} onAccepted={onAccepted} />
      )}
      {activeStage === 'revision' && <RevisionPanel key={project.proyecto_id} project={project} isArchitect={readOnly} onReviewed={onAccepted} />}

    </section>
  );
}
