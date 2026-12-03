import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Search, X } from 'lucide-react';
import type { ToolType, UnitSystem } from '../types/plan';
import {
  DOOR_CATEGORIES,
  DOOR_STYLES,
  FURNITURE_CATALOG,
  FURNITURE_CATEGORIES,
  WINDOW_CATEGORIES,
  WINDOW_STYLES,
  type CatalogItem,
  type OpeningStyle,
} from '../utils/catalog';
import { drawFurnitureSymbol } from '../utils/symbolRenderer';
import { formatLength } from '../utils/units';

interface SlideOutDrawerProps {
  tool: ToolType;
  units: UnitSystem;
  activeDoorStyleId: string;
  activeWindowStyleId: string;
  activeCatalogId: string | null;
  furnitureCategory: string;
  onSelectDoorStyle: (id: string) => void;
  onSelectWindowStyle: (id: string) => void;
  onSelectCatalogItem: (id: string) => void;
  onFurnitureCategoryChange: (cat: string) => void;
  onClose: () => void;
}

export const SlideOutDrawer: React.FC<SlideOutDrawerProps> = ({
  tool,
  units,
  activeDoorStyleId,
  activeWindowStyleId,
  activeCatalogId,
  furnitureCategory,
  onSelectDoorStyle,
  onSelectWindowStyle,
  onSelectCatalogItem,
  onFurnitureCategoryChange,
  onClose,
}) => {
  const [search, setSearch] = useState('');
  const [doorTab, setDoorTab] = useState<string>('Comunes');
  const [windowTab, setWindowTab] = useState<string>('Rectangulares');

  // Reset search when switching drawer type
  useEffect(() => {
    setSearch('');
  }, [tool]);

  const filteredDoors = useMemo(() => {
    const q = search.trim().toLowerCase();
    return DOOR_STYLES.filter((s) => {
      if (q) return s.name.toLowerCase().includes(q) || s.category.toLowerCase().includes(q);
      return s.category === doorTab;
    });
  }, [doorTab, search]);

  const filteredWindows = useMemo(() => {
    const q = search.trim().toLowerCase();
    return WINDOW_STYLES.filter((s) => {
      if (q) return s.name.toLowerCase().includes(q) || s.category.toLowerCase().includes(q);
      return s.category === windowTab;
    });
  }, [search, windowTab]);

  const filteredFurniture = useMemo(() => {
    const q = search.trim().toLowerCase();
    return FURNITURE_CATALOG.filter((item) => {
      if (furnitureCategory !== 'Todos' && item.category !== furnitureCategory) {
        return false;
      }
      if (!q) return true;
      return (
        item.name.toLowerCase().includes(q) ||
        item.category.toLowerCase().includes(q) ||
        item.keywords.some((k) => k.includes(q))
      );
    });
  }, [furnitureCategory, search]);

  if (tool !== 'door' && tool !== 'window' && tool !== 'furniture') {
    return null;
  }

  const title =
    tool === 'door'
      ? 'Estilos de puerta'
      : tool === 'window'
      ? 'Estilos de ventana'
      : 'Biblioteca de símbolos';

  const subtitle =
    tool === 'door'
      ? `${DOOR_STYLES.length} estilos · medidas exactas`
      : tool === 'window'
      ? `${WINDOW_STYLES.length} estilos · medidas exactas`
      : `${FURNITURE_CATALOG.length} símbolos estándar`;

  const placeholder =
    tool === 'door'
      ? 'Buscar puertas...'
      : tool === 'window'
      ? 'Buscar ventanas...'
      : 'Buscar sofá, cama, mesa, baño...';

  return (
    <aside className="slideout-drawer" aria-label={title}>
      <div className="drawer-header">
        <div>
          <h2 className="drawer-title">{title}</h2>
          <div className="drawer-subtitle">{subtitle}</div>
        </div>
        <button
          type="button"
          className="icon-btn-sm"
          onClick={onClose}
          title="Cerrar panel"
          aria-label="Cerrar panel"
        >
          <X size={15} />
        </button>
      </div>

      {/* Search bar */}
      <div className="drawer-search-wrap">
        <Search size={14} className="drawer-search-icon" />
        <input
          type="search"
          className="drawer-search-input"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder={placeholder}
        />
      </div>

      {/* Category tabs */}
      {tool === 'door' && (
        <div className="drawer-tabs">
          {DOOR_CATEGORIES.map((cat) => (
            <button
              key={cat}
              type="button"
              className={`drawer-tab ${doorTab === cat && !search ? 'active' : ''}`}
              onClick={() => {
                setDoorTab(cat);
                setSearch('');
              }}
            >
              {cat}
            </button>
          ))}
        </div>
      )}

      {tool === 'window' && (
        <div className="drawer-tabs">
          {WINDOW_CATEGORIES.map((cat) => (
            <button
              key={cat}
              type="button"
              className={`drawer-tab ${windowTab === cat && !search ? 'active' : ''}`}
              onClick={() => {
                setWindowTab(cat);
                setSearch('');
              }}
            >
              {cat}
            </button>
          ))}
        </div>
      )}

      {tool === 'furniture' && (
        <div className="drawer-tabs">
          {FURNITURE_CATEGORIES.map((cat) => (
            <button
              key={cat}
              type="button"
              className={`drawer-tab ${furnitureCategory === cat ? 'active' : ''}`}
              onClick={() => onFurnitureCategoryChange(cat)}
            >
              {cat}
            </button>
          ))}
        </div>
      )}

      {/* Cards Grid */}
      <div className="drawer-grid">
        {tool === 'door' &&
          filteredDoors.map((style) => (
            <button
              key={style.id}
              type="button"
              className={`catalog-card ${activeDoorStyleId === style.id ? 'active' : ''}`}
              onClick={() => onSelectDoorStyle(style.id)}
            >
              <OpeningThumb style={style} />
              <div className="catalog-card-name">{style.name}</div>
              <div className="catalog-card-dims">
                {formatLength(style.widthCm, units)} × {formatLength(style.heightCm, units)}
              </div>
            </button>
          ))}

        {tool === 'window' &&
          filteredWindows.map((style) => (
            <button
              key={style.id}
              type="button"
              className={`catalog-card ${activeWindowStyleId === style.id ? 'active' : ''}`}
              onClick={() => onSelectWindowStyle(style.id)}
            >
              <OpeningThumb style={style} />
              <div className="catalog-card-name">{style.name}</div>
              <div className="catalog-card-dims">
                {formatLength(style.widthCm, units)} × {formatLength(style.heightCm, units)}
              </div>
            </button>
          ))}

        {tool === 'furniture' &&
          filteredFurniture.map((item) => (
            <button
              key={item.id}
              type="button"
              draggable
              onDragStart={(e) => {
                e.dataTransfer.setData('application/x-spaceplanner-catalog', item.id);
                e.dataTransfer.effectAllowed = 'copy';
                onSelectCatalogItem(item.id);
              }}
              className={`catalog-card ${activeCatalogId === item.id ? 'active' : ''}`}
              onClick={() => onSelectCatalogItem(item.id)}
            >
              <FurnitureThumb item={item} />
              <div className="catalog-card-name">{item.name}</div>
              <div className="catalog-card-dims">
                {formatLength(item.widthCm, units)} × {formatLength(item.depthCm, units)}
              </div>
            </button>
          ))}
      </div>

      {/* Footer helper instruction matching SpacePlanner video */}
      <div className="drawer-footer">
        {tool === 'furniture'
          ? 'Elige un símbolo y haz clic o arrástralo al lienzo'
          : 'Elige un estilo y haz clic en cualquier pared para colocarlo'}
      </div>
    </aside>
  );
};

/** Mini architectural CAD thumbnail for furniture catalog items */
const FurnitureThumb: React.FC<{ item: CatalogItem }> = ({ item }) => {
  const ref = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = ref.current;
    if (!canvas) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const W = 92;
    const H = 62;
    canvas.width = W * dpr;
    canvas.height = H * dpr;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    ctx.save();
    ctx.scale(dpr, dpr);
    ctx.clearRect(0, 0, W, H);
    const scale = Math.min((W - 18) / item.widthCm, (H - 14) / item.depthCm);
    ctx.translate(W / 2, H / 2);
    ctx.scale(scale, scale);
    drawFurnitureSymbol(ctx, item.id, item.widthCm, item.depthCm, item.defaultFinish, {
      lineWidth: 1.25 / scale,
    });
    ctx.restore();
  }, [item]);

  return <canvas ref={ref} className="catalog-thumb" width={92} height={62} />;
};

/** Clean SVG architectural thumbnail for door & window gallery cards */
const OpeningThumb: React.FC<{ style: OpeningStyle }> = ({ style }) => {
  if (style.kind === 'door') {
    return (
      <div className="opening-thumb-box" aria-hidden="true">
        <svg viewBox="0 0 90 60" width="84" height="56">
          {/* Wall stubs */}
          <rect x="4" y="42" width="18" height="8" fill="#d7d5cf" stroke="#52565e" strokeWidth="1" />
          <rect x="68" y="42" width="18" height="8" fill="#d7d5cf" stroke="#52565e" strokeWidth="1" />
          {style.variant === 'double' ? (
            <>
              <line x1="22" y1="46" x2="22" y2="23" stroke="#1f2937" strokeWidth="2.2" />
              <path d="M 22 23 A 23 23 0 0 1 45 46" fill="none" stroke="#9ca3af" strokeWidth="1" strokeDasharray="3 2" />
              <line x1="68" y1="46" x2="68" y2="23" stroke="#1f2937" strokeWidth="2.2" />
              <path d="M 68 23 A 23 23 0 0 0 45 46" fill="none" stroke="#9ca3af" strokeWidth="1" strokeDasharray="3 2" />
            </>
          ) : style.variant === 'sliding' || style.variant === 'sliding-double' ? (
            <>
              <line x1="22" y1="44" x2="50" y2="44" stroke="#1f2937" strokeWidth="2.5" />
              <line x1="40" y1="48" x2="68" y2="48" stroke="#1f2937" strokeWidth="2.5" />
            </>
          ) : style.variant === 'arch' ? (
            <line x1="22" y1="46" x2="68" y2="46" stroke="#6b7280" strokeWidth="1.4" strokeDasharray="4 3" />
          ) : (
            <>
              <line x1="22" y1="46" x2="22" y2="8" stroke="#1f2937" strokeWidth="2.4" />
              <path d="M 22 8 A 38 38 0 0 1 60 46" fill="none" stroke="#9ca3af" strokeWidth="1.1" strokeDasharray="3 2" />
            </>
          )}
        </svg>
      </div>
    );
  }

  // Window preview
  const panes =
    style.variant === 'win-4'
      ? 4
      : style.variant === 'win-3'
      ? 3
      : style.variant === 'win-2'
      ? 2
      : 1;

  return (
    <div className="opening-thumb-box" aria-hidden="true">
      <svg viewBox="0 0 90 60" width="84" height="56">
        {style.variant === 'win-round' ? (
          <>
            <circle cx="45" cy="30" r="19" fill="#eaf3fb" stroke="#3b73a5" strokeWidth="2" />
            <line x1="45" y1="11" x2="45" y2="49" stroke="#3b73a5" strokeWidth="1.2" />
            <line x1="26" y1="30" x2="64" y2="30" stroke="#3b73a5" strokeWidth="1.2" />
          </>
        ) : style.variant === 'win-tri' ? (
          <polygon points="45,10 72,48 18,48" fill="#eaf3fb" stroke="#3b73a5" strokeWidth="2" />
        ) : (
          <>
            <rect x="13" y="13" width="64" height="34" rx="1.5" fill="#eaf3fb" stroke="#3b73a5" strokeWidth="2" />
            {Array.from({ length: panes - 1 }).map((_, idx) => {
              const x = 13 + ((idx + 1) * 64) / panes;
              return (
                <line key={idx} x1={x} y1="13" x2={x} y2="47" stroke="#3b73a5" strokeWidth="1.5" />
              );
            })}
          </>
        )}
      </svg>
    </div>
  );
};
