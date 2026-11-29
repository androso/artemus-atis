import React, { useState } from 'react';
import {
  ArrowLeft,
  Check,
  ChevronDown,
  Download,
  Layers,
  Maximize2,
  Minus,
  Plus,
  Redo2,
  Search,
  Undo2,
} from 'lucide-react';
import type { Floor, UnitSystem } from '../types/plan';
import type { SaveStatus } from '../store/usePlanStore';
import { UNIT_LABELS } from '../utils/units';

interface TopBarProps {
  planName: string;
  saveStatus: SaveStatus;
  floors: Floor[];
  activeFloorId: string;
  units: UnitSystem;
  zoomPct: number;
  canUndo: boolean;
  canRedo: boolean;
  onBackToDashboard: () => void;
  onRenamePlan: (name: string) => void;
  onSelectFloor: (floorId: string) => void;
  onAddFloor: () => void;
  onUndo: () => void;
  onRedo: () => void;
  onZoomChange: (pct: number) => void;
  onFitView: () => void;
  onUnitsChange: (units: UnitSystem) => void;
  onOpenCommandPalette: () => void;
  onOpenExport: () => void;
}

export const TopBar: React.FC<TopBarProps> = ({
  planName,
  saveStatus,
  floors,
  activeFloorId,
  units,
  zoomPct,
  canUndo,
  canRedo,
  onBackToDashboard,
  onRenamePlan,
  onSelectFloor,
  onAddFloor,
  onUndo,
  onRedo,
  onZoomChange,
  onFitView,
  onUnitsChange,
  onOpenCommandPalette,
  onOpenExport,
}) => {
  const [editingTitle, setEditingTitle] = useState(false);
  const [draftTitle, setDraftTitle] = useState(planName);
  const [floorMenuOpen, setFloorMenuOpen] = useState(false);
  const [unitsMenuOpen, setUnitsMenuOpen] = useState(false);

  const activeFloor = floors.find((f) => f.id === activeFloorId) || floors[0];

  const commitTitle = () => {
    setEditingTitle(false);
    const trimmed = draftTitle.trim();
    if (trimmed && trimmed !== planName) {
      onRenamePlan(trimmed);
    } else {
      setDraftTitle(planName);
    }
  };

  return (
    <header className="editor-topbar">
      {/* Left: Back, Brand, Title + Save Status, Floor Selector */}
      <div className="topbar-left">
        <button
          type="button"
          className="icon-btn"
          title="Volver a Mis planos"
          aria-label="Volver a Mis planos"
          onClick={onBackToDashboard}
        >
          <ArrowLeft size={16} />
        </button>

        <button
          type="button"
          className="brand-chip"
          onClick={onBackToDashboard}
          title="Ir al panel de planos"
        >
          <span className="brand-square" aria-hidden="true">
            <svg width="14" height="14" viewBox="0 0 16 16" fill="none">
              <path
                d="M2.5 3.5H13.5V12.5H2.5V3.5Z"
                stroke="currentColor"
                strokeWidth="1.6"
              />
              <path d="M8 3.5V9M8 9H13.5" stroke="currentColor" strokeWidth="1.5" />
            </svg>
          </span>
          <span className="brand-wordmark">SpacePlanner</span>
        </button>

        <span className="topbar-sep" />

        <div className="plan-title-block">
          {editingTitle ? (
            <input
              type="text"
              className="plan-title-input"
              value={draftTitle}
              autoFocus
              onChange={(e) => setDraftTitle(e.target.value)}
              onBlur={commitTitle}
              onKeyDown={(e) => {
                if (e.key === 'Enter') commitTitle();
                if (e.key === 'Escape') {
                  setDraftTitle(planName);
                  setEditingTitle(false);
                }
              }}
            />
          ) : (
            <button
              type="button"
              className="plan-title-btn"
              onClick={() => {
                setDraftTitle(planName);
                setEditingTitle(true);
              }}
              title="Haz clic para renombrar el plano"
            >
              {planName}
            </button>
          )}
          <div className="save-status">
            <span className={`save-dot ${saveStatus}`} />
            <span>
              {saveStatus === 'saving' ? 'Guardando cambios...' : 'Todos los cambios guardados'}
            </span>
          </div>
        </div>

        {/* Floor selector pill */}
        <div className="dropdown-wrap">
          <button
            type="button"
            className="pill-select-btn"
            onClick={() => {
              setFloorMenuOpen((v) => !v);
              setUnitsMenuOpen(false);
            }}
          >
            <Layers size={14} />
            <span>{activeFloor?.name || 'Planta baja'}</span>
            <ChevronDown size={13} />
          </button>
          {floorMenuOpen && (
            <div className="dropdown-menu" onMouseLeave={() => setFloorMenuOpen(false)}>
              {floors.map((fl) => (
                <button
                  key={fl.id}
                  type="button"
                  className={`dropdown-item ${fl.id === activeFloorId ? 'active' : ''}`}
                  onClick={() => {
                    onSelectFloor(fl.id);
                    setFloorMenuOpen(false);
                  }}
                >
                  <span>{fl.name}</span>
                  {fl.id === activeFloorId && <Check size={14} />}
                </button>
              ))}
              <div className="dropdown-divider" />
              <button
                type="button"
                className="dropdown-item accent"
                onClick={() => {
                  onAddFloor();
                  setFloorMenuOpen(false);
                }}
              >
                <Plus size={14} />
                <span>Añadir planta</span>
              </button>
            </div>
          )}
        </div>
      </div>

      {/* Center: Mode indicator, Ctrl+K Search, Undo/Redo, Zoom, Units */}
      <div className="topbar-center">
        <div className="view-mode-group" aria-label="Vista actual">
          <span className="view-mode-pill active">2D</span>
        </div>

        <button
          type="button"
          className="topbar-search-btn"
          onClick={onOpenCommandPalette}
          title="Buscar herramientas y muebles (Ctrl+K)"
        >
          <Search size={13} />
          <span>Busca herramientas</span>
          <kbd>Ctrl K</kbd>
        </button>

        <span className="topbar-sep" />

        <div className="btn-group">
          <button
            type="button"
            className="icon-btn"
            disabled={!canUndo}
            onClick={onUndo}
            title="Deshacer (Ctrl+Z)"
            aria-label="Deshacer"
          >
            <Undo2 size={15} />
          </button>
          <button
            type="button"
            className="icon-btn"
            disabled={!canRedo}
            onClick={onRedo}
            title="Rehacer (Ctrl+Shift+Z)"
            aria-label="Rehacer"
          >
            <Redo2 size={15} />
          </button>
        </div>

        <span className="topbar-sep" />

        <div className="zoom-group">
          <button
            type="button"
            className="icon-btn-sm"
            title="Alejar"
            aria-label="Alejar"
            onClick={() => onZoomChange(Math.max(25, Math.round(zoomPct - 15)))}
          >
            <Minus size={14} />
          </button>
          <span className="zoom-readout">{zoomPct}%</span>
          <button
            type="button"
            className="icon-btn-sm"
            title="Acercar"
            aria-label="Acercar"
            onClick={() => onZoomChange(Math.min(400, Math.round(zoomPct + 15)))}
          >
            <Plus size={14} />
          </button>
          <button
            type="button"
            className="icon-btn-sm"
            title="Ajustar plano a pantalla"
            aria-label="Ajustar a pantalla"
            onClick={onFitView}
          >
            <Maximize2 size={13} />
          </button>
        </div>

        <span className="topbar-sep" />

        {/* Unit system switcher */}
        <div className="dropdown-wrap">
          <button
            type="button"
            className="pill-select-btn mono"
            onClick={() => {
              setUnitsMenuOpen((v) => !v);
              setFloorMenuOpen(false);
            }}
            title="Cambiar unidades del plano"
          >
            <span>{UNIT_LABELS[units].short}</span>
            <ChevronDown size={13} />
          </button>
          {unitsMenuOpen && (
            <div className="dropdown-menu align-right" onMouseLeave={() => setUnitsMenuOpen(false)}>
              {(Object.keys(UNIT_LABELS) as UnitSystem[]).map((u) => (
                <button
                  key={u}
                  type="button"
                  className={`dropdown-item ${u === units ? 'active' : ''}`}
                  onClick={() => {
                    onUnitsChange(u);
                    setUnitsMenuOpen(false);
                  }}
                >
                  <span>{UNIT_LABELS[u].full}</span>
                  {u === units && <Check size={14} />}
                </button>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Right: Export CTA */}
      <div className="topbar-right">
        <button type="button" className="btn-export-primary" onClick={onOpenExport}>
          <Download size={14} />
          <span>Exportar</span>
        </button>
      </div>
    </header>
  );
};
