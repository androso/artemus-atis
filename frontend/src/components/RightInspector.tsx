import React, { useEffect, useState } from 'react';
import {
  Eye,
  EyeOff,
  FlipHorizontal2,
  FlipVertical2,
  Lock,
  Trash2,
  Unlock,
  X,
} from 'lucide-react';
import type {
  Floor,
  FurnitureItem,
  LayerVisibility,
  Opening,
  Selection,
  ToolType,
  UnitSystem,
  Wall,
  WallDefaults,
  WallType,
} from '../types/plan';
import {
  DOOR_STYLES,
  FINISH_SWATCHES,
  FLOOR_FINISHES,
  findOpeningStyle,
  WALL_PRESETS,
  WINDOW_STYLES,
} from '../utils/catalog';
import { wallLength } from '../utils/geometry';
import { formatArea, formatLength, isImperial, parseLengthInput } from '../utils/units';

interface RightInspectorProps {
  floor: Floor;
  units: UnitSystem;
  layers: LayerVisibility;
  tool: ToolType;
  selection: Selection;
  wallDefaults: WallDefaults;
  onWallDefaultsChange: (next: WallDefaults) => void;
  onClearSelection: () => void;
  onToggleLayer: (key: keyof LayerVisibility) => void;
  onRenameRoom: (roomId: string, name: string) => void;
  onSetRoomFinish: (roomId: string, finish: string) => void;
  onFlipRoom: (roomId: string, axis: 'h' | 'v') => void;
  onResizeWall: (wallId: string, newLengthCm: number) => void;
  onUpdateWallProps: (
    wallId: string,
    patch: Partial<Pick<Wall, 'thicknessCm' | 'heightCm' | 'wallType'>>
  ) => void;
  onUpdateOpening: (id: string, patch: Partial<Opening>) => void;
  onUpdateFurniture: (id: string, patch: Partial<FurnitureItem>) => void;
  onDeleteSelection: () => void;
}

const LAYER_ITEMS: { key: keyof LayerVisibility; label: string; base?: boolean; indent?: boolean }[] = [
  { key: 'walls', label: 'Paredes', base: true },
  { key: 'openings', label: 'Puertas y ventanas' },
  { key: 'sillHeights', label: 'Alturas de antepecho', indent: true },
  { key: 'furniture', label: 'Muebles y símbolos' },
  { key: 'roomLabels', label: 'Nombres de habitaciones' },
  { key: 'roomAreas', label: 'Superficies de habitaciones' },
  { key: 'dimensions', label: 'Cotas' },
  { key: 'wallMeasureLines', label: 'Cotas de paredes' },
  { key: 'spacingGuides', label: 'Guías de separación' },
  { key: 'grid', label: 'Cuadrícula' },
];

export const RightInspector: React.FC<RightInspectorProps> = ({
  floor,
  units,
  layers,
  tool,
  selection,
  wallDefaults,
  onWallDefaultsChange,
  onClearSelection,
  onToggleLayer,
  onRenameRoom,
  onSetRoomFinish,
  onFlipRoom,
  onResizeWall,
  onUpdateWallProps,
  onUpdateOpening,
  onUpdateFurniture,
  onDeleteSelection,
}) => {
  const totalAreaCm2 = floor.rooms.reduce((sum, r) => sum + r.areaCm2, 0);
  const visibleLayersCount = LAYER_ITEMS.filter((l) => layers[l.key]).length;

  // 1. Contextual Selection Panels
  if (selection?.type === 'room') {
    const room = floor.rooms.find((r) => r.id === selection.id);
    if (room) {
      return (
        <aside className="right-inspector" aria-label="Propiedades de habitación">
          <div className="inspector-header">
            <div>
              <div className="inspector-eyebrow">PROPIEDADES</div>
              <h2 className="inspector-title">Habitación</h2>
            </div>
            <button type="button" className="icon-btn-sm" onClick={onClearSelection} aria-label="Cerrar">
              <X size={15} />
            </button>
          </div>
          <div className="inspector-body">
            <div className="prop-group">
              <label className="prop-label" htmlFor="room-name-input">
                Nombre de la habitación
              </label>
              <input
                id="room-name-input"
                type="text"
                className="prop-input"
                value={room.name}
                onChange={(e) => onRenameRoom(room.id, e.target.value)}
                placeholder="Ej. Living room, Dormitorio"
              />
              <p className="prop-help">
                Cambie aquí el texto de la etiqueta de la habitación en el plano.
              </p>
            </div>

            <div className="prop-stat-card">
              <span>Superficie interior</span>
              <strong>{formatArea(room.areaCm2, units)}</strong>
            </div>

            <div className="prop-group">
              <span className="prop-label">Acabado de suelo</span>
              <div className="swatch-grid">
                {FLOOR_FINISHES.map((fin) => (
                  <button
                    key={fin.id}
                    type="button"
                    className={`swatch-btn ${(room.floorFinish || 'default') === fin.id ? 'active' : ''}`}
                    onClick={() => onSetRoomFinish(room.id, fin.id)}
                  >
                    <span className="swatch-dot" style={{ background: fin.fill }} />
                    <span className="swatch-name">{fin.label}</span>
                  </button>
                ))}
              </div>
            </div>

            <div className="prop-row-2">
              <button
                type="button"
                className="btn-outline-sm"
                onClick={() => onFlipRoom(room.id, 'h')}
              >
                <FlipHorizontal2 size={14} />
                <span>Voltear horizontal</span>
              </button>
              <button
                type="button"
                className="btn-outline-sm"
                onClick={() => onFlipRoom(room.id, 'v')}
              >
                <FlipVertical2 size={14} />
                <span>Voltear vertical</span>
              </button>
            </div>

            <div className="prop-divider" />
            <button type="button" className="btn-danger-outline" onClick={onDeleteSelection}>
              <Trash2 size={14} />
              <span>Eliminar</span>
            </button>
          </div>
        </aside>
      );
    }
  }

  if (selection?.type === 'wall') {
    const wall = floor.walls.find((w) => w.id === selection.id);
    if (wall) {
      return (
        <aside className="right-inspector" aria-label="Propiedades de pared">
          <div className="inspector-header">
            <div>
              <div className="inspector-eyebrow">PROPIEDADES</div>
              <h2 className="inspector-title">Pared</h2>
            </div>
            <button type="button" className="icon-btn-sm" onClick={onClearSelection} aria-label="Cerrar">
              <X size={15} />
            </button>
          </div>
          <div className="inspector-body">
            <LengthField
              label="Longitud"
              valueCm={wallLength(wall)}
              units={units}
              onCommit={(cm) => onResizeWall(wall.id, cm)}
            />
            <div className="prop-row-2">
              <LengthField
                label="Ancho de pared"
                valueCm={wall.thicknessCm}
                units={units}
                minCm={5}
                maxCm={60}
                onCommit={(cm) => onUpdateWallProps(wall.id, { thicknessCm: cm })}
              />
              <LengthField
                label="Altura libre"
                valueCm={wall.heightCm}
                units={units}
                minCm={120}
                maxCm={600}
                onCommit={(cm) => onUpdateWallProps(wall.id, { heightCm: cm })}
              />
            </div>

            <div className="prop-group">
              <span className="prop-label">Tipo de pared</span>
              <div className="preset-grid-3">
                {WALL_PRESETS.map((p) => (
                  <button
                    key={p.id}
                    type="button"
                    className={`preset-card ${wall.wallType === p.id ? 'active' : ''}`}
                    onClick={() =>
                      onUpdateWallProps(wall.id, { wallType: p.id, thicknessCm: p.thicknessCm })
                    }
                  >
                    <span className="preset-name">{p.label}</span>
                    <span className="preset-sub">{formatLength(p.thicknessCm, units)}</span>
                  </button>
                ))}
              </div>
            </div>

            <div className="prop-divider" />
            <button type="button" className="btn-danger-outline" onClick={onDeleteSelection}>
              <Trash2 size={14} />
              <span>Eliminar</span>
            </button>
          </div>
        </aside>
      );
    }
  }

  if (selection?.type === 'opening') {
    const opening = floor.openings.find((o) => o.id === selection.id);
    if (opening) {
      const style = findOpeningStyle(opening.styleId, opening.kind);
      const isDoor = opening.kind === 'door';
      const isWin = opening.kind === 'window';
      const stylesList = isWin ? WINDOW_STYLES : DOOR_STYLES;

      return (
        <aside className="right-inspector" aria-label="Propiedades de abertura">
          <div className="inspector-header">
            <div>
              <div className="inspector-eyebrow">PROPIEDADES</div>
              <h2 className="inspector-title">{style.name}</h2>
            </div>
            <button type="button" className="icon-btn-sm" onClick={onClearSelection} aria-label="Cerrar">
              <X size={15} />
            </button>
          </div>
          <div className="inspector-body">
            <div className="prop-row-2">
              <LengthField
                label="Ancho"
                valueCm={opening.widthCm}
                units={units}
                minCm={40}
                maxCm={450}
                onCommit={(cm) => onUpdateOpening(opening.id, { widthCm: cm })}
              />
              <LengthField
                label="Altura"
                valueCm={opening.heightCm}
                units={units}
                minCm={40}
                maxCm={320}
                onCommit={(cm) => onUpdateOpening(opening.id, { heightCm: cm })}
              />
            </div>

            {(isDoor || isWin) && (
              <div className="prop-group">
                <label className="prop-label" htmlFor="opening-style-select">
                  {isDoor ? 'Tipo de puerta' : 'Tipo de ventana'}
                </label>
                <select
                  id="opening-style-select"
                  className="prop-select"
                  value={opening.styleId}
                  onChange={(e) => {
                    const next = stylesList.find((s) => s.id === e.target.value);
                    if (next) {
                      onUpdateOpening(opening.id, {
                        styleId: next.id,
                        widthCm: next.widthCm,
                        heightCm: next.heightCm,
                      });
                    }
                  }}
                >
                  {stylesList.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name}
                    </option>
                  ))}
                </select>
              </div>
            )}

            {isDoor && (
              <>
                <div className="prop-group">
                  <span className="prop-label">Bisagra</span>
                  <div className="seg-control">
                    <button
                      type="button"
                      className={opening.hinge === 'left' ? 'active' : ''}
                      onClick={() => onUpdateOpening(opening.id, { hinge: 'left' })}
                    >
                      Izquierda
                    </button>
                    <button
                      type="button"
                      className={opening.hinge === 'right' ? 'active' : ''}
                      onClick={() => onUpdateOpening(opening.id, { hinge: 'right' })}
                    >
                      Derecha
                    </button>
                  </div>
                </div>

                <div className="prop-group">
                  <span className="prop-label">Apertura</span>
                  <div className="seg-control">
                    <button
                      type="button"
                      className={opening.swing === 'inward' ? 'active' : ''}
                      onClick={() => onUpdateOpening(opening.id, { swing: 'inward' })}
                    >
                      Hacia dentro
                    </button>
                    <button
                      type="button"
                      className={opening.swing === 'outward' ? 'active' : ''}
                      onClick={() => onUpdateOpening(opening.id, { swing: 'outward' })}
                    >
                      Hacia fuera
                    </button>
                  </div>
                </div>
              </>
            )}

            <LengthField
              label="Elevación de la base"
              valueCm={opening.sillHeightCm}
              units={units}
              minCm={0}
              maxCm={220}
              onCommit={(cm) => onUpdateOpening(opening.id, { sillHeightCm: cm })}
            />

            <div className="prop-divider" />
            <button type="button" className="btn-danger-outline" onClick={onDeleteSelection}>
              <Trash2 size={14} />
              <span>Eliminar</span>
            </button>
          </div>
        </aside>
      );
    }
  }

  if (selection?.type === 'furniture') {
    const item = floor.furniture.find((f) => f.id === selection.id);
    if (item) {
      return (
        <aside className="right-inspector" aria-label="Propiedades del mueble">
          <div className="inspector-header">
            <div>
              <div className="inspector-eyebrow">PROPIEDADES</div>
              <h2 className="inspector-title">{item.name}</h2>
            </div>
            <button type="button" className="icon-btn-sm" onClick={onClearSelection} aria-label="Cerrar">
              <X size={15} />
            </button>
          </div>
          <div className="inspector-body">
            <div className="prop-row-3">
              <LengthField
                label="Ancho"
                valueCm={item.widthCm}
                units={units}
                minCm={20}
                maxCm={600}
                onCommit={(cm) => onUpdateFurniture(item.id, { widthCm: cm })}
              />
              <LengthField
                label="Profundidad"
                valueCm={item.depthCm}
                units={units}
                minCm={20}
                maxCm={600}
                onCommit={(cm) => onUpdateFurniture(item.id, { depthCm: cm })}
              />
              <LengthField
                label="Altura"
                valueCm={item.heightCm}
                units={units}
                minCm={2}
                maxCm={350}
                onCommit={(cm) => onUpdateFurniture(item.id, { heightCm: cm })}
              />
            </div>

            <div className="prop-group">
              <div className="prop-label-row">
                <span className="prop-label">Rotación</span>
                <span className="prop-mono-val">{item.rotation}°</span>
              </div>
              <input
                type="range"
                className="prop-slider"
                min={0}
                max={355}
                step={5}
                value={item.rotation}
                onChange={(e) =>
                  onUpdateFurniture(item.id, { rotation: Number(e.target.value) % 360 })
                }
              />
              <div className="rot-presets">
                {[0, 90, 180, 270].map((deg) => (
                  <button
                    key={deg}
                    type="button"
                    className={`rot-pill ${item.rotation === deg ? 'active' : ''}`}
                    onClick={() => onUpdateFurniture(item.id, { rotation: deg })}
                  >
                    {deg}°
                  </button>
                ))}
              </div>
            </div>

            <div className="prop-group">
              <span className="prop-label">Acabado</span>
              <div className="swatch-grid">
                {FINISH_SWATCHES.map((sw) => (
                  <button
                    key={sw.name}
                    type="button"
                    className={`swatch-btn ${item.finish === sw.color ? 'active' : ''}`}
                    title={sw.name}
                    onClick={() => onUpdateFurniture(item.id, { finish: sw.color })}
                  >
                    <span className="swatch-dot" style={{ background: sw.color }} />
                    <span className="swatch-name">{sw.name}</span>
                  </button>
                ))}
              </div>
            </div>

            <button
              type="button"
              className="btn-outline-sm full-w"
              onClick={() => onUpdateFurniture(item.id, { locked: !item.locked })}
            >
              {item.locked ? <Unlock size={14} /> : <Lock size={14} />}
              <span>{item.locked ? 'Desbloquear posición' : 'Bloquear posición'}</span>
            </button>

            <div className="prop-divider" />
            <button type="button" className="btn-danger-outline" onClick={onDeleteSelection}>
              <Trash2 size={14} />
              <span>Eliminar</span>
            </button>
          </div>
        </aside>
      );
    }
  }

  if (selection?.type === 'dimension') {
    const dim = (floor.dimensions || []).find((d) => d.id === selection.id);
    if (dim) {
      const len = Math.hypot(dim.b.x - dim.a.x, dim.b.y - dim.a.y);
      return (
        <aside className="right-inspector" aria-label="Propiedades de cota">
          <div className="inspector-header">
            <div>
              <div className="inspector-eyebrow">PROPIEDADES</div>
              <h2 className="inspector-title">Cota personalizada</h2>
            </div>
            <button type="button" className="icon-btn-sm" onClick={onClearSelection} aria-label="Cerrar">
              <X size={15} />
            </button>
          </div>
          <div className="inspector-body">
            <div className="prop-stat-card">
              <span>Distancia medida</span>
              <strong>{formatLength(len, units)}</strong>
            </div>
            <div className="prop-divider" />
            <button type="button" className="btn-danger-outline" onClick={onDeleteSelection}>
              <Trash2 size={14} />
              <span>Eliminar cota</span>
            </button>
          </div>
        </aside>
      );
    }
  }

  // 2. Room / Wall Creation Tool Settings (exact match to 00:23 in video!)
  if (tool === 'room' || tool === 'wall') {
    const thicknessPresets = isImperial(units)
      ? [
          { label: '3"', cm: 7.62 },
          { label: '4"', cm: 10.16 },
          { label: '6"', cm: 15.24 },
          { label: '8"', cm: 20.32 },
        ]
      : [
          { label: '10 cm', cm: 10 },
          { label: '15 cm', cm: 15 },
          { label: '20 cm', cm: 20 },
          { label: '25 cm', cm: 25 },
        ];

    const heightPresets = isImperial(units)
      ? [
          { label: "8' 0\"", cm: 243.84 },
          { label: "9' 0\"", cm: 274.32 },
          { label: "10' 0\"", cm: 304.8 },
        ]
      : [
          { label: '2.40 m', cm: 240 },
          { label: '2.70 m', cm: 270 },
          { label: '3.00 m', cm: 300 },
        ];

    return (
      <aside className="right-inspector" aria-label="Ajustes de estructura">
        <div className="inspector-header">
          <div>
            <div className="inspector-eyebrow">PROPIEDADES</div>
            <h2 className="inspector-title">
              {tool === 'room' ? 'Habitación rectangular' : 'Pared recta'}
            </h2>
          </div>
        </div>
        <div className="inspector-body">
          <p className="prop-help">
            {tool === 'room'
              ? 'Arrastra un rectángulo en el plano o introduce el tamaño exacto abajo.'
              : 'Haz clic esquina a esquina para trazar paredes; cierra un bucle para calcular el área.'}
          </p>

          <LengthField
            label="Ancho de pared"
            valueCm={wallDefaults.thicknessCm}
            units={units}
            minCm={5}
            maxCm={60}
            onCommit={(cm) => onWallDefaultsChange({ ...wallDefaults, thicknessCm: cm })}
          />
          <div className="quick-pills-row">
            {thicknessPresets.map((p) => (
              <button
                key={p.label}
                type="button"
                className={`quick-pill ${Math.abs(wallDefaults.thicknessCm - p.cm) < 1 ? 'active' : ''}`}
                onClick={() => onWallDefaultsChange({ ...wallDefaults, thicknessCm: p.cm })}
              >
                {p.label}
              </button>
            ))}
          </div>

          <LengthField
            label="Altura libre"
            valueCm={wallDefaults.heightCm}
            units={units}
            minCm={180}
            maxCm={500}
            onCommit={(cm) => onWallDefaultsChange({ ...wallDefaults, heightCm: cm })}
          />
          <div className="quick-pills-row">
            {heightPresets.map((p) => (
              <button
                key={p.label}
                type="button"
                className={`quick-pill ${Math.abs(wallDefaults.heightCm - p.cm) < 4 ? 'active' : ''}`}
                onClick={() => onWallDefaultsChange({ ...wallDefaults, heightCm: p.cm })}
              >
                {p.label}
              </button>
            ))}
          </div>

          <div className="prop-group">
            <span className="prop-label">Tipo de pared</span>
            <div className="preset-grid-3">
              {WALL_PRESETS.map((p) => (
                <button
                  key={p.id}
                  type="button"
                  className={`preset-card ${wallDefaults.wallType === p.id ? 'active' : ''}`}
                  onClick={() =>
                    onWallDefaultsChange({
                      ...wallDefaults,
                      wallType: p.id as WallType,
                      thicknessCm: p.thicknessCm,
                    })
                  }
                >
                  <span className="preset-name">{p.label}</span>
                  <span className="preset-sub">{formatLength(p.thicknessCm, units)}</span>
                </button>
              ))}
            </div>
          </div>
        </div>
      </aside>
    );
  }

  // 3. Default Plan Overview: CAPAS + SUPERFICIES (exact match to 00:00 & 02:05 in video!)
  return (
    <aside className="right-inspector" aria-label="Capas y superficies del plano">
      <div className="inspector-header">
        <div className="inspector-eyebrow">PLANO</div>
      </div>
      <div className="inspector-body">
        <div className="layers-section-head">
          <span>CAPAS</span>
          <span className="layers-count">
            {visibleLayersCount}/{LAYER_ITEMS.length}
          </span>
        </div>

        <div className="layers-list">
          {LAYER_ITEMS.map((item) => {
            const on = layers[item.key];
            return (
              <button
                key={item.key}
                type="button"
                className={`layer-row ${item.indent ? 'indent' : ''} ${!on ? 'off' : ''}`}
                onClick={() => onToggleLayer(item.key)}
                disabled={item.base}
              >
                <span className="layer-label">{item.label}</span>
                {item.base ? (
                  <span className="layer-base-tag">BASE</span>
                ) : on ? (
                  <Eye size={14} className="layer-eye" />
                ) : (
                  <EyeOff size={14} className="layer-eye muted" />
                )}
              </button>
            );
          })}
        </div>

        <div className="prop-divider" />

        <div className="surfaces-card">
          <div className="surfaces-head">
            <span>SUPERFICIES</span>
            <strong>{formatArea(totalAreaCm2, units)}</strong>
          </div>
          {floor.rooms.length > 0 ? (
            <div className="surfaces-list">
              {floor.rooms.map((r) => (
                <div key={r.id} className="surface-row">
                  <span>{r.name}</span>
                  <span className="mono">{formatArea(r.areaCm2, units)}</span>
                </div>
              ))}
            </div>
          ) : (
            <div className="surfaces-empty">Sin habitaciones cerradas todavía</div>
          )}
        </div>

        <div className="surfaces-card">
          <div className="surfaces-head">
            <span>ACABADOS POR HABITACIÓN</span>
            <strong>
              {floor.rooms.filter((r) => r.floorFinish && r.floorFinish !== 'default').length}/
              {floor.rooms.length}
            </strong>
          </div>
        </div>
      </div>
    </aside>
  );
};

/** Controlled length input that formats in current plan units & parses mixed formats on Enter/blur */
const LengthField: React.FC<{
  label: string;
  valueCm: number;
  units: UnitSystem;
  minCm?: number;
  maxCm?: number;
  onCommit: (cm: number) => void;
}> = ({ label, valueCm, units, minCm = 1, maxCm = 5000, onCommit }) => {
  const formatted = formatLength(valueCm, units);
  const [text, setText] = useState(formatted);

  useEffect(() => {
    setText(formatLength(valueCm, units));
  }, [units, valueCm]);

  const commit = () => {
    const parsed = parseLengthInput(text, units);
    if (parsed !== null) {
      const clamped = Math.max(minCm, Math.min(maxCm, parsed));
      onCommit(clamped);
      setText(formatLength(clamped, units));
    } else {
      setText(formatLength(valueCm, units));
    }
  };

  return (
    <div className="prop-group">
      <label className="prop-label">{label}</label>
      <input
        type="text"
        className="prop-input mono"
        value={text}
        onChange={(e) => setText(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            e.currentTarget.blur();
          }
        }}
      />
    </div>
  );
};
