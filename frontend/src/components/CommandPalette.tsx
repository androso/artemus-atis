import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Armchair,
  DoorOpen,
  Download,
  Grid2x2,
  Hand,
  Layers,
  Maximize,
  Maximize2,
  MousePointer2,
  MoveHorizontal,
  PenTool,
  Ruler,
  Search,
  SlidersHorizontal,
  SquareDashed,
} from 'lucide-react';
import type { ToolType, UnitSystem } from '../types/plan';
import { FURNITURE_CATALOG } from '../utils/catalog';

interface CommandItem {
  id: string;
  section: 'Herramientas' | 'Muebles y símbolos' | 'Acciones y unidades';
  label: string;
  hint?: string;
  shortcut?: string;
  keywords: string;
  icon: React.ReactNode;
  run: () => void;
}

interface CommandPaletteProps {
  open: boolean;
  onClose: () => void;
  onSelectTool: (t: ToolType) => void;
  onPlaceFurniture: (catalogId: string) => void;
  onFitView: () => void;
  onOpenExport: () => void;
  onSetUnits: (u: UnitSystem) => void;
  onAddFloor: () => void;
}

export const CommandPalette: React.FC<CommandPaletteProps> = ({
  open,
  onClose,
  onSelectTool,
  onPlaceFurniture,
  onFitView,
  onOpenExport,
  onSetUnits,
  onAddFloor,
}) => {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState('');
  const [activeIdx, setActiveIdx] = useState(0);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (open) {
      setQuery('');
      setActiveIdx(0);
      if (!dialog.open) dialog.showModal();
      setTimeout(() => inputRef.current?.focus(), 10);
    } else if (dialog.open) {
      dialog.close();
    }
  }, [open]);

  const commands = useMemo<CommandItem[]>(() => {
    const tools: CommandItem[] = [
      {
        id: 'tool-wall',
        section: 'Herramientas',
        label: 'Pared recta',
        shortcut: 'W',
        keywords: 'pared wall muro dibujar estructura',
        icon: <PenTool size={15} />,
        run: () => onSelectTool('wall'),
      },
      {
        id: 'tool-room',
        section: 'Herramientas',
        label: 'Habitación rectangular',
        shortcut: 'R',
        keywords: 'habitacion cuarto room rectangulo',
        icon: <Maximize size={15} />,
        run: () => onSelectTool('room'),
      },
      {
        id: 'tool-door',
        section: 'Herramientas',
        label: 'Puerta',
        shortcut: 'D',
        keywords: 'puerta door abertura entrada',
        icon: <DoorOpen size={15} />,
        run: () => onSelectTool('door'),
      },
      {
        id: 'tool-window',
        section: 'Herramientas',
        label: 'Ventana',
        shortcut: 'N',
        keywords: 'ventana window abertura cristal',
        icon: <Grid2x2 size={15} />,
        run: () => onSelectTool('window'),
      },
      {
        id: 'tool-passthrough',
        section: 'Herramientas',
        label: 'Vano abierto',
        shortcut: 'P',
        keywords: 'vano paso arco passthrough',
        icon: <SquareDashed size={15} />,
        run: () => onSelectTool('passthrough'),
      },
      {
        id: 'tool-furniture',
        section: 'Herramientas',
        label: 'Biblioteca de muebles',
        shortcut: 'B',
        keywords: 'muebles biblioteca simbolos catalog furniture',
        icon: <Armchair size={15} />,
        run: () => onSelectTool('furniture'),
      },
      {
        id: 'tool-measure',
        section: 'Herramientas',
        label: 'Medir distancia',
        shortcut: 'M',
        keywords: 'medir regla measure distancia',
        icon: <Ruler size={15} />,
        run: () => onSelectTool('measure'),
      },
      {
        id: 'tool-dim',
        section: 'Herramientas',
        label: 'Añadir cota personalizada',
        shortcut: 'I',
        keywords: 'cota dimension anotacion medida',
        icon: <MoveHorizontal size={15} />,
        run: () => onSelectTool('dimension'),
      },
      {
        id: 'tool-select',
        section: 'Herramientas',
        label: 'Selección',
        shortcut: 'V',
        keywords: 'seleccion puntero mover select',
        icon: <MousePointer2 size={15} />,
        run: () => onSelectTool('select'),
      },
      {
        id: 'tool-pan',
        section: 'Herramientas',
        label: 'Mano (desplazar lienzo)',
        shortcut: 'H',
        keywords: 'mano pan mover lienzo',
        icon: <Hand size={15} />,
        run: () => onSelectTool('pan'),
      },
    ];

    const furniture: CommandItem[] = FURNITURE_CATALOG.map((item) => ({
      id: `furn-${item.id}`,
      section: 'Muebles y símbolos',
      label: item.name,
      hint: item.category,
      keywords: `${item.name} ${item.category} ${item.keywords.join(' ')}`.toLowerCase(),
      icon: <Armchair size={14} />,
      run: () => onPlaceFurniture(item.id),
    }));

    const actions: CommandItem[] = [
      {
        id: 'act-export',
        section: 'Acciones y unidades',
        label: 'Exportar plano (PNG / PDF / JSON)',
        keywords: 'exportar descargar pdf png imprimir hoja',
        icon: <Download size={15} />,
        run: onOpenExport,
      },
      {
        id: 'act-fit',
        section: 'Acciones y unidades',
        label: 'Ajustar plano a pantalla',
        keywords: 'ajustar zoom encuadrar centrar fit',
        icon: <Maximize2 size={15} />,
        run: onFitView,
      },
      {
        id: 'act-add-floor',
        section: 'Acciones y unidades',
        label: 'Añadir nueva planta',
        keywords: 'planta nivel piso floor agregar',
        icon: <Layers size={15} />,
        run: onAddFloor,
      },
      {
        id: 'unit-ftin',
        section: 'Acciones y unidades',
        label: 'Unidades: Pies y pulgadas (ft-in)',
        keywords: 'unidades pies pulgadas imperial ft in',
        icon: <SlidersHorizontal size={14} />,
        run: () => onSetUnits('ft-in'),
      },
      {
        id: 'unit-m',
        section: 'Acciones y unidades',
        label: 'Unidades: Metros (m)',
        keywords: 'unidades metros metrico m',
        icon: <SlidersHorizontal size={14} />,
        run: () => onSetUnits('m'),
      },
      {
        id: 'unit-cm',
        section: 'Acciones y unidades',
        label: 'Unidades: Centímetros (cm)',
        keywords: 'unidades centimetros metrico cm',
        icon: <SlidersHorizontal size={14} />,
        run: () => onSetUnits('cm'),
      },
    ];

    return [...tools, ...actions, ...furniture];
  }, [onAddFloor, onFitView, onOpenExport, onPlaceFurniture, onSelectTool, onSetUnits]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) {
      // Show popular tools + top actions before user types
      return commands.filter((c) => c.section !== 'Muebles y símbolos').slice(0, 12);
    }
    return commands
      .filter(
        (c) =>
          c.label.toLowerCase().includes(q) ||
          c.keywords.includes(q) ||
          (c.hint && c.hint.toLowerCase().includes(q))
      )
      .slice(0, 16);
  }, [commands, query]);

  useEffect(() => {
    setActiveIdx(0);
  }, [query]);

  const execute = (item: CommandItem) => {
    onClose();
    item.run();
  };

  return (
    <dialog
      ref={dialogRef}
      className="sp-dialog command-dialog"
      aria-label="Buscar herramientas y muebles"
      onClose={onClose}
      onClick={(e) => {
        if (e.target === dialogRef.current) onClose();
      }}
    >
      <div className="cmd-search-row">
        <Search size={16} className="cmd-search-icon" />
        <input
          ref={inputRef}
          type="text"
          className="cmd-search-input"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Buscar herramientas, muebles (cama, sofá...) o acciones..."
          onKeyDown={(e) => {
            if (e.key === 'ArrowDown') {
              e.preventDefault();
              setActiveIdx((i) => Math.min(filtered.length - 1, i + 1));
            } else if (e.key === 'ArrowUp') {
              e.preventDefault();
              setActiveIdx((i) => Math.max(0, i - 1));
            } else if (e.key === 'Enter' && filtered[activeIdx]) {
              e.preventDefault();
              execute(filtered[activeIdx]);
            }
          }}
        />
        <kbd className="cmd-esc">Esc</kbd>
      </div>

      <div className="cmd-list">
        {filtered.length === 0 ? (
          <div className="cmd-empty">No se encontraron herramientas ni muebles para “{query}”.</div>
        ) : (
          filtered.map((item, idx) => (
            <button
              key={item.id}
              type="button"
              className={`cmd-item ${idx === activeIdx ? 'active' : ''}`}
              onMouseEnter={() => setActiveIdx(idx)}
              onClick={() => execute(item)}
            >
              <span className="cmd-item-left">
                {item.icon}
                <span>{item.label}</span>
                {item.hint && <span className="cmd-item-hint">{item.hint}</span>}
              </span>
              <span className="cmd-item-right">
                <span className="cmd-section-tag">{item.section}</span>
                {item.shortcut && <kbd>{item.shortcut}</kbd>}
              </span>
            </button>
          ))
        )}
      </div>
    </dialog>
  );
};
