import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  Copy,
  FlipHorizontal2,
  FlipVertical2,
  Lock,
  RotateCw,
  Trash2,
  Unlock,
} from 'lucide-react';
import type {
  Floor,
  FurnitureItem,
  LayerVisibility,
  Opening,
  Point,
  Selection,
  ToolType,
  UnitSystem,
  Wall,
} from '../types/plan';
import {
  findOpeningStyle,
  FLOOR_FINISHES,
  FURNITURE_CATALOG,
  PASSTHROUGH_STYLE,
  WALL_PRESETS,
} from '../utils/catalog';
import {
  type AlignmentLine,
  computeMagneticFurniturePos,
  computeSpacingGuides,
  dist,
  findWallSnapTarget,
  getFloorBounds,
  getOrientedCorners,
  getWallOpeningSpans,
  pointInFurniture,
  pointInPolygon,
  polygonCentroid,
  projectPointOnSegment,
  wallLength,
  wallNormal,
  wallUnit,
} from '../utils/geometry';
import { drawFurnitureSymbol } from '../utils/symbolRenderer';
import {
  formatArea,
  formatLength,
  formatRulerTick,
  getAdaptiveGridStepCm,
  getSnapStepCm,
  isImperial,
  parseLengthInput,
} from '../utils/units';

interface FloorPlanCanvasProps {
  floor: Floor;
  units: UnitSystem;
  layers: LayerVisibility;
  tool: ToolType;
  setTool: (t: ToolType) => void;
  selection: Selection;
  setSelection: (s: Selection) => void;
  activeDoorStyleId: string;
  activeWindowStyleId: string;
  activeCatalogId: string | null;
  zoomPct: number;
  onZoomChange: (pct: number) => void;
  fitRequestKey: number;
  onAddRectangleRoom: (wCm: number, dCm: number, center?: Point) => void;
  onAddWallSegment: (a: Point, b: Point) => void;
  onResizeWall: (wallId: string, newLengthCm: number) => void;
  onMoveWalls: (updater: (walls: Wall[]) => Wall[], recordHistory?: boolean) => void;
  onRenameRoom: (roomId: string, name: string) => void;
  onFlipRoom: (roomId: string, axis: 'h' | 'v') => void;
  onAddOpening: (opening: Omit<Opening, 'id'>) => void;
  onUpdateOpening: (id: string, patch: Partial<Opening>, recordHistory?: boolean) => void;
  onAddFurniture: (catalogId: string, pos: Point) => void;
  onUpdateFurniture: (id: string, patch: Partial<FurnitureItem>, recordHistory?: boolean) => void;
  onAddCustomDimension: (a: Point, b: Point) => void;
  onDuplicateSelection: () => void;
  onDeleteSelection: () => void;
  onPushHistory: () => void;
}

interface DimHitBox {
  wallId: string;
  screenX: number;
  screenY: number;
  lengthCm: number;
}

type DragState =
  | { kind: 'pan'; startX: number; startY: number; origPanX: number; origPanY: number }
  | { kind: 'room-draw'; start: Point; current: Point }
  | { kind: 'furniture-move'; id: string; grabOffset: Point }
  | { kind: 'furniture-rotate'; id: string }
  | {
      kind: 'furniture-resize';
      id: string;
      cornerIdx: number;
      orig: FurnitureItem;
    }
  | { kind: 'opening-slide'; id: string; wallId: string }
  | { kind: 'wall-move'; wallId: string; startWorld: Point; origWalls: Wall[] }
  | { kind: 'wall-endpoint'; wallId: string; end: 'a' | 'b'; origPoint: Point; origWalls: Wall[] }
  | { kind: 'measure-draw'; start: Point; current: Point; persistent: boolean }
  | null;

const RULER_TOP = 22;
const RULER_LEFT = 26;
const BASE_PX_PER_CM = 1.0; // 100% zoom = 1.0 px per cm

export const FloorPlanCanvas: React.FC<FloorPlanCanvasProps> = ({
  floor,
  units,
  layers,
  tool,
  setTool,
  selection,
  setSelection,
  activeDoorStyleId,
  activeWindowStyleId,
  activeCatalogId,
  zoomPct,
  onZoomChange,
  fitRequestKey,
  onAddRectangleRoom,
  onAddWallSegment,
  onResizeWall,
  onMoveWalls,
  onRenameRoom,
  onFlipRoom,
  onAddOpening,
  onUpdateOpening,
  onAddFurniture,
  onUpdateFurniture,
  onAddCustomDimension,
  onDuplicateSelection,
  onDeleteSelection,
  onPushHistory,
}) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [size, setSize] = useState({ width: 960, height: 640 });

  // Viewport transform: screenX = RULER_LEFT + (width - RULER_LEFT)/2 + pan.x + worldX * pxPerCm
  const [pan, setPan] = useState<Point>({ x: 0, y: 0 });
  const pxPerCm = (zoomPct / 100) * BASE_PX_PER_CM;

  const [cursorWorld, setCursorWorld] = useState<Point | null>(null);
  const [drag, setDrag] = useState<DragState>(null);
  const [wallChainStart, setWallChainStart] = useState<Point | null>(null);
  const [spacePressed, setSpacePressed] = useState(false);
  const [hoveredDimWallId, setHoveredDimWallId] = useState<string | null>(null);
  const [alignLines, setAlignLines] = useState<AlignmentLine[]>([]);

  // Exact-size room bottom floating bar state
  const [exactW, setExactW] = useState(() => (isImperial(units) ? `14' 0"` : '400 cm'));
  const [exactD, setExactD] = useState(() => (isImperial(units) ? `12' 0"` : '300 cm'));

  // Inline dimension editing popup when clicking a wall length
  const [editingDim, setEditingDim] = useState<{
    wallId: string;
    x: number;
    y: number;
    value: string;
  } | null>(null);

  // Inline room rename popup on double-click
  const [editingRoom, setEditingRoom] = useState<{
    roomId: string;
    x: number;
    y: number;
    value: string;
  } | null>(null);

  // Store clickable dimension label boxes computed during render
  const dimHitBoxesRef = useRef<DimHitBox[]>([]);

  // Keep exact-size bar default units aligned when units switch
  useEffect(() => {
    setExactW(isImperial(units) ? `14' 0"` : units === 'm' ? '4.00 m' : '400 cm');
    setExactD(isImperial(units) ? `12' 0"` : units === 'm' ? '3.00 m' : '300 cm');
  }, [units]);

  // Measure container size synchronously before paint + via ResizeObserver
  useLayoutEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const measure = () => {
      const rect = el.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) {
        setSize((prev) =>
          prev.width === Math.floor(rect.width) && prev.height === Math.floor(rect.height)
            ? prev
            : { width: Math.floor(rect.width), height: Math.floor(rect.height) }
        );
      }
    };
    measure();
    const obs = new ResizeObserver(measure);
    obs.observe(el);
    return () => obs.disconnect();
  }, []);

  // Spacebar temporary pan mode
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.code === 'Space' && !isInputFocused()) {
        e.preventDefault();
        setSpacePressed(true);
      }
      if (e.key === 'Escape') {
        setWallChainStart(null);
        setDrag(null);
        setEditingDim(null);
      }
    };
    const onKeyUp = (e: KeyboardEvent) => {
      if (e.code === 'Space') setSpacePressed(false);
    };
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
    };
  }, []);

  const isInputFocused = () => {
    const tag = document.activeElement?.tagName;
    return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || tag === 'BUTTON' || !!document.querySelector('dialog[open]');
  };

  // Zoom-to-fit logic
  const fitToFloor = useCallback(() => {
    const bounds = getFloorBounds(floor);
    const viewW = Math.max(200, size.width - RULER_LEFT);
    const viewH = Math.max(200, size.height - RULER_TOP);
    if (bounds.isEmpty) {
      onZoomChange(115);
      setPan({ x: 0, y: 0 });
      return;
    }
    const padCm = 130;
    const spanX = bounds.maxX - bounds.minX + padCm * 2;
    const spanY = bounds.maxY - bounds.minY + padCm * 2;
    const targetScale = Math.max(0.25, Math.min(2.6, Math.min(viewW / spanX, viewH / spanY)));
    const pct = Math.round((targetScale / BASE_PX_PER_CM) * 100);
    const cx = (bounds.minX + bounds.maxX) / 2;
    const cy = (bounds.minY + bounds.maxY) / 2;
    onZoomChange(pct);
    setPan({ x: -cx * targetScale, y: -cy * targetScale });
  }, [floor, onZoomChange, size.height, size.width]);

  const didInitialFitRef = useRef<string | null>(null);
  useEffect(() => {
    if (size.width > 100 && didInitialFitRef.current !== floor.id) {
      didInitialFitRef.current = floor.id;
      fitToFloor();
    }
  }, [fitToFloor, floor.id, size.width]);

  useEffect(() => {
    if (fitRequestKey > 0) fitToFloor();
  }, [fitRequestKey]);

  const worldToScreen = useCallback(
    (wx: number, wy: number): Point => ({
      x: RULER_LEFT + (size.width - RULER_LEFT) / 2 + pan.x + wx * pxPerCm,
      y: RULER_TOP + (size.height - RULER_TOP) / 2 + pan.y + wy * pxPerCm,
    }),
    [pan.x, pan.y, pxPerCm, size.height, size.width]
  );

  const screenToWorld = useCallback(
    (sx: number, sy: number): Point => ({
      x: (sx - RULER_LEFT - (size.width - RULER_LEFT) / 2 - pan.x) / pxPerCm,
      y: (sy - RULER_TOP - (size.height - RULER_TOP) / 2 - pan.y) / pxPerCm,
    }),
    [pan.x, pan.y, pxPerCm, size.height, size.width]
  );

  const snapWorld = useCallback(
    (pt: Point, snapToWalls = true): Point => {
      if (snapToWalls) {
        const hit = findWallSnapTarget(pt, floor.walls, 14 / pxPerCm);
        if (hit) return hit.point;
      }
      const step = getSnapStepCm(units);
      return {
        x: Math.round(pt.x / step) * step,
        y: Math.round(pt.y / step) * step,
      };
    },
    [floor.walls, pxPerCm, units]
  );

  /** Find nearest wall for hosting a door/window/passthrough */
  const findHoveredWallForOpening = useCallback(
    (pt: Point): { wall: Wall; offsetCm: number; distCm: number } | null => {
      let best: { wall: Wall; offsetCm: number; distCm: number } | null = null;
      const threshold = Math.max(26, 22 / pxPerCm);
      for (const w of floor.walls) {
        const proj = projectPointOnSegment(pt, w.a, w.b);
        if (proj.distCm < threshold && (!best || proj.distCm < best.distCm)) {
          best = { wall: w, offsetCm: proj.offsetCm, distCm: proj.distCm };
        }
      }
      return best;
    },
    [floor.walls, pxPerCm]
  );

  const getActiveOpeningStyle = useCallback(() => {
    if (tool === 'door') return findOpeningStyle(activeDoorStyleId, 'door');
    if (tool === 'window') return findOpeningStyle(activeWindowStyleId, 'window');
    return PASSTHROUGH_STYLE;
  }, [activeDoorStyleId, activeWindowStyleId, tool]);

  // Helper: get rotation handle screen position for selected furniture
  const getRotationHandleScreen = useCallback(
    (item: FurnitureItem): Point => {
      const radiusCm = Math.hypot(item.widthCm, item.depthCm) / 2 + 24 / pxPerCm;
      const rad = ((item.rotation - 90) * Math.PI) / 180;
      return worldToScreen(
        item.x + Math.cos(rad) * radiusCm,
        item.y + Math.sin(rad) * radiusCm
      );
    },
    [pxPerCm, worldToScreen]
  );

  // --- Mouse wheel zoom-to-cursor ---
  const handleWheel = useCallback(
    (e: React.WheelEvent<HTMLCanvasElement>) => {
      e.preventDefault();
      const rect = e.currentTarget.getBoundingClientRect();
      const sx = e.clientX - rect.left;
      const sy = e.clientY - rect.top;
      const before = screenToWorld(sx, sy);

      const factor = e.deltaY < 0 ? 1.12 : 1 / 1.12;
      const nextZoom = Math.max(25, Math.min(400, Math.round(zoomPct * factor)));
      const nextPxPerCm = (nextZoom / 100) * BASE_PX_PER_CM;

      const nextPanX = sx - RULER_LEFT - (size.width - RULER_LEFT) / 2 - before.x * nextPxPerCm;
      const nextPanY = sy - RULER_TOP - (size.height - RULER_TOP) / 2 - before.y * nextPxPerCm;
      onZoomChange(nextZoom);
      setPan({ x: nextPanX, y: nextPanY });
    },
    [onZoomChange, screenToWorld, size.height, size.width, zoomPct]
  );

  // --- Pointer down ---
  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const sx = e.clientX - rect.left;
    const sy = e.clientY - rect.top;
    if (sx < RULER_LEFT || sy < RULER_TOP) return;

    e.currentTarget.setPointerCapture(e.pointerId);
    setEditingDim(null);
    setEditingRoom(null);

    const worldPt = screenToWorld(sx, sy);

    // Pan with middle mouse, Hand tool, or Space+drag
    if (e.button === 1 || tool === 'pan' || spacePressed) {
      setDrag({ kind: 'pan', startX: sx, startY: sy, origPanX: pan.x, origPanY: pan.y });
      return;
    }

    if (e.button !== 0) return;

    // 1. Room rectangle drawing
    if (tool === 'room') {
      const snapped = snapWorld(worldPt);
      setDrag({ kind: 'room-draw', start: snapped, current: snapped });
      return;
    }

    // 2. Straight wall chain drawing
    if (tool === 'wall') {
      const snapped = snapWorld(worldPt);
      if (!wallChainStart) {
        setWallChainStart(snapped);
      } else {
        const constrained = applyOrthoSnap(wallChainStart, snapped, !e.altKey);
        if (dist(wallChainStart, constrained) > 10) {
          onAddWallSegment(wallChainStart, constrained);
          // Stop chain if it closed onto an existing endpoint
          const closedOnExisting = floor.walls.some(
            (w) => dist(w.a, constrained) < 4 || dist(w.b, constrained) < 4
          );
          setWallChainStart(closedOnExisting ? null : constrained);
        }
      }
      return;
    }

    // 3. Door / Window / Passthrough placement
    if (tool === 'door' || tool === 'window' || tool === 'passthrough') {
      const hit = findHoveredWallForOpening(worldPt);
      if (hit) {
        const style = getActiveOpeningStyle();
        const wLen = wallLength(hit.wall);
        if (wLen < 20) return;
        const clampedWidth = Math.min(style.widthCm, wLen - 12);
        const clampedOffset = Math.max(
          clampedWidth / 2 + 6,
          Math.min(wLen - clampedWidth / 2 - 6, hit.offsetCm)
        );
        onAddOpening({
          kind: style.kind,
          styleId: style.id,
          wallId: hit.wall.id,
          offsetCm: clampedOffset,
          widthCm: clampedWidth,
          heightCm: style.heightCm,
          sillHeightCm: style.sillHeightCm,
          hinge: 'left',
          swing: 'inward',
          openAngle: style.kind === 'door' ? 90 : 0,
        });
        if (!e.shiftKey) setTool('select');
      }
      return;
    }

    // 4. Furniture placement
    if (tool === 'furniture' && activeCatalogId) {
      const snapped = snapWorld(worldPt, false);
      onAddFurniture(activeCatalogId, snapped);
      if (!e.shiftKey) setTool('select');
      return;
    }

    // 5. Measure / Custom Dimension
    if (tool === 'measure' || tool === 'dimension') {
      const snapped = snapWorld(worldPt);
      setDrag({
        kind: 'measure-draw',
        start: snapped,
        current: snapped,
        persistent: tool === 'dimension',
      });
      return;
    }

    // 6. Select tool interactions
    // 6a. Check clickable wall dimension label first!
    for (const box of dimHitBoxesRef.current) {
      if (Math.abs(sx - box.screenX) < 34 && Math.abs(sy - box.screenY) < 13) {
        setSelection({ type: 'wall', id: box.wallId });
        setEditingDim({
          wallId: box.wallId,
          x: box.screenX,
          y: box.screenY,
          value: formatLength(box.lengthCm, units),
        });
        return;
      }
    }

    // 6b. Check selected furniture handles (rotation handle + 4 corners)
    if (selection?.type === 'furniture') {
      const item = floor.furniture.find((f) => f.id === selection.id);
      if (item && !item.locked) {
        const rotHandle = getRotationHandleScreen(item);
        if (Math.hypot(sx - rotHandle.x, sy - rotHandle.y) <= 13) {
          onPushHistory();
          setDrag({ kind: 'furniture-rotate', id: item.id });
          return;
        }
        const corners = getOrientedCorners(
          item.x,
          item.y,
          item.widthCm,
          item.depthCm,
          item.rotation
        );
        for (let ci = 0; ci < corners.length; ci++) {
          const sp = worldToScreen(corners[ci].x, corners[ci].y);
          if (Math.hypot(sx - sp.x, sy - sp.y) <= 9) {
            onPushHistory();
            setDrag({ kind: 'furniture-resize', id: item.id, cornerIdx: ci, orig: { ...item } });
            return;
          }
        }
      }
    }

    // 6b-bis. Check selected wall endpoint handles (drag corners freely!)
    if (selection?.type === 'wall') {
      const selWall = floor.walls.find((w) => w.id === selection.id);
      if (selWall) {
        const pa = worldToScreen(selWall.a.x, selWall.a.y);
        const pb = worldToScreen(selWall.b.x, selWall.b.y);
        if (Math.hypot(sx - pa.x, sy - pa.y) <= 10) {
          onPushHistory();
          setDrag({
            kind: 'wall-endpoint',
            wallId: selWall.id,
            end: 'a',
            origPoint: { ...selWall.a },
            origWalls: JSON.parse(JSON.stringify(floor.walls)),
          });
          return;
        }
        if (Math.hypot(sx - pb.x, sy - pb.y) <= 10) {
          onPushHistory();
          setDrag({
            kind: 'wall-endpoint',
            wallId: selWall.id,
            end: 'b',
            origPoint: { ...selWall.b },
            origWalls: JSON.parse(JSON.stringify(floor.walls)),
          });
          return;
        }
      }
    }

    // 6c. Hit-test furniture (top-most first)
    if (layers.furniture) {
      for (let i = floor.furniture.length - 1; i >= 0; i--) {
        const item = floor.furniture[i];
        if (pointInFurniture(worldPt, item, 4 / pxPerCm)) {
          setSelection({ type: 'furniture', id: item.id });
          if (!item.locked) {
            onPushHistory();
            setDrag({
              kind: 'furniture-move',
              id: item.id,
              grabOffset: { x: worldPt.x - item.x, y: worldPt.y - item.y },
            });
          }
          return;
        }
      }
    }

    // 6d. Hit-test openings
    if (layers.openings) {
      const wallById = new Map(floor.walls.map((w) => [w.id, w]));
      for (const op of floor.openings) {
        const w = wallById.get(op.wallId);
        if (!w) continue;
        const proj = projectPointOnSegment(worldPt, w.a, w.b);
        const withinSpan = Math.abs(proj.offsetCm - op.offsetCm) <= op.widthCm / 2 + 6;
        const withinDist = proj.distCm <= Math.max(w.thicknessCm, 22 / pxPerCm);
        if (withinSpan && withinDist) {
          setSelection({ type: 'opening', id: op.id });
          onPushHistory();
          setDrag({ kind: 'opening-slide', id: op.id, wallId: w.id });
          return;
        }
      }
    }

    // 6e. Hit-test walls
    for (const w of floor.walls) {
      const proj = projectPointOnSegment(worldPt, w.a, w.b);
      if (proj.distCm <= Math.max(w.thicknessCm / 2 + 6, 10 / pxPerCm)) {
        setSelection({ type: 'wall', id: w.id });
        onPushHistory();
        setDrag({
          kind: 'wall-move',
          wallId: w.id,
          startWorld: worldPt,
          origWalls: JSON.parse(JSON.stringify(floor.walls)),
        });
        return;
      }
    }

    // 6f. Hit-test custom dimensions
    if (layers.dimensions && floor.dimensions?.length) {
      for (const dim of floor.dimensions) {
        const proj = projectPointOnSegment(worldPt, dim.a, dim.b);
        if (proj.distCm <= Math.max(12, 12 / pxPerCm)) {
          setSelection({ type: 'dimension', id: dim.id });
          return;
        }
      }
    }

    // 6g. Hit-test rooms
    for (const r of floor.rooms) {
      if (pointInPolygon(worldPt, r.polygon)) {
        setSelection({ type: 'room', id: r.id });
        return;
      }
    }

    // Clicked empty space -> deselect & allow gentle drag-pan
    setSelection(null);
    setDrag({ kind: 'pan', startX: sx, startY: sy, origPanX: pan.x, origPanY: pan.y });
  };

  // --- Pointer move ---
  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const sx = e.clientX - rect.left;
    const sy = e.clientY - rect.top;
    const worldPt = screenToWorld(sx, sy);
    setCursorWorld(worldPt);

    if (!drag) {
      if (tool === 'select') {
        const hitDim = dimHitBoxesRef.current.find(
          (b) => Math.abs(sx - b.screenX) < 34 && Math.abs(sy - b.screenY) < 13
        );
        const nextId = hitDim ? hitDim.wallId : null;
        if (nextId !== hoveredDimWallId) setHoveredDimWallId(nextId);
      } else if (hoveredDimWallId !== null) {
        setHoveredDimWallId(null);
      }
      return;
    }

    if (drag.kind === 'pan') {
      setPan({
        x: drag.origPanX + (sx - drag.startX),
        y: drag.origPanY + (sy - drag.startY),
      });
      return;
    }

    if (drag.kind === 'room-draw') {
      setDrag({ ...drag, current: snapWorld(worldPt) });
      return;
    }

    if (drag.kind === 'measure-draw') {
      setDrag({ ...drag, current: snapWorld(worldPt) });
      return;
    }

    if (drag.kind === 'furniture-move') {
      const item = floor.furniture.find((f) => f.id === drag.id);
      const rawX = worldPt.x - drag.grabOffset.x;
      const rawY = worldPt.y - drag.grabOffset.y;
      if (item && !e.altKey) {
        const gridSnap = snapWorld({ x: rawX, y: rawY }, false);
        const mag = computeMagneticFurniturePos(item, gridSnap, floor, 12);
        setAlignLines(mag.alignLines);
        onUpdateFurniture(drag.id, { x: mag.x, y: mag.y }, false);
      } else {
        setAlignLines([]);
        onUpdateFurniture(drag.id, { x: rawX, y: rawY }, false);
      }
      return;
    }

    if (drag.kind === 'furniture-rotate') {
      const item = floor.furniture.find((f) => f.id === drag.id);
      if (!item) return;
      const angRad = Math.atan2(worldPt.y - item.y, worldPt.x - item.x);
      let deg = (angRad * 180) / Math.PI + 90;
      deg = ((deg % 360) + 360) % 360;
      if (!e.altKey) {
        deg = Math.round(deg / 15) * 15;
      } else {
        deg = Math.round(deg);
      }
      deg = deg % 360;
      onUpdateFurniture(drag.id, { rotation: deg }, false);
      return;
    }

    if (drag.kind === 'furniture-resize') {
      const orig = drag.orig;
      const rad = (-orig.rotation * Math.PI) / 180;
      const dx = worldPt.x - orig.x;
      const dy = worldPt.y - orig.y;
      const lx = dx * Math.cos(rad) - dy * Math.sin(rad);
      const ly = dx * Math.sin(rad) + dy * Math.cos(rad);
      const step = getSnapStepCm(units);
      const newW = Math.max(25, Math.round((Math.abs(lx) * 2) / step) * step);
      const newD = Math.max(25, Math.round((Math.abs(ly) * 2) / step) * step);
      onUpdateFurniture(drag.id, { widthCm: newW, depthCm: newD }, false);
      return;
    }

    if (drag.kind === 'opening-slide') {
      // Allow sliding smoothly along host wall OR transferring to a nearby wall!
      const nearest = findHoveredWallForOpening(worldPt);
      const targetWall = nearest?.wall || floor.walls.find((x) => x.id === drag.wallId);
      if (!targetWall) return;
      const proj = projectPointOnSegment(worldPt, targetWall.a, targetWall.b);
      const step = getSnapStepCm(units);
      const snappedOffset = Math.round(proj.offsetCm / step) * step;
      if (targetWall.id !== drag.wallId) {
        setDrag({ ...drag, wallId: targetWall.id });
        onUpdateOpening(drag.id, { wallId: targetWall.id, offsetCm: snappedOffset }, false);
      } else {
        onUpdateOpening(drag.id, { offsetCm: snappedOffset }, false);
      }
      return;
    }

    if (drag.kind === 'wall-endpoint') {
      const snapped = snapWorld(worldPt, false);
      const TOL = 3.0;
      onMoveWalls(() => {
        return drag.origWalls.map((w) => {
          const moveA =
            (w.id === drag.wallId && drag.end === 'a') || dist(w.a, drag.origPoint) <= TOL;
          const moveB =
            (w.id === drag.wallId && drag.end === 'b') || dist(w.b, drag.origPoint) <= TOL;
          if (!moveA && !moveB) return w;
          return {
            ...w,
            a: moveA ? { ...snapped } : { ...w.a },
            b: moveB ? { ...snapped } : { ...w.b },
          };
        });
      }, false);
      return;
    }

    if (drag.kind === 'wall-move') {
      const origWall = drag.origWalls.find((w) => w.id === drag.wallId);
      if (!origWall) return;
      const n = wallNormal(origWall);
      const rawDx = worldPt.x - drag.startWorld.x;
      const rawDy = worldPt.y - drag.startWorld.y;
      const projDist = rawDx * n.x + rawDy * n.y;
      const step = getSnapStepCm(units);
      const snappedDist = Math.round(projDist / step) * step;
      const sxMove = n.x * snappedDist;
      const syMove = n.y * snappedDist;
      const TOL = 3.0;

      onMoveWalls(() => {
        return drag.origWalls.map((w) => {
          const moveA =
            w.id === drag.wallId ||
            dist(w.a, origWall.a) <= TOL ||
            dist(w.a, origWall.b) <= TOL;
          const moveB =
            w.id === drag.wallId ||
            dist(w.b, origWall.a) <= TOL ||
            dist(w.b, origWall.b) <= TOL;
          if (!moveA && !moveB) return w;
          return {
            ...w,
            a: moveA ? { x: w.a.x + sxMove, y: w.a.y + syMove } : { ...w.a },
            b: moveB ? { x: w.b.x + sxMove, y: w.b.y + syMove } : { ...w.b },
          };
        });
      }, false);
    }
  };

  // --- Pointer up ---
  const handlePointerUp = () => {
    if (!drag) return;
    if (drag.kind === 'room-draw') {
      const wCm = Math.abs(drag.current.x - drag.start.x);
      const dCm = Math.abs(drag.current.y - drag.start.y);
      if (wCm >= 40 && dCm >= 40) {
        const cx = (drag.start.x + drag.current.x) / 2;
        const cy = (drag.start.y + drag.current.y) / 2;
        onAddRectangleRoom(wCm, dCm, { x: cx, y: cy });
      }
    } else if (drag.kind === 'measure-draw' && drag.persistent) {
      if (dist(drag.start, drag.current) >= 15) {
        onAddCustomDimension(drag.start, drag.current);
      }
    }
    setDrag(null);
    setAlignLines([]);
  };

  const handleDoubleClick = (e: React.MouseEvent<HTMLCanvasElement>) => {
    if (tool === 'wall' && wallChainStart) {
      setWallChainStart(null);
      return;
    }
    if (tool === 'select') {
      const rect = e.currentTarget.getBoundingClientRect();
      const sx = e.clientX - rect.left;
      const sy = e.clientY - rect.top;
      const worldPt = screenToWorld(sx, sy);
      for (const r of floor.rooms) {
        if (pointInPolygon(worldPt, r.polygon)) {
          const c = polygonCentroid(r.polygon);
          const cp = worldToScreen(c.x, c.y);
          setSelection({ type: 'room', id: r.id });
          setEditingRoom({ roomId: r.id, x: cp.x, y: cp.y, value: r.name });
          return;
        }
      }
    }
  };

  const handleCanvasDrop = (e: React.DragEvent<HTMLCanvasElement>) => {
    e.preventDefault();
    const catId = e.dataTransfer.getData('application/x-spaceplanner-catalog');
    if (!catId) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const sx = e.clientX - rect.left;
    const sy = e.clientY - rect.top;
    const snapped = snapWorld(screenToWorld(sx, sy), false);
    onAddFurniture(catId, snapped);
    setTool('select');
  };

  // --- Exact size bar submit ---
  const handleAddExactRoom = (e: React.FormEvent) => {
    e.preventDefault();
    const wCm = parseLengthInput(exactW, units);
    const dCm = parseLengthInput(exactD, units);
    if (!wCm || !dCm || wCm < 40 || dCm < 40) return;

    // Place nicely to the right of existing content if floor isn't empty
    let center: Point = { x: 0, y: 0 };
    const bounds = getFloorBounds(floor);
    if (!bounds.isEmpty) {
      center = { x: bounds.maxX + wCm / 2 + 80, y: (bounds.minY + bounds.maxY) / 2 };
    }
    onAddRectangleRoom(wCm, dCm, center);
  };

  // --- Commit inline wall dimension edit ---
  const handleCommitDimEdit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingDim) return;
    const cm = parseLengthInput(editingDim.value, units);
    if (cm && cm >= 30) {
      onResizeWall(editingDim.wallId, cm);
    }
    setEditingDim(null);
  };

  // --- Floating quick action bar coordinates for selected element ---
  const floatingToolbarPos = useMemo(() => {
    if (!selection || drag) return null;
    if (selection.type === 'furniture') {
      const item = floor.furniture.find((f) => f.id === selection.id);
      if (!item) return null;
      const p = worldToScreen(item.x, item.y);
      const rPx = (Math.hypot(item.widthCm, item.depthCm) / 2) * pxPerCm;
      return {
        x: Math.max(RULER_LEFT + 90, Math.min(size.width - 110, p.x)),
        y: Math.max(RULER_TOP + 24, Math.min(size.height - 54, p.y + rPx + 24)),
        item,
      };
    }
    if (selection.type === 'opening') {
      const op = floor.openings.find((o) => o.id === selection.id);
      if (!op) return null;
      const w = floor.walls.find((x) => x.id === op.wallId);
      if (!w) return null;
      const u = wallUnit(w);
      const p = worldToScreen(w.a.x + u.x * op.offsetCm, w.a.y + u.y * op.offsetCm);
      return {
        x: Math.max(RULER_LEFT + 110, Math.min(size.width - 120, p.x)),
        y: Math.max(RULER_TOP + 24, Math.min(size.height - 54, p.y + 34)),
        opening: op,
      };
    }
    if (selection.type === 'room') {
      const room = floor.rooms.find((r) => r.id === selection.id);
      if (!room || room.polygon.length === 0) return null;
      const minY = Math.min(...room.polygon.map((pt) => pt.y));
      const c = polygonCentroid(room.polygon);
      const topPx = worldToScreen(c.x, minY);
      return {
        x: Math.max(RULER_LEFT + 140, Math.min(size.width - 140, topPx.x)),
        y: Math.max(RULER_TOP + 12, Math.min(size.height - 54, topPx.y - 62)),
        room,
      };
    }
    return null;
  }, [drag, floor.furniture, floor.openings, floor.rooms, floor.walls, pxPerCm, selection, size.height, size.width, worldToScreen]);

  // --- Main High-DPI Canvas Render Loop ---
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = Math.floor(size.width * dpr);
    canvas.height = Math.floor(size.height * dpr);

    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    ctx.save();
    ctx.scale(dpr, dpr);

    const W = size.width;
    const H = size.height;
    const gridStepCm = getAdaptiveGridStepCm(units, pxPerCm);

    // 1. Warm ivory drafting background
    ctx.fillStyle = '#f6f5f1';
    ctx.fillRect(0, 0, W, H);

    // Clip workspace area (excluding rulers)
    ctx.save();
    ctx.beginPath();
    ctx.rect(RULER_LEFT, RULER_TOP, W - RULER_LEFT, H - RULER_TOP);
    ctx.clip();

    // 2. Architectural Grid
    if (layers.grid) {
      const topLeft = screenToWorld(RULER_LEFT, RULER_TOP);
      const botRight = screenToWorld(W, H);
      const minorStep = gridStepCm / 2;

      const startMinorX = Math.floor(topLeft.x / minorStep) * minorStep;
      const startMinorY = Math.floor(topLeft.y / minorStep) * minorStep;

      ctx.strokeStyle = '#eceae4';
      ctx.lineWidth = 1;
      ctx.beginPath();
      for (let x = startMinorX; x <= botRight.x; x += minorStep) {
        const sx = Math.round(worldToScreen(x, 0).x) + 0.5;
        ctx.moveTo(sx, RULER_TOP);
        ctx.lineTo(sx, H);
      }
      for (let y = startMinorY; y <= botRight.y; y += minorStep) {
        const sy = Math.round(worldToScreen(0, y).y) + 0.5;
        ctx.moveTo(RULER_LEFT, sy);
        ctx.lineTo(W, sy);
      }
      ctx.stroke();

      const startMajorX = Math.floor(topLeft.x / gridStepCm) * gridStepCm;
      const startMajorY = Math.floor(topLeft.y / gridStepCm) * gridStepCm;
      ctx.strokeStyle = '#e2dfd7';
      ctx.lineWidth = 1;
      ctx.beginPath();
      for (let x = startMajorX; x <= botRight.x; x += gridStepCm) {
        const sx = Math.round(worldToScreen(x, 0).x) + 0.5;
        ctx.moveTo(sx, RULER_TOP);
        ctx.lineTo(sx, H);
      }
      for (let y = startMajorY; y <= botRight.y; y += gridStepCm) {
        const sy = Math.round(worldToScreen(0, y).y) + 0.5;
        ctx.moveTo(RULER_LEFT, sy);
        ctx.lineTo(W, sy);
      }
      ctx.stroke();
    }

    // 3. Rooms Fill & Architectural Floor Finishes
    for (const room of floor.rooms) {
      if (room.polygon.length < 3) continue;
      const isSelected = selection?.type === 'room' && selection.id === room.id;
      const fin =
        FLOOR_FINISHES.find((f) => f.id === (room.floorFinish || 'default')) ||
        FLOOR_FINISHES[0];

      ctx.save();
      ctx.beginPath();
      room.polygon.forEach((p, idx) => {
        const sp = worldToScreen(p.x, p.y);
        if (idx === 0) ctx.moveTo(sp.x, sp.y);
        else ctx.lineTo(sp.x, sp.y);
      });
      ctx.closePath();
      ctx.fillStyle = fin.fill;
      ctx.fill();

      // Subtle clipped architectural plank or tile floor texture
      if (fin.pattern !== 'none') {
        ctx.save();
        ctx.clip();
        const xs = room.polygon.map((p) => p.x);
        const ys = room.polygon.map((p) => p.y);
        const minX = Math.min(...xs);
        const maxX = Math.max(...xs);
        const minY = Math.min(...ys);
        const maxY = Math.max(...ys);
        ctx.strokeStyle = fin.lineColor;
        ctx.lineWidth = 1;
        if (fin.pattern === 'plank') {
          const plankW = 20; // 20 cm hardwood plank width
          ctx.beginPath();
          for (let y = minY; y <= maxY; y += plankW) {
            const p0 = worldToScreen(minX, y);
            const p1 = worldToScreen(maxX, y);
            ctx.moveTo(p0.x, p0.y);
            ctx.lineTo(p1.x, p1.y);
          }
          ctx.stroke();
        } else if (fin.pattern === 'tile') {
          const tileCm = 45;
          ctx.beginPath();
          for (let x = minX; x <= maxX; x += tileCm) {
            const p0 = worldToScreen(x, minY);
            const p1 = worldToScreen(x, maxY);
            ctx.moveTo(p0.x, p0.y);
            ctx.lineTo(p1.x, p1.y);
          }
          for (let y = minY; y <= maxY; y += tileCm) {
            const p0 = worldToScreen(minX, y);
            const p1 = worldToScreen(maxX, y);
            ctx.moveTo(p0.x, p0.y);
            ctx.lineTo(p1.x, p1.y);
          }
          ctx.stroke();
        }
        ctx.restore();
      }

      if (isSelected) {
        ctx.fillStyle = 'rgba(59, 130, 246, 0.08)';
        ctx.fill();
        ctx.strokeStyle = '#3b82f6';
        ctx.lineWidth = 1.5;
        ctx.setLineDash([5, 4]);
        ctx.stroke();
        ctx.setLineDash([]);
      }
      ctx.restore();
    }

    // 4. Furniture Layer (rugs first, then rest)
    if (layers.furniture) {
      const sortedFurniture = [...floor.furniture].sort((a, b) =>
        a.catalogId === 'rug' ? -1 : b.catalogId === 'rug' ? 1 : 0
      );
      for (const item of sortedFurniture) {
        const isSelected = selection?.type === 'furniture' && selection.id === item.id;
        const sp = worldToScreen(item.x, item.y);
        ctx.save();
        ctx.translate(sp.x, sp.y);
        ctx.rotate((item.rotation * Math.PI) / 180);
        ctx.scale(pxPerCm, pxPerCm);
        drawFurnitureSymbol(ctx, item.catalogId, item.widthCm, item.depthCm, item.finish, {
          selected: isSelected,
          lineWidth: 1.35 / pxPerCm,
        });
        ctx.restore();
      }
    }

    // 5. Walls Layer
    const wallMap = new Map(floor.walls.map((w) => [w.id, w]));
    if (layers.walls) {
      for (const wall of floor.walls) {
        const isSelected = selection?.type === 'wall' && selection.id === wall.id;
        const preset = WALL_PRESETS.find((p) => p.id === wall.wallType) || WALL_PRESETS[2];
        const n = wallNormal(wall);
        const u = wallUnit(wall);
        const ht = wall.thicknessCm / 2;
        // Extend slightly at ends by half-thickness for crisp mitered square corners
        const ax = wall.a.x - u.x * ht;
        const ay = wall.a.y - u.y * ht;
        const bx = wall.b.x + u.x * ht;
        const by = wall.b.y + u.y * ht;
        const pts = [
          worldToScreen(ax + n.x * ht, ay + n.y * ht),
          worldToScreen(bx + n.x * ht, by + n.y * ht),
          worldToScreen(bx - n.x * ht, by - n.y * ht),
          worldToScreen(ax - n.x * ht, ay - n.y * ht),
        ];

        ctx.beginPath();
        ctx.moveTo(pts[0].x, pts[0].y);
        ctx.lineTo(pts[1].x, pts[1].y);
        ctx.lineTo(pts[2].x, pts[2].y);
        ctx.lineTo(pts[3].x, pts[3].y);
        ctx.closePath();
        ctx.fillStyle = isSelected ? '#dbeafe' : preset.fill;
        ctx.fill();
        ctx.strokeStyle = isSelected ? '#2563eb' : preset.stroke;
        ctx.lineWidth = isSelected ? 2 : 1.4;
        ctx.stroke();

        // Draggable endpoint handles on selected wall
        if (isSelected) {
          for (const ep of [wall.a, wall.b]) {
            const epPx = worldToScreen(ep.x, ep.y);
            ctx.save();
            ctx.fillStyle = '#ffffff';
            ctx.strokeStyle = '#2563eb';
            ctx.lineWidth = 2;
            ctx.beginPath();
            ctx.arc(epPx.x, epPx.y, 5.5, 0, Math.PI * 2);
            ctx.fill();
            ctx.stroke();
            ctx.restore();
          }
        }
      }
    }

    // 6. Openings Layer (Doors, Windows, Passthroughs)
    if (layers.openings) {
      for (const op of floor.openings) {
        const wall = wallMap.get(op.wallId);
        if (!wall) continue;
        const isSelected = selection?.type === 'opening' && selection.id === op.id;
        drawOpeningOnCanvas(
          ctx,
          wall,
          op,
          isSelected,
          layers.sillHeights,
          units,
          pxPerCm,
          worldToScreen
        );
      }
    }

    // 7. Room Labels & Area Readouts
    for (const room of floor.rooms) {
      if (!layers.roomLabels && !layers.roomAreas) continue;
      const c = polygonCentroid(room.polygon);
      const cp = worldToScreen(c.x, c.y);
      ctx.save();
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      if (layers.roomLabels) {
        ctx.font = '600 12.5px Inter, system-ui, sans-serif';
        ctx.fillStyle = '#374151';
        ctx.fillText(room.name, cp.x, layers.roomAreas ? cp.y - 8 : cp.y);
      }
      if (layers.roomAreas) {
        const areaText = formatArea(room.areaCm2, units);
        ctx.font = '600 11px "JetBrains Mono", monospace';
        const tw = ctx.measureText(areaText).width + 10;
        const ay = layers.roomLabels ? cp.y + 9 : cp.y;
        ctx.fillStyle = 'rgba(255, 255, 255, 0.85)';
        ctx.fillRect(cp.x - tw / 2, ay - 9, tw, 18);
        ctx.fillStyle = '#4b5563';
        ctx.fillText(areaText, cp.x, ay);
      }
      ctx.restore();
    }

    // 8. Auto Wall Dimensions & Opening Split Dimensions
    const hitBoxes: DimHitBox[] = [];
    if (layers.dimensions && layers.wallMeasureLines) {
      for (const wall of floor.walls) {
        const len = wallLength(wall);
        if (len < 15) continue;
        const u = wallUnit(wall);
        const n = wallNormal(wall);
        const outN = { x: -n.x, y: -n.y };
        const isSelectedWall = selection?.type === 'wall' && selection.id === wall.id;
        const isHoveredDim = hoveredDimWallId === wall.id;
        const highlightOverall = isSelectedWall || isHoveredDim;
        const spans = getWallOpeningSpans(wall, floor.openings);
        const innerOff = wall.thicknessCm / 2 + 18 / pxPerCm;

        const drawDimLine = (
          s0: number,
          s1: number,
          offCm: number,
          color: string,
          boldBg: boolean,
          recordHit: boolean
        ) => {
          const p0 = worldToScreen(
            wall.a.x + u.x * s0 + outN.x * offCm,
            wall.a.y + u.y * s0 + outN.y * offCm
          );
          const p1 = worldToScreen(
            wall.a.x + u.x * s1 + outN.x * offCm,
            wall.a.y + u.y * s1 + outN.y * offCm
          );

          ctx.save();
          ctx.strokeStyle = boldBg ? '#2563eb' : '#9ca3af';
          ctx.lineWidth = boldBg ? 1.25 : 0.9;
          ctx.beginPath();
          ctx.moveTo(p0.x, p0.y);
          ctx.lineTo(p1.x, p1.y);
          ctx.stroke();

          // Architectural end ticks
          const tickLen = 4;
          const tdx = -u.y * tickLen;
          const tdy = u.x * tickLen;
          ctx.beginPath();
          ctx.moveTo(p0.x - tdx, p0.y - tdy);
          ctx.lineTo(p0.x + tdx, p0.y + tdy);
          ctx.moveTo(p1.x - tdx, p1.y - tdy);
          ctx.lineTo(p1.x + tdx, p1.y + tdy);
          ctx.stroke();

          const mx = (p0.x + p1.x) / 2;
          const my = (p0.y + p1.y) / 2;
          const label = formatLength(s1 - s0, units);
          ctx.font = '500 10.5px "JetBrains Mono", monospace';
          const tw = ctx.measureText(label).width + 10;

          if (recordHit) {
            hitBoxes.push({ wallId: wall.id, screenX: mx, screenY: my, lengthCm: s1 - s0 });
          }

          const angle = Math.atan2(p1.y - p0.y, p1.x - p0.x);
          const readable =
            angle > Math.PI / 2 || angle < -Math.PI / 2 ? angle + Math.PI : angle;

          ctx.translate(mx, my);
          ctx.rotate(readable);
          ctx.fillStyle = boldBg ? '#2563eb' : 'rgba(246, 245, 241, 0.94)';
          ctx.beginPath();
          ctx.roundRect(-tw / 2, -9, tw, 18, 4);
          ctx.fill();
          if (!boldBg) {
            ctx.strokeStyle = 'rgba(209, 213, 219, 0.8)';
            ctx.lineWidth = 0.7;
            ctx.stroke();
          }
          ctx.fillStyle = boldBg ? '#ffffff' : color;
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText(label, 0, 0.5);
          ctx.restore();
        };

        if (spans.length === 1) {
          drawDimLine(0, len, innerOff, '#374151', highlightOverall, true);
        } else {
          // Split segments for openings
          for (const sp of spans) {
            if (sp.lengthCm >= 15) {
              const isSelectedOp =
                selection?.type === 'opening' && selection.id === sp.openingId;
              drawDimLine(
                sp.startCm,
                sp.endCm,
                innerOff,
                sp.isOpening ? '#2563eb' : '#4b5563',
                isSelectedOp,
                false
              );
            }
          }
          // Outer overall wall dimension (clickable to resize!)
          const outerOff = innerOff + 24 / pxPerCm;
          drawDimLine(0, len, outerOff, '#1f2937', highlightOverall, true);
        }
      }
    }
    dimHitBoxesRef.current = hitBoxes;

    // 9. Custom Dimensions (tool I)
    if (layers.dimensions && floor.dimensions?.length) {
      for (const dim of floor.dimensions) {
        const isSelDim = selection?.type === 'dimension' && selection.id === dim.id;
        drawMeasureOverlay(
          ctx,
          dim.a,
          dim.b,
          units,
          worldToScreen,
          isSelDim ? '#ea580c' : '#2563eb',
          false
        );
      }
    }

    // 9b. Live magnetic center-alignment lines while dragging furniture
    if (alignLines.length > 0) {
      ctx.save();
      ctx.strokeStyle = '#0ea5e9';
      ctx.lineWidth = 1.1;
      ctx.setLineDash([5, 4]);
      for (const line of alignLines) {
        const p0 = worldToScreen(line.from.x, line.from.y);
        const p1 = worldToScreen(line.to.x, line.to.y);
        ctx.beginPath();
        ctx.moveTo(p0.x, p0.y);
        ctx.lineTo(p1.x, p1.y);
        ctx.stroke();
      }
      ctx.restore();
    }

    // 10. Selected Furniture Overlay: Spacing Guides + Bounding Box + Circular Rotation Compass Ring!
    if (selection?.type === 'furniture') {
      const item = floor.furniture.find((f) => f.id === selection.id);
      if (item) {
        // Blue spacing guidelines to nearest walls & furniture
        if (layers.spacingGuides) {
          const guides = computeSpacingGuides(item, floor);
          ctx.save();
          ctx.strokeStyle = '#3b82f6';
          ctx.lineWidth = 1;
          ctx.setLineDash([4, 3]);
          ctx.font = '600 10px "JetBrains Mono", monospace';
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          for (const g of guides) {
            const p0 = worldToScreen(g.from.x, g.from.y);
            const p1 = worldToScreen(g.to.x, g.to.y);
            ctx.beginPath();
            ctx.moveTo(p0.x, p0.y);
            ctx.lineTo(p1.x, p1.y);
            ctx.stroke();

            // Small endpoint ticks
            ctx.setLineDash([]);
            ctx.beginPath();
            if (g.orientation === 'h') {
              ctx.moveTo(p0.x, p0.y - 4);
              ctx.lineTo(p0.x, p0.y + 4);
              ctx.moveTo(p1.x, p1.y - 4);
              ctx.lineTo(p1.x, p1.y + 4);
            } else {
              ctx.moveTo(p0.x - 4, p0.y);
              ctx.lineTo(p0.x + 4, p0.y);
              ctx.moveTo(p1.x - 4, p1.y);
              ctx.lineTo(p1.x + 4, p1.y);
            }
            ctx.stroke();

            const label = formatLength(g.distanceCm, units);
            const mx = (p0.x + p1.x) / 2;
            const my = (p0.y + p1.y) / 2;
            const tw = ctx.measureText(label).width + 8;
            ctx.fillStyle = 'rgba(255, 255, 255, 0.94)';
            ctx.beginPath();
            ctx.roundRect(mx - tw / 2, my - 8, tw, 16, 3);
            ctx.fill();
            ctx.fillStyle = '#2563eb';
            ctx.fillText(label, mx, my + 0.5);
            ctx.setLineDash([4, 3]);
          }
          ctx.restore();
        }

        // Circular rotation compass ring (exact SpacePlanner video signature!)
        const centerPx = worldToScreen(item.x, item.y);
        const radiusPx = (Math.hypot(item.widthCm, item.depthCm) / 2) * pxPerCm + 24;
        ctx.save();
        ctx.strokeStyle = 'rgba(59, 130, 246, 0.45)';
        ctx.lineWidth = 1.2;
        ctx.beginPath();
        ctx.arc(centerPx.x, centerPx.y, radiusPx, 0, Math.PI * 2);
        ctx.stroke();

        // Subtle compass ticks every 90°
        for (let a = 0; a < 360; a += 90) {
          const rad = (a * Math.PI) / 180;
          ctx.beginPath();
          ctx.moveTo(
            centerPx.x + Math.cos(rad) * (radiusPx - 4),
            centerPx.y + Math.sin(rad) * (radiusPx - 4)
          );
          ctx.lineTo(
            centerPx.x + Math.cos(rad) * (radiusPx + 4),
            centerPx.y + Math.sin(rad) * (radiusPx + 4)
          );
          ctx.stroke();
        }

        // Rotation handle knob
        if (!item.locked) {
          const rh = getRotationHandleScreen(item);
          ctx.fillStyle = '#ffffff';
          ctx.strokeStyle = '#2563eb';
          ctx.lineWidth = 2;
          ctx.beginPath();
          ctx.arc(rh.x, rh.y, 7, 0, Math.PI * 2);
          ctx.fill();
          ctx.stroke();

          // Live degree badge while rotating
          if (drag?.kind === 'furniture-rotate') {
            const degText = `${item.rotation}°`;
            ctx.font = '600 11px "JetBrains Mono", monospace';
            const tw = ctx.measureText(degText).width + 12;
            ctx.fillStyle = '#1e293b';
            ctx.beginPath();
            ctx.roundRect(rh.x - tw / 2, rh.y - 26, tw, 20, 5);
            ctx.fill();
            ctx.fillStyle = '#ffffff';
            ctx.textAlign = 'center';
            ctx.textBaseline = 'middle';
            ctx.fillText(degText, rh.x, rh.y - 16);
          }

          // 4 Corner resize handles
          const corners = getOrientedCorners(
            item.x,
            item.y,
            item.widthCm,
            item.depthCm,
            item.rotation
          );
          for (const c of corners) {
            const cp = worldToScreen(c.x, c.y);
            ctx.fillStyle = '#ffffff';
            ctx.strokeStyle = '#2563eb';
            ctx.lineWidth = 1.6;
            ctx.beginPath();
            ctx.rect(cp.x - 4, cp.y - 4, 8, 8);
            ctx.fill();
            ctx.stroke();
          }
        }
        ctx.restore();
      }
    }

    // 11. Active Tool Live Previews
    // 11a. Room rectangle drag preview
    if (drag?.kind === 'room-draw') {
      const p0 = worldToScreen(drag.start.x, drag.start.y);
      const p1 = worldToScreen(drag.current.x, drag.current.y);
      const rx = Math.min(p0.x, p1.x);
      const ry = Math.min(p0.y, p1.y);
      const rw = Math.abs(p1.x - p0.x);
      const rh = Math.abs(p1.y - p0.y);
      const wCm = Math.abs(drag.current.x - drag.start.x);
      const dCm = Math.abs(drag.current.y - drag.start.y);

      ctx.save();
      ctx.fillStyle = 'rgba(59, 130, 246, 0.1)';
      ctx.strokeStyle = '#2563eb';
      ctx.lineWidth = 2;
      ctx.fillRect(rx, ry, rw, rh);
      ctx.strokeRect(rx, ry, rw, rh);

      if (wCm > 20 && dCm > 20) {
        drawBadge(ctx, rx + rw / 2, ry - 14, formatLength(wCm, units), '#2563eb');
        drawBadge(ctx, rx + rw + 36, ry + rh / 2, formatLength(dCm, units), '#2563eb');
        drawBadge(ctx, rx + rw / 2, ry + rh / 2, formatArea(wCm * dCm, units), '#1e293b');
      }
      ctx.restore();
    }

    // 11b. Wall chain live preview
    if (tool === 'wall' && cursorWorld) {
      const snapHit = findWallSnapTarget(cursorWorld, floor.walls, 14 / pxPerCm);
      const snapped = snapHit ? snapHit.point : snapWorld(cursorWorld, false);
      const target = wallChainStart ? applyOrthoSnap(wallChainStart, snapped, true) : snapped;
      const sp = worldToScreen(target.x, target.y);

      if (wallChainStart) {
        const aPx = worldToScreen(wallChainStart.x, wallChainStart.y);
        ctx.save();
        ctx.strokeStyle = '#2563eb';
        ctx.lineWidth = Math.max(4, 10 * pxPerCm);
        ctx.globalAlpha = 0.35;
        ctx.beginPath();
        ctx.moveTo(aPx.x, aPx.y);
        ctx.lineTo(sp.x, sp.y);
        ctx.stroke();
        ctx.globalAlpha = 1;
        ctx.lineWidth = 1.6;
        ctx.beginPath();
        ctx.moveTo(aPx.x, aPx.y);
        ctx.lineTo(sp.x, sp.y);
        ctx.stroke();

        const len = dist(wallChainStart, target);
        if (len > 5) {
          drawBadge(ctx, (aPx.x + sp.x) / 2, (aPx.y + sp.y) / 2 - 16, formatLength(len, units), '#2563eb');
        }
        ctx.restore();
      }

      // Color-coded snap indicator (blue endpoint, emerald midpoint, orange T-junction edge)
      ctx.save();
      const ringColor =
        snapHit?.kind === 'midpoint'
          ? '#10b981'
          : snapHit?.kind === 'edge'
          ? '#ea580c'
          : '#2563eb';
      if (snapHit) {
        ctx.strokeStyle = ringColor;
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.arc(sp.x, sp.y, 9, 0, Math.PI * 2);
        ctx.stroke();
      }
      ctx.fillStyle = ringColor;
      ctx.beginPath();
      ctx.arc(sp.x, sp.y, 4.5, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }

    // 11c. Door / Window hover snap ghost + live wall split distances!
    if ((tool === 'door' || tool === 'window' || tool === 'passthrough') && cursorWorld) {
      const hit = findHoveredWallForOpening(cursorWorld);
      if (hit) {
        const style = getActiveOpeningStyle();
        const wLen = wallLength(hit.wall);
        const clampedW = Math.min(style.widthCm, Math.max(40, wLen - 14));
        const clampedOff = Math.max(
          clampedW / 2 + 6,
          Math.min(wLen - clampedW / 2 - 6, hit.offsetCm)
        );
        const ghostOp: Opening = {
          id: 'ghost',
          kind: style.kind,
          styleId: style.id,
          wallId: hit.wall.id,
          offsetCm: clampedOff,
          widthCm: clampedW,
          heightCm: style.heightCm,
          sillHeightCm: style.sillHeightCm,
          hinge: 'left',
          swing: 'inward',
          openAngle: style.kind === 'door' ? 90 : 0,
        };
        ctx.save();
        ctx.globalAlpha = 0.85;
        drawOpeningOnCanvas(
          ctx,
          hit.wall,
          ghostOp,
          true,
          false,
          units,
          pxPerCm,
          worldToScreen
        );
        // Live split distances on left and right of hovered opening
        const u = wallUnit(hit.wall);
        const n = wallNormal(hit.wall);
        const leftCm = clampedOff - clampedW / 2;
        const rightCm = wLen - (clampedOff + clampedW / 2);
        const off = hit.wall.thicknessCm / 2 + 24 / pxPerCm;
        const lp = worldToScreen(
          hit.wall.a.x + u.x * (leftCm / 2) - n.x * off,
          hit.wall.a.y + u.y * (leftCm / 2) - n.y * off
        );
        const rp = worldToScreen(
          hit.wall.a.x + u.x * (wLen - rightCm / 2) - n.x * off,
          hit.wall.a.y + u.y * (wLen - rightCm / 2) - n.y * off
        );
        drawBadge(ctx, lp.x, lp.y, formatLength(leftCm, units), '#ea580c');
        drawBadge(ctx, rp.x, rp.y, formatLength(rightCm, units), '#ea580c');
        ctx.restore();
      }
    }

    // 11d. Furniture placement hover ghost
    if (tool === 'furniture' && activeCatalogId && cursorWorld) {
      const cat = FURNITURE_CATALOG.find((c) => c.id === activeCatalogId);
      if (cat) {
        const snapped = snapWorld(cursorWorld, false);
        const sp = worldToScreen(snapped.x, snapped.y);
        ctx.save();
        ctx.globalAlpha = 0.72;
        ctx.translate(sp.x, sp.y);
        ctx.scale(pxPerCm, pxPerCm);
        drawFurnitureSymbol(ctx, cat.id, cat.widthCm, cat.depthCm, cat.defaultFinish, {
          selected: true,
          lineWidth: 1.4 / pxPerCm,
        });
        ctx.restore();
      }
    }

    // 11e. Measure / Dimension drag preview
    if (drag?.kind === 'measure-draw') {
      drawMeasureOverlay(ctx, drag.start, drag.current, units, worldToScreen, '#2563eb', true);
    }

    ctx.restore(); // end workspace clip

    // 12. Top & Left Architectural Coordinate Rulers
    drawRulers(ctx, W, H, gridStepCm, units, worldToScreen, screenToWorld, cursorWorld);

    ctx.restore();
  }, [
    activeCatalogId,
    activeDoorStyleId,
    activeWindowStyleId,
    alignLines,
    cursorWorld,
    drag,
    findHoveredWallForOpening,
    floor,
    getActiveOpeningStyle,
    getRotationHandleScreen,
    hoveredDimWallId,
    layers,
    pan.x,
    pan.y,
    pxPerCm,
    screenToWorld,
    selection,
    size.height,
    size.width,
    snapWorld,
    tool,
    units,
    wallChainStart,
    worldToScreen,
  ]);

  const gridStepCm = getAdaptiveGridStepCm(units, pxPerCm);
  const scaleBarCm = isImperial(units) ? 152.4 : 200; // 5 ft or 2 m
  const scaleBarPx = Math.max(40, Math.min(140, scaleBarCm * pxPerCm));

  const cursorClass =
    drag?.kind === 'pan' || tool === 'pan' || spacePressed
      ? 'cursor-grab'
      : hoveredDimWallId
      ? 'cursor-pointer'
      : tool === 'wall' || tool === 'room' || tool === 'measure' || tool === 'dimension'
      ? 'cursor-crosshair'
      : 'cursor-default';

  const isEmptyFloor = floor.walls.length === 0 && floor.furniture.length === 0;

  return (
    <div ref={containerRef} className="canvas-stage">
      <canvas
        ref={canvasRef}
        className={`plan-canvas ${cursorClass}`}
        style={{ width: size.width, height: size.height }}
        onWheel={handleWheel}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerLeave={() => {
          setCursorWorld(null);
          setHoveredDimWallId(null);
        }}
        onDoubleClick={handleDoubleClick}
        onDragOver={(e) => {
          if (e.dataTransfer.types.includes('application/x-spaceplanner-catalog')) {
            e.preventDefault();
            e.dataTransfer.dropEffect = 'copy';
          }
        }}
        onDrop={handleCanvasDrop}
      />

      {/* Empty canvas onboarding prompt (exact match to 00:21 in video) */}
      {isEmptyFloor && !drag && (
        <div className="canvas-empty-hint" aria-hidden="true">
          <div className="canvas-empty-title">Empieza con una habitación</div>
          <div className="canvas-empty-sub">
            Pulsa <kbd>R</kbd> para un rectángulo o <kbd>W</kbd> para dibujar paredes
          </div>
        </div>
      )}

      {/* Bottom floating Exact Size Room Bar (exact match to 00:23 in video) */}
      {tool === 'room' && (
        <form className="exact-size-bar" onSubmit={handleAddExactRoom}>
          <span className="exact-size-label">Tamaño exacto:</span>
          <input
            type="text"
            className="exact-size-input"
            value={exactW}
            onChange={(e) => setExactW(e.target.value)}
            aria-label="Ancho de la habitación"
            placeholder={isImperial(units) ? `14' 0"` : '400 cm'}
          />
          <span className="exact-size-sep">×</span>
          <input
            type="text"
            className="exact-size-input"
            value={exactD}
            onChange={(e) => setExactD(e.target.value)}
            aria-label="Profundidad de la habitación"
            placeholder={isImperial(units) ? `12' 0"` : '300 cm'}
          />
          <button type="submit" className="btn-dark-sm">
            Añadir habitación
          </button>
        </form>
      )}

      {/* Wall chain tip pill */}
      {tool === 'wall' && (
        <div className="canvas-tool-tip">
          {wallChainStart
            ? 'Haz clic para continuar la pared · Doble clic o Esc para terminar'
            : 'Haz clic en el lienzo para iniciar una pared · Cierra un bucle para crear habitación'}
        </div>
      )}

      {/* Inline wall dimension editor when clicking any wall length */}
      {editingDim && (
        <form
          className="inline-dim-editor"
          style={{ left: editingDim.x, top: editingDim.y }}
          onSubmit={handleCommitDimEdit}
        >
          <input
            type="text"
            autoFocus
            value={editingDim.value}
            onChange={(e) => setEditingDim({ ...editingDim, value: e.target.value })}
            onBlur={() => setEditingDim(null)}
            aria-label="Editar longitud de pared"
          />
        </form>
      )}

      {/* Inline room rename editor on double-clicking a room */}
      {editingRoom && (
        <form
          className="inline-dim-editor"
          style={{ left: editingRoom.x, top: editingRoom.y }}
          onSubmit={(e) => {
            e.preventDefault();
            const clean = editingRoom.value.trim();
            if (clean) onRenameRoom(editingRoom.roomId, clean);
            setEditingRoom(null);
          }}
        >
          <input
            type="text"
            autoFocus
            value={editingRoom.value}
            onChange={(e) => setEditingRoom({ ...editingRoom, value: e.target.value })}
            onBlur={() => {
              const clean = editingRoom.value.trim();
              if (clean) onRenameRoom(editingRoom.roomId, clean);
              setEditingRoom(null);
            }}
            aria-label="Renombrar habitación"
          />
        </form>
      )}

      {/* Selected Room floating bar (matches video 00:34–00:38!) */}
      {floatingToolbarPos && 'room' in floatingToolbarPos && floatingToolbarPos.room && (
        <div
          className="floating-action-bar"
          style={{ left: floatingToolbarPos.x, top: floatingToolbarPos.y }}
        >
          <span className="fab-room-name">{floatingToolbarPos.room.name}</span>
          <span className="fab-divider" />
          <button
            type="button"
            title="Voltear horizontal"
            onClick={() => onFlipRoom(floatingToolbarPos.room!.id, 'h')}
          >
            <FlipHorizontal2 size={15} />
          </button>
          <button
            type="button"
            title="Voltear vertical"
            onClick={() => onFlipRoom(floatingToolbarPos.room!.id, 'v')}
          >
            <FlipVertical2 size={15} />
          </button>
          <span className="fab-divider" />
          <button
            type="button"
            className="fab-danger"
            title="Eliminar habitación"
            onClick={onDeleteSelection}
          >
            <Trash2 size={15} />
          </button>
        </div>
      )}

      {/* Floating on-canvas quick-action toolbar (exact match to video 00:46 & 01:19) */}
      {floatingToolbarPos && floatingToolbarPos.item && (
        <div
          className="floating-action-bar"
          style={{ left: floatingToolbarPos.x, top: floatingToolbarPos.y }}
        >
          <button
            type="button"
            title="Rotar 90°"
            onClick={() =>
              onUpdateFurniture(floatingToolbarPos.item!.id, {
                rotation: (floatingToolbarPos.item!.rotation + 90) % 360,
              })
            }
          >
            <RotateCw size={15} />
          </button>
          <button type="button" title="Duplicar" onClick={onDuplicateSelection}>
            <Copy size={15} />
          </button>
          <button
            type="button"
            title={floatingToolbarPos.item.locked ? 'Desbloquear' : 'Bloquear'}
            onClick={() =>
              onUpdateFurniture(floatingToolbarPos.item!.id, {
                locked: !floatingToolbarPos.item!.locked,
              })
            }
          >
            {floatingToolbarPos.item.locked ? <Lock size={15} /> : <Unlock size={15} />}
          </button>
          <span className="fab-divider" />
          <button
            type="button"
            className="fab-danger"
            title="Eliminar"
            onClick={onDeleteSelection}
          >
            <Trash2 size={15} />
          </button>
        </div>
      )}

      {floatingToolbarPos && floatingToolbarPos.opening && (
        <div
          className="floating-action-bar"
          style={{ left: floatingToolbarPos.x, top: floatingToolbarPos.y }}
        >
          {floatingToolbarPos.opening.kind === 'door' && (
            <>
              <button
                type="button"
                title="Cambiar bisagra (Izq / Der)"
                onClick={() =>
                  onUpdateOpening(floatingToolbarPos.opening!.id, {
                    hinge: floatingToolbarPos.opening!.hinge === 'left' ? 'right' : 'left',
                  })
                }
              >
                <FlipHorizontal2 size={15} />
              </button>
              <button
                type="button"
                title="Invertir apertura (Dentro / Fuera)"
                onClick={() =>
                  onUpdateOpening(floatingToolbarPos.opening!.id, {
                    swing:
                      floatingToolbarPos.opening!.swing === 'inward' ? 'outward' : 'inward',
                  })
                }
              >
                <FlipVertical2 size={15} />
              </button>
            </>
          )}
          <button type="button" title="Duplicar" onClick={onDuplicateSelection}>
            <Copy size={15} />
          </button>
          <span className="fab-divider" />
          <button
            type="button"
            className="fab-danger"
            title="Eliminar"
            onClick={onDeleteSelection}
          >
            <Trash2 size={15} />
          </button>
        </div>
      )}

      {/* Bottom-left coordinate, grid & graphic scale bar (exact match to video!) */}
      <div className="canvas-statusbar">
        <span className="status-coords">
          {cursorWorld
            ? `X ${formatLength(Math.abs(cursorWorld.x), units)} · Y ${formatLength(Math.abs(cursorWorld.y), units)}`
            : 'X — · Y —'}
        </span>
        <span className="status-sep">|</span>
        <span className="status-grid">cuadrícula {formatLength(gridStepCm, units)}</span>
        <div className="scale-bar-wrap" aria-hidden="true">
          <div className="scale-bar-line" style={{ width: `${scaleBarPx}px` }}>
            <span className="scale-seg dark" />
            <span className="scale-seg light" />
          </div>
          <div className="scale-bar-labels" style={{ width: `${scaleBarPx}px` }}>
            <span>0</span>
            <span>{formatLength(scaleBarCm, units)}</span>
          </div>
        </div>
      </div>
    </div>
  );
};

// --- Helper rendering routines ---

function applyOrthoSnap(start: Point, end: Point, enabled: boolean): Point {
  if (!enabled) return end;
  const dx = end.x - start.x;
  const dy = end.y - start.y;
  const len = Math.hypot(dx, dy);
  if (len < 1) return end;
  const ang = Math.atan2(dy, dx);
  const snapStep = Math.PI / 4; // 45° increments
  const nearest = Math.round(ang / snapStep) * snapStep;
  if (Math.abs(ang - nearest) < 0.14) {
    return {
      x: start.x + Math.cos(nearest) * len,
      y: start.y + Math.sin(nearest) * len,
    };
  }
  return end;
}

function drawBadge(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  text: string,
  bg: string
) {
  ctx.save();
  ctx.font = '600 11px "JetBrains Mono", monospace';
  const tw = ctx.measureText(text).width + 12;
  ctx.fillStyle = bg;
  ctx.beginPath();
  ctx.roundRect(x - tw / 2, y - 10, tw, 20, 5);
  ctx.fill();
  ctx.fillStyle = '#ffffff';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, x, y + 0.5);
  ctx.restore();
}

function drawMeasureOverlay(
  ctx: CanvasRenderingContext2D,
  a: Point,
  b: Point,
  units: UnitSystem,
  worldToScreen: (wx: number, wy: number) => Point,
  color: string,
  dashed: boolean
) {
  const p0 = worldToScreen(a.x, a.y);
  const p1 = worldToScreen(b.x, b.y);
  ctx.save();
  ctx.strokeStyle = color;
  ctx.lineWidth = 1.5;
  if (dashed) ctx.setLineDash([5, 4]);
  ctx.beginPath();
  ctx.moveTo(p0.x, p0.y);
  ctx.lineTo(p1.x, p1.y);
  ctx.stroke();
  ctx.setLineDash([]);

  for (const p of [p0, p1]) {
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.arc(p.x, p.y, 3.5, 0, Math.PI * 2);
    ctx.fill();
  }
  const dCm = dist(a, b);
  if (dCm > 2) {
    drawBadge(ctx, (p0.x + p1.x) / 2, (p0.y + p1.y) / 2 - 14, formatLength(dCm, units), color);
  }
  ctx.restore();
}

function drawOpeningOnCanvas(
  ctx: CanvasRenderingContext2D,
  wall: Wall,
  op: Opening,
  isSelected: boolean,
  showSillHeights: boolean,
  units: UnitSystem,
  pxPerCm: number,
  worldToScreen: (wx: number, wy: number) => Point
) {
  const u = wallUnit(wall);
  const n = wallNormal(wall);
  const ht = wall.thicknessCm / 2 + 1.2;
  const s0 = op.offsetCm - op.widthCm / 2;
  const s1 = op.offsetCm + op.widthCm / 2;
  const p0 = { x: wall.a.x + u.x * s0, y: wall.a.y + u.y * s0 };
  const p1 = { x: wall.a.x + u.x * s1, y: wall.a.y + u.y * s1 };

  // Clear wall gap cleanly
  const gap = [
    worldToScreen(p0.x + n.x * ht, p0.y + n.y * ht),
    worldToScreen(p1.x + n.x * ht, p1.y + n.y * ht),
    worldToScreen(p1.x - n.x * ht, p1.y - n.y * ht),
    worldToScreen(p0.x - n.x * ht, p0.y - n.y * ht),
  ];
  ctx.save();
  ctx.beginPath();
  ctx.moveTo(gap[0].x, gap[0].y);
  ctx.lineTo(gap[1].x, gap[1].y);
  ctx.lineTo(gap[2].x, gap[2].y);
  ctx.lineTo(gap[3].x, gap[3].y);
  ctx.closePath();
  ctx.fillStyle = isSelected ? 'rgba(251, 146, 60, 0.22)' : '#faf9f6';
  ctx.fill();

  const style = findOpeningStyle(op.styleId, op.kind);
  const accent = isSelected ? '#ea580c' : op.kind === 'window' ? '#3b73a5' : '#374151';

  // Jamb caps on both sides of opening
  ctx.strokeStyle = isSelected ? '#ea580c' : '#4b5563';
  ctx.lineWidth = 1.6;
  for (const pt of [p0, p1]) {
    const a = worldToScreen(pt.x + n.x * ht, pt.y + n.y * ht);
    const b = worldToScreen(pt.x - n.x * ht, pt.y - n.y * ht);
    ctx.beginPath();
    ctx.moveTo(a.x, a.y);
    ctx.lineTo(b.x, b.y);
    ctx.stroke();
  }

  if (op.kind === 'passthrough' || style.variant === 'arch') {
    const a = worldToScreen(p0.x, p0.y);
    const b = worldToScreen(p1.x, p1.y);
    ctx.strokeStyle = accent;
    ctx.lineWidth = 1.2;
    ctx.setLineDash([4, 4]);
    ctx.beginPath();
    ctx.moveTo(a.x, a.y);
    ctx.lineTo(b.x, b.y);
    ctx.stroke();
    ctx.setLineDash([]);
  } else if (op.kind === 'window') {
    ctx.strokeStyle = accent;
    ctx.lineWidth = isSelected ? 2 : 1.4;
    // Outer frame + glazing panes
    for (const f of [-0.72, 0, 0.72]) {
      const a = worldToScreen(p0.x + n.x * ht * f, p0.y + n.y * ht * f);
      const b = worldToScreen(p1.x + n.x * ht * f, p1.y + n.y * ht * f);
      ctx.beginPath();
      ctx.moveTo(a.x, a.y);
      ctx.lineTo(b.x, b.y);
      ctx.stroke();
    }
    // Mullion dividers based on leaf count
    const leaves =
      style.variant === 'win-4'
        ? 4
        : style.variant === 'win-3'
        ? 3
        : style.variant === 'win-2'
        ? 2
        : 1;
    for (let i = 1; i < leaves; i++) {
      const t = i / leaves;
      const mx = p0.x + (p1.x - p0.x) * t;
      const my = p0.y + (p1.y - p0.y) * t;
      const a = worldToScreen(mx + n.x * ht * 0.72, my + n.y * ht * 0.72);
      const b = worldToScreen(mx - n.x * ht * 0.72, my - n.y * ht * 0.72);
      ctx.beginPath();
      ctx.moveTo(a.x, a.y);
      ctx.lineTo(b.x, b.y);
      ctx.stroke();
    }
    if (showSillHeights) {
      const mid = worldToScreen((p0.x + p1.x) / 2, (p0.y + p1.y) / 2);
      drawBadge(ctx, mid.x, mid.y - 14, `A:${formatLength(op.sillHeightCm, units)}`, '#3b73a5');
    }
  } else if (op.kind === 'door') {
    const swingDir = op.swing === 'inward' ? 1 : -1;
    ctx.strokeStyle = accent;

    if (style.variant === 'sliding' || style.variant === 'sliding-double') {
      const mid = { x: (p0.x + p1.x) / 2, y: (p0.y + p1.y) / 2 };
      const a1 = worldToScreen(p0.x + n.x * 2.5, p0.y + n.y * 2.5);
      const b1 = worldToScreen(mid.x + u.x * 8 + n.x * 2.5, mid.y + u.y * 8 + n.y * 2.5);
      const a2 = worldToScreen(mid.x - u.x * 8 - n.x * 2.5, mid.y - u.y * 8 - n.y * 2.5);
      const b2 = worldToScreen(p1.x - n.x * 2.5, p1.y - n.y * 2.5);
      ctx.lineWidth = 2.6;
      ctx.beginPath();
      ctx.moveTo(a1.x, a1.y);
      ctx.lineTo(b1.x, b1.y);
      ctx.moveTo(a2.x, a2.y);
      ctx.lineTo(b2.x, b2.y);
      ctx.stroke();
    } else if (style.variant === 'double') {
      const mid = { x: (p0.x + p1.x) / 2, y: (p0.y + p1.y) / 2 };
      const halfW = op.widthCm / 2;
      for (const [hPt, lPt] of [
        [p0, mid],
        [p1, mid],
      ]) {
        const leafEnd = {
          x: hPt.x + n.x * halfW * swingDir,
          y: hPt.y + n.y * halfW * swingDir,
        };
        const hp = worldToScreen(hPt.x, hPt.y);
        const lp = worldToScreen(leafEnd.x, leafEnd.y);
        ctx.lineWidth = 2.4;
        ctx.beginPath();
        ctx.moveTo(hp.x, hp.y);
        ctx.lineTo(lp.x, lp.y);
        ctx.stroke();

        const a0 = Math.atan2(lPt.y - hPt.y, lPt.x - hPt.x);
        const a1 = Math.atan2(leafEnd.y - hPt.y, leafEnd.x - hPt.x);
        const diff = ((a1 - a0 + Math.PI * 3) % (Math.PI * 2)) - Math.PI;
        ctx.lineWidth = 1;
        ctx.strokeStyle = isSelected ? '#ea580c' : 'rgba(107, 114, 128, 0.72)';
        ctx.beginPath();
        ctx.arc(hp.x, hp.y, halfW * pxPerCm, a0, a0 + diff, diff < 0);
        ctx.stroke();
        ctx.strokeStyle = accent;
      }
    } else {
      const hingePt = op.hinge === 'left' ? p0 : p1;
      const latchPt = op.hinge === 'left' ? p1 : p0;
      const openRad = ((op.openAngle ?? 90) * Math.PI) / 180;
      const baseAng = Math.atan2(latchPt.y - hingePt.y, latchPt.x - hingePt.x);
      const targetAng = Math.atan2(n.y * swingDir, n.x * swingDir);
      const fullDiff = ((targetAng - baseAng + Math.PI * 3) % (Math.PI * 2)) - Math.PI;
      const leafAng = baseAng + (fullDiff >= 0 ? openRad : -openRad);

      const leafEnd = {
        x: hingePt.x + Math.cos(leafAng) * op.widthCm,
        y: hingePt.y + Math.sin(leafAng) * op.widthCm,
      };
      const hp = worldToScreen(hingePt.x, hingePt.y);
      const lp = worldToScreen(leafEnd.x, leafEnd.y);

      ctx.lineWidth = 2.5;
      ctx.beginPath();
      ctx.moveTo(hp.x, hp.y);
      ctx.lineTo(lp.x, lp.y);
      ctx.stroke();

      if (openRad > 0.05) {
        ctx.lineWidth = 1;
        ctx.strokeStyle = isSelected ? '#ea580c' : 'rgba(107, 114, 128, 0.72)';
        ctx.beginPath();
        ctx.arc(hp.x, hp.y, op.widthCm * pxPerCm, baseAng, leafAng, fullDiff < 0);
        ctx.stroke();
      }
    }
  }
  ctx.restore();
}

function drawRulers(
  ctx: CanvasRenderingContext2D,
  W: number,
  H: number,
  gridStepCm: number,
  units: UnitSystem,
  worldToScreen: (wx: number, wy: number) => Point,
  screenToWorld: (sx: number, sy: number) => Point,
  cursorWorld: Point | null
) {
  ctx.save();
  // Ruler strips background
  ctx.fillStyle = '#faf9f6';
  ctx.fillRect(0, 0, W, RULER_TOP);
  ctx.fillRect(0, 0, RULER_LEFT, H);

  ctx.strokeStyle = '#e5e3dc';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(RULER_LEFT, RULER_TOP + 0.5);
  ctx.lineTo(W, RULER_TOP + 0.5);
  ctx.moveTo(RULER_LEFT + 0.5, RULER_TOP);
  ctx.lineTo(RULER_LEFT + 0.5, H);
  ctx.stroke();

  const topLeft = screenToWorld(RULER_LEFT, RULER_TOP);
  const botRight = screenToWorld(W, H);
  const major = gridStepCm * 2;

  ctx.font = '500 9.5px "JetBrains Mono", monospace';
  ctx.fillStyle = '#8b8d94';
  ctx.strokeStyle = '#d1cfc8';

  // Top ruler ticks
  const startX = Math.floor(topLeft.x / major) * major;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'top';
  for (let x = startX; x <= botRight.x; x += major) {
    const sx = Math.round(worldToScreen(x, 0).x) + 0.5;
    if (sx < RULER_LEFT + 12) continue;
    ctx.beginPath();
    ctx.moveTo(sx, RULER_TOP - 6);
    ctx.lineTo(sx, RULER_TOP);
    ctx.stroke();
    ctx.fillText(formatRulerTick(x, units), sx, 4);
  }

  // Left ruler ticks
  const startY = Math.floor(topLeft.y / major) * major;
  for (let y = startY; y <= botRight.y; y += major) {
    const sy = Math.round(worldToScreen(0, y).y) + 0.5;
    if (sy < RULER_TOP + 12) continue;
    ctx.beginPath();
    ctx.moveTo(RULER_LEFT - 6, sy);
    ctx.lineTo(RULER_LEFT, sy);
    ctx.stroke();
    ctx.save();
    ctx.translate(10, sy);
    ctx.rotate(-Math.PI / 2);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(formatRulerTick(y, units), 0, 0);
    ctx.restore();
  }

  // Live cursor indicator ticks on rulers
  if (cursorWorld) {
    const cp = worldToScreen(cursorWorld.x, cursorWorld.y);
    ctx.strokeStyle = '#3b82f6';
    ctx.lineWidth = 1.5;
    if (cp.x > RULER_LEFT) {
      ctx.beginPath();
      ctx.moveTo(cp.x, 0);
      ctx.lineTo(cp.x, RULER_TOP);
      ctx.stroke();
    }
    if (cp.y > RULER_TOP) {
      ctx.beginPath();
      ctx.moveTo(0, cp.y);
      ctx.lineTo(RULER_LEFT, cp.y);
      ctx.stroke();
    }
  }

  // Top-left corner cap
  ctx.fillStyle = '#faf9f6';
  ctx.fillRect(0, 0, RULER_LEFT, RULER_TOP);
  ctx.restore();
}
