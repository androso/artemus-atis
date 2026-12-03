import React from 'react';
import {
  Armchair,
  ArrowRight,
  DoorOpen,
  Grid2x2,
  Hand,
  Maximize,
  MousePointer2,
  MoveHorizontal,
  PenTool,
  Ruler,
  SquareDashed,
} from 'lucide-react';
import type { ToolType } from '../types/plan';

interface LeftToolbarProps {
  tool: ToolType;
  onSelectTool: (tool: ToolType) => void;
  onOpenFurnitureCategory: (category: string) => void;
}

const QUICK_CATEGORIES = ['Salón', 'Dormitorio', 'Cocina', 'Baño'] as const;

export const LeftToolbar: React.FC<LeftToolbarProps> = ({
  tool,
  onSelectTool,
  onOpenFurnitureCategory,
}) => {
  return (
    <aside className="left-rail" aria-label="Herramientas de diseño">
      {/* Top Select / Hand segmented switch (exact video top left) */}
      <div className="mode-toggle-row">
        <button
          type="button"
          className={`mode-btn ${tool === 'select' ? 'active' : ''}`}
          onClick={() => onSelectTool('select')}
          title="Selección (V / Esc)"
        >
          <MousePointer2 size={14} />
          <span>Selección</span>
        </button>
        <button
          type="button"
          className={`mode-btn ${tool === 'pan' ? 'active' : ''}`}
          onClick={() => onSelectTool('pan')}
          title="Mano / Desplazar (H o Espacio)"
        >
          <Hand size={14} />
          <span>Mano</span>
        </button>
      </div>

      <div className="rail-scroll">
        {/* 01 ESTRUCTURA */}
        <section className="rail-section">
          <div className="rail-section-title">01 ESTRUCTURA</div>
          <button
            type="button"
            className={`rail-tool-btn ${tool === 'wall' ? 'active' : ''}`}
            onClick={() => onSelectTool('wall')}
          >
            <span className="rail-tool-left">
              <PenTool size={15} />
              <span>Pared</span>
            </span>
            <span className="rail-tool-meta">
              <span className="rail-sub">Recta</span>
              <kbd>W</kbd>
            </span>
          </button>

          <button
            type="button"
            className={`rail-tool-btn ${tool === 'room' ? 'active' : ''}`}
            onClick={() => onSelectTool('room')}
          >
            <span className="rail-tool-left">
              <Maximize size={15} />
              <span>Habitación</span>
            </span>
            <span className="rail-tool-meta">
              <span className="rail-sub">Rect.</span>
              <kbd>R</kbd>
            </span>
          </button>
        </section>

        {/* 02 ABERTURAS Y CIRCULACIÓN */}
        <section className="rail-section">
          <div className="rail-section-title">02 ABERTURAS Y CIRCULACIÓN</div>
          <button
            type="button"
            className={`rail-tool-btn ${tool === 'door' ? 'active' : ''}`}
            onClick={() => onSelectTool('door')}
          >
            <span className="rail-tool-left">
              <DoorOpen size={15} />
              <span>Puerta</span>
            </span>
            <kbd>D</kbd>
          </button>

          <button
            type="button"
            className={`rail-tool-btn ${tool === 'window' ? 'active' : ''}`}
            onClick={() => onSelectTool('window')}
          >
            <span className="rail-tool-left">
              <Grid2x2 size={15} />
              <span>Ventana</span>
            </span>
            <kbd>N</kbd>
          </button>

          <button
            type="button"
            className={`rail-tool-btn ${tool === 'passthrough' ? 'active' : ''}`}
            onClick={() => onSelectTool('passthrough')}
          >
            <span className="rail-tool-left">
              <SquareDashed size={15} />
              <span>Vano abierto</span>
            </span>
            <kbd>P</kbd>
          </button>
        </section>

        {/* 03 AMUEBLAR */}
        <section className="rail-section">
          <div className="rail-section-title">03 AMUEBLAR</div>
          <button
            type="button"
            className={`rail-library-cta ${tool === 'furniture' ? 'active' : ''}`}
            onClick={() => onOpenFurnitureCategory('Todos')}
          >
            <span className="rail-tool-left">
              <Armchair size={15} />
              <span>Biblioteca de muebles</span>
            </span>
            <ArrowRight size={14} />
          </button>

          <div className="rail-chips">
            {QUICK_CATEGORIES.map((cat) => (
              <button
                key={cat}
                type="button"
                className="rail-chip"
                onClick={() => onOpenFurnitureCategory(cat)}
              >
                {cat}
              </button>
            ))}
          </div>
        </section>

        {/* 04 MEDIR Y ETIQUETAR */}
        <section className="rail-section">
          <div className="rail-section-title">04 MEDIR Y ETIQUETAR</div>
          <button
            type="button"
            className={`rail-tool-btn ${tool === 'measure' ? 'active' : ''}`}
            onClick={() => onSelectTool('measure')}
          >
            <span className="rail-tool-left">
              <Ruler size={15} />
              <span>Medir</span>
            </span>
            <kbd>M</kbd>
          </button>

          <button
            type="button"
            className={`rail-tool-btn ${tool === 'dimension' ? 'active' : ''}`}
            onClick={() => onSelectTool('dimension')}
          >
            <span className="rail-tool-left">
              <MoveHorizontal size={15} />
              <span>Cota</span>
            </span>
            <kbd>I</kbd>
          </button>
        </section>
      </div>
    </aside>
  );
};
