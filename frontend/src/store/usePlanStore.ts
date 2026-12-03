import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { savePlan } from '../api/client';
import type {
  CustomDimension,
  Floor,
  FurnitureItem,
  LayerVisibility,
  Opening,
  Plan,
  Point,
  Selection,
  ToolType,
  UnitSystem,
  Wall,
  WallDefaults,
} from '../types/plan';
import { DOOR_STYLES, FURNITURE_CATALOG, WINDOW_STYLES } from '../utils/catalog';
import {
  clampOpeningsToWalls,
  createRectangleRoomWalls,
  detectClosedRooms,
  resizeWallKeepClosed,
  splitWallsAtPoint,
  uid,
} from '../utils/geometry';

export type SaveStatus = 'saved' | 'saving' | 'dirty';

const MAX_HISTORY = 60;

export function usePlanStore(initialPlan: Plan) {
  const [plan, setPlan] = useState<Plan>(initialPlan);
  const [past, setPast] = useState<Plan[]>([]);
  const [future, setFuture] = useState<Plan[]>([]);
  const [tool, setTool] = useState<ToolType>('select');
  const [selection, setSelection] = useState<Selection>(null);
  const [saveStatus, setSaveStatus] = useState<SaveStatus>('saved');

  // Active style/catalog selections for slide-out galleries
  const [activeDoorStyleId, setActiveDoorStyleId] = useState<string>(DOOR_STYLES[0].id);
  const [activeWindowStyleId, setActiveWindowStyleId] = useState<string>(WINDOW_STYLES[2].id);
  const [activeCatalogId, setActiveCatalogId] = useState<string | null>(null);
  const [furnitureCategoryFilter, setFurnitureCategoryFilter] = useState<string>('Todos');

  const [wallDefaults, setWallDefaults] = useState<WallDefaults>({
    thicknessCm: 10,
    heightCm: 270,
    wallType: 'drywall',
  });

  // Sync if a different plan is opened
  useEffect(() => {
    setPlan(initialPlan);
    setPast([]);
    setFuture([]);
    setSelection(null);
    setTool('select');
    setSaveStatus('saved');
  }, [initialPlan.id]);

  // Debounced autosave to SQLite + localStorage
  const saveTimerRef = useRef<number | null>(null);
  const scheduleSave = useCallback((nextPlan: Plan) => {
    setSaveStatus('saving');
    if (saveTimerRef.current !== null) {
      window.clearTimeout(saveTimerRef.current);
    }
    saveTimerRef.current = window.setTimeout(async () => {
      await savePlan(nextPlan);
      setSaveStatus('saved');
    }, 450);
  }, []);

  useEffect(() => {
    return () => {
      if (saveTimerRef.current !== null) window.clearTimeout(saveTimerRef.current);
    };
  }, []);

  const commitChange = useCallback(
    (updater: (prev: Plan) => Plan, recordHistory = true) => {
      setPlan((prev) => {
        const next = updater(prev);
        if (next === prev) return prev;
        if (recordHistory) {
          setPast((h) => [...h.slice(-(MAX_HISTORY - 1)), prev]);
          setFuture([]);
        }
        scheduleSave(next);
        return next;
      });
    },
    [scheduleSave]
  );

  /** Update plan live during drag without flooding history; call pushHistorySnapshot on drag start */
  const pushHistorySnapshot = useCallback(() => {
    setPlan((curr) => {
      setPast((h) => [...h.slice(-(MAX_HISTORY - 1)), JSON.parse(JSON.stringify(curr))]);
      setFuture([]);
      return curr;
    });
  }, []);

  const mutateActiveFloor = useCallback(
    (fn: (floor: Floor) => Floor, recordHistory = true) => {
      commitChange((prev) => {
        const floors = prev.floors.map((f) => (f.id === prev.activeFloorId ? fn(f) : f));
        return { ...prev, floors };
      }, recordHistory);
    },
    [commitChange]
  );

  const activeFloor: Floor = useMemo(() => {
    return plan.floors.find((f) => f.id === plan.activeFloorId) || plan.floors[0];
  }, [plan]);

  const undo = useCallback(() => {
    setPast((prevPast) => {
      if (prevPast.length === 0) return prevPast;
      const previous = prevPast[prevPast.length - 1];
      setPlan((curr) => {
        setFuture((f) => [curr, ...f]);
        scheduleSave(previous);
        return previous;
      });
      setSelection(null);
      return prevPast.slice(0, -1);
    });
  }, [scheduleSave]);

  const redo = useCallback(() => {
    setFuture((prevFuture) => {
      if (prevFuture.length === 0) return prevFuture;
      const next = prevFuture[0];
      setPlan((curr) => {
        setPast((p) => [...p, curr]);
        scheduleSave(next);
        return next;
      });
      setSelection(null);
      return prevFuture.slice(1);
    });
  }, [scheduleSave]);

  // --- High-level plan operations ---
  const renamePlan = useCallback(
    (name: string) => {
      commitChange((p) => ({ ...p, name: name.trim() || 'Sin título' }));
    },
    [commitChange]
  );

  const setUnits = useCallback(
    (units: UnitSystem) => {
      commitChange((p) => ({ ...p, units }));
    },
    [commitChange]
  );

  const toggleLayer = useCallback(
    (key: keyof LayerVisibility) => {
      if (key === 'walls') return; // Walls are BASE and always visible
      commitChange(
        (p) => ({
          ...p,
          layers: { ...p.layers, [key]: !p.layers[key] },
        }),
        false
      );
    },
    [commitChange]
  );

  const addFloor = useCallback(() => {
    commitChange((p) => {
      const idx = p.floors.length + 1;
      const newFloor: Floor = {
        id: uid(),
        name: `Planta ${idx}`,
        elevationCm: (idx - 1) * 280,
        walls: [],
        rooms: [],
        openings: [],
        furniture: [],
        dimensions: [],
      };
      return {
        ...p,
        planType: 'project',
        activeFloorId: newFloor.id,
        floors: [...p.floors, newFloor],
      };
    });
    setSelection(null);
  }, [commitChange]);

  const selectFloor = useCallback(
    (floorId: string) => {
      commitChange((p) => ({ ...p, activeFloorId: floorId }), false);
      setSelection(null);
    },
    [commitChange]
  );

  // --- Room & Wall operations ---
  const addRectangleRoom = useCallback(
    (widthCm: number, depthCm: number, center: Point = { x: 0, y: 0 }) => {
      const newWalls = createRectangleRoomWalls(
        widthCm,
        depthCm,
        center.x,
        center.y,
        wallDefaults.thicknessCm,
        wallDefaults.heightCm,
        wallDefaults.wallType
      );
      let createdRoomId: string | null = null;
      mutateActiveFloor((floor) => {
        const walls = [...floor.walls, ...newWalls];
        const rooms = detectClosedRooms(walls, floor.rooms);
        const added = rooms.find((r) => !floor.rooms.some((er) => er.id === r.id));
        if (added) createdRoomId = added.id;
        return { ...floor, walls, rooms };
      });
      setTool('select');
      if (createdRoomId) {
        setSelection({ type: 'room', id: createdRoomId });
      }
    },
    [mutateActiveFloor, wallDefaults]
  );

  const addWallSegment = useCallback(
    (a: Point, b: Point) => {
      const newWall: Wall = {
        id: uid(),
        a,
        b,
        thicknessCm: wallDefaults.thicknessCm,
        heightCm: wallDefaults.heightCm,
        wallType: wallDefaults.wallType,
      };
      mutateActiveFloor((floor) => {
        // Split any existing wall intersected at T-junction endpoints a or b
        const s1 = splitWallsAtPoint(floor.walls, floor.openings, a);
        const s2 = splitWallsAtPoint(s1.walls, s1.openings, b);
        const walls = [...s2.walls, newWall];
        const rooms = detectClosedRooms(walls, floor.rooms);
        return { ...floor, walls, openings: s2.openings, rooms };
      });
    },
    [mutateActiveFloor, wallDefaults]
  );

  const resizeWall = useCallback(
    (wallId: string, newLengthCm: number) => {
      mutateActiveFloor((floor) => {
        const walls = resizeWallKeepClosed(floor.walls, wallId, newLengthCm);
        const openings = clampOpeningsToWalls(floor.openings, walls);
        const rooms = detectClosedRooms(walls, floor.rooms);
        return { ...floor, walls, openings, rooms };
      });
    },
    [mutateActiveFloor]
  );

  const updateWallProps = useCallback(
    (wallId: string, patch: Partial<Pick<Wall, 'thicknessCm' | 'heightCm' | 'wallType'>>) => {
      mutateActiveFloor((floor) => ({
        ...floor,
        walls: floor.walls.map((w) => (w.id === wallId ? { ...w, ...patch } : w)),
      }));
    },
    [mutateActiveFloor]
  );

  const moveWallEndpoints = useCallback(
    (wallsUpdater: (walls: Wall[]) => Wall[], recordHistory = false) => {
      mutateActiveFloor((floor) => {
        const walls = wallsUpdater(floor.walls);
        const openings = clampOpeningsToWalls(floor.openings, walls);
        const rooms = detectClosedRooms(walls, floor.rooms);
        return { ...floor, walls, openings, rooms };
      }, recordHistory);
    },
    [mutateActiveFloor]
  );

  const renameRoom = useCallback(
    (roomId: string, name: string) => {
      mutateActiveFloor((floor) => ({
        ...floor,
        rooms: floor.rooms.map((r) => (r.id === roomId ? { ...r, name } : r)),
      }));
    },
    [mutateActiveFloor]
  );

  const setRoomFinish = useCallback(
    (roomId: string, floorFinish: string) => {
      mutateActiveFloor((floor) => ({
        ...floor,
        rooms: floor.rooms.map((r) => (r.id === roomId ? { ...r, floorFinish } : r)),
      }));
    },
    [mutateActiveFloor]
  );

  const flipRoom = useCallback(
    (roomId: string, axis: 'h' | 'v') => {
      mutateActiveFloor((floor) => {
        const room = floor.rooms.find((r) => r.id === roomId);
        if (!room || room.polygon.length === 0) return floor;
        const cx = room.polygon.reduce((s, p) => s + p.x, 0) / room.polygon.length;
        const cy = room.polygon.reduce((s, p) => s + p.y, 0) / room.polygon.length;
        const wallSet = new Set(room.wallIds);
        const flipPt = (p: Point): Point => ({
          x: axis === 'h' ? 2 * cx - p.x : p.x,
          y: axis === 'v' ? 2 * cy - p.y : p.y,
        });
        const walls = floor.walls.map((w) =>
          wallSet.has(w.id) ? { ...w, a: flipPt(w.b), b: flipPt(w.a) } : w
        );
        const rooms = detectClosedRooms(walls, floor.rooms);
        return { ...floor, walls, rooms };
      });
    },
    [mutateActiveFloor]
  );

  // --- Opening operations ---
  const addOpening = useCallback(
    (opening: Omit<Opening, 'id'>) => {
      const id = uid();
      mutateActiveFloor((floor) => ({
        ...floor,
        openings: [...floor.openings, { ...opening, id }],
      }));
      setSelection({ type: 'opening', id });
      return id;
    },
    [mutateActiveFloor]
  );

  const updateOpening = useCallback(
    (openingId: string, patch: Partial<Opening>, recordHistory = true) => {
      mutateActiveFloor(
        (floor) => ({
          ...floor,
          openings: clampOpeningsToWalls(
            floor.openings.map((o) => (o.id === openingId ? { ...o, ...patch } : o)),
            floor.walls
          ),
        }),
        recordHistory
      );
    },
    [mutateActiveFloor]
  );

  // --- Furniture operations ---
  const addFurniture = useCallback(
    (catalogId: string, pos: Point) => {
      const cat = FURNITURE_CATALOG.find((c) => c.id === catalogId);
      if (!cat) return null;
      const item: FurnitureItem = {
        id: uid(),
        catalogId: cat.id,
        name: cat.name,
        category: cat.category,
        x: pos.x,
        y: pos.y,
        rotation: 0,
        widthCm: cat.widthCm,
        depthCm: cat.depthCm,
        heightCm: cat.heightCm,
        elevationCm: 0,
        finish: cat.defaultFinish,
        locked: false,
      };
      mutateActiveFloor((floor) => ({
        ...floor,
        furniture: [...floor.furniture, item],
      }));
      setSelection({ type: 'furniture', id: item.id });
      return item.id;
    },
    [mutateActiveFloor]
  );

  const updateFurniture = useCallback(
    (itemId: string, patch: Partial<FurnitureItem>, recordHistory = true) => {
      mutateActiveFloor(
        (floor) => ({
          ...floor,
          furniture: floor.furniture.map((f) => (f.id === itemId ? { ...f, ...patch } : f)),
        }),
        recordHistory
      );
    },
    [mutateActiveFloor]
  );

  const duplicateSelection = useCallback(() => {
    if (!selection) return;
    if (selection.type === 'furniture') {
      const src = activeFloor.furniture.find((f) => f.id === selection.id);
      if (!src) return;
      const copy: FurnitureItem = {
        ...src,
        id: uid(),
        x: src.x + 30,
        y: src.y + 30,
        locked: false,
      };
      mutateActiveFloor((floor) => ({ ...floor, furniture: [...floor.furniture, copy] }));
      setSelection({ type: 'furniture', id: copy.id });
    } else if (selection.type === 'opening') {
      const src = activeFloor.openings.find((o) => o.id === selection.id);
      if (!src) return;
      const copy: Opening = { ...src, id: uid(), offsetCm: src.offsetCm + src.widthCm + 25 };
      mutateActiveFloor((floor) => ({
        ...floor,
        openings: clampOpeningsToWalls([...floor.openings, copy], floor.walls),
      }));
      setSelection({ type: 'opening', id: copy.id });
    }
  }, [activeFloor, mutateActiveFloor, selection]);

  const addCustomDimension = useCallback(
    (a: Point, b: Point) => {
      const dim: CustomDimension = { id: uid(), a, b, offsetCm: 18 };
      mutateActiveFloor((floor) => ({
        ...floor,
        dimensions: [...(floor.dimensions || []), dim],
      }));
      setSelection({ type: 'dimension', id: dim.id });
    },
    [mutateActiveFloor]
  );

  const deleteSelection = useCallback(() => {
    if (!selection) return;
    const sel = selection;
    mutateActiveFloor((floor) => {
      if (sel.type === 'furniture') {
        return { ...floor, furniture: floor.furniture.filter((f) => f.id !== sel.id) };
      }
      if (sel.type === 'opening') {
        return { ...floor, openings: floor.openings.filter((o) => o.id !== sel.id) };
      }
      if (sel.type === 'dimension') {
        return {
          ...floor,
          dimensions: (floor.dimensions || []).filter((d) => d.id !== sel.id),
        };
      }
      if (sel.type === 'wall') {
        const walls = floor.walls.filter((w) => w.id !== sel.id);
        const openings = floor.openings.filter((o) => o.wallId !== sel.id);
        const rooms = detectClosedRooms(walls, floor.rooms);
        return { ...floor, walls, openings, rooms };
      }
      if (sel.type === 'room') {
        const room = floor.rooms.find((r) => r.id === sel.id);
        if (!room) return floor;
        const removeSet = new Set(room.wallIds);
        const walls = floor.walls.filter((w) => !removeSet.has(w.id));
        const openings = floor.openings.filter((o) => !removeSet.has(o.wallId));
        const rooms = detectClosedRooms(walls, floor.rooms.filter((r) => r.id !== sel.id));
        return { ...floor, walls, openings, rooms };
      }
      return floor;
    });
    setSelection(null);
  }, [mutateActiveFloor, selection]);

  return {
    plan,
    activeFloor,
    tool,
    setTool,
    selection,
    setSelection,
    saveStatus,
    canUndo: past.length > 0,
    canRedo: future.length > 0,
    undo,
    redo,
    pushHistorySnapshot,
    activeDoorStyleId,
    setActiveDoorStyleId,
    activeWindowStyleId,
    setActiveWindowStyleId,
    activeCatalogId,
    setActiveCatalogId,
    furnitureCategoryFilter,
    setFurnitureCategoryFilter,
    wallDefaults,
    setWallDefaults,
    renamePlan,
    setUnits,
    toggleLayer,
    addFloor,
    selectFloor,
    addRectangleRoom,
    addWallSegment,
    resizeWall,
    updateWallProps,
    moveWallEndpoints,
    renameRoom,
    setRoomFinish,
    flipRoom,
    addOpening,
    updateOpening,
    addFurniture,
    updateFurniture,
    duplicateSelection,
    addCustomDimension,
    deleteSelection,
  };
}
