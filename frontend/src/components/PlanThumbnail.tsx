import { useEffect, useRef } from 'react';
import type { Floor, Plan, Point } from '../types/plan';

const WIDTH = 320;
const HEIGHT = 180;
const MARGIN = 24;

interface Bounds {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}

function boundsForFloor(floor: Floor | undefined): Bounds {
  const points: Point[] = [];
  for (const wall of floor?.walls ?? []) {
    points.push(wall.a, wall.b);
  }
  for (const room of floor?.rooms ?? []) {
    points.push(...room.polygon);
  }
  for (const furniture of floor?.furniture ?? []) {
    points.push(
      { x: furniture.x - furniture.widthCm / 2, y: furniture.y - furniture.depthCm / 2 },
      { x: furniture.x + furniture.widthCm / 2, y: furniture.y + furniture.depthCm / 2 },
    );
  }

  if (points.length === 0) {
    return { minX: 0, minY: 0, maxX: 400, maxY: 260 };
  }
  return {
    minX: Math.min(...points.map((point) => point.x)),
    minY: Math.min(...points.map((point) => point.y)),
    maxX: Math.max(...points.map((point) => point.x)),
    maxY: Math.max(...points.map((point) => point.y)),
  };
}

function traceRoom(ctx: CanvasRenderingContext2D, polygon: readonly Point[], toCanvas: (point: Point) => Point) {
  if (polygon.length < 3) return;
  ctx.beginPath();
  polygon.forEach((point, index) => {
    const mapped = toCanvas(point);
    if (index === 0) ctx.moveTo(mapped.x, mapped.y);
    else ctx.lineTo(mapped.x, mapped.y);
  });
  ctx.closePath();
}

export default function PlanThumbnail({ plan }: { plan: Plan }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext('2d');
    if (!canvas || !ctx) return;

    const floor = plan.floors.find((item) => item.id === plan.activeFloorId) ?? plan.floors[0];
    const bounds = boundsForFloor(floor);
    const spanX = Math.max(1, bounds.maxX - bounds.minX);
    const spanY = Math.max(1, bounds.maxY - bounds.minY);
    const scale = Math.min((WIDTH - MARGIN * 2) / spanX, (HEIGHT - MARGIN * 2) / spanY);
    const offsetX = (WIDTH - spanX * scale) / 2;
    const offsetY = (HEIGHT - spanY * scale) / 2;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);

    canvas.width = WIDTH * dpr;
    canvas.height = HEIGHT * dpr;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.fillStyle = '#f5f7f2';
    ctx.fillRect(0, 0, WIDTH, HEIGHT);
    ctx.strokeStyle = '#e6e9e1';
    ctx.lineWidth = 1;
    for (let x = 16; x < WIDTH; x += 16) {
      ctx.beginPath();
      ctx.moveTo(x + 0.5, 0);
      ctx.lineTo(x + 0.5, HEIGHT);
      ctx.stroke();
    }
    for (let y = 16; y < HEIGHT; y += 16) {
      ctx.beginPath();
      ctx.moveTo(0, y + 0.5);
      ctx.lineTo(WIDTH, y + 0.5);
      ctx.stroke();
    }

    const toCanvas = (point: Point): Point => ({
      x: offsetX + (point.x - bounds.minX) * scale,
      y: offsetY + (point.y - bounds.minY) * scale,
    });

    if (!floor) {
      ctx.strokeStyle = '#aeb6aa';
      ctx.lineWidth = 2;
      ctx.strokeRect(WIDTH / 2 - 25, HEIGHT / 2 - 27, 50, 54);
      ctx.beginPath();
      ctx.moveTo(WIDTH / 2 - 12, HEIGHT / 2 - 6);
      ctx.lineTo(WIDTH / 2 + 12, HEIGHT / 2 - 6);
      ctx.moveTo(WIDTH / 2 - 12, HEIGHT / 2 + 5);
      ctx.lineTo(WIDTH / 2 + 7, HEIGHT / 2 + 5);
      ctx.stroke();
      return;
    }

    for (const room of floor.rooms) {
      traceRoom(ctx, room.polygon, toCanvas);
      if (room.polygon.length < 3) continue;
      ctx.fillStyle = '#ffffff';
      ctx.fill();
      ctx.strokeStyle = '#d5dcd2';
      ctx.lineWidth = 0.8;
      ctx.stroke();
    }

    for (const wall of floor.walls) {
      const start = toCanvas(wall.a);
      const end = toCanvas(wall.b);
      ctx.beginPath();
      ctx.moveTo(start.x, start.y);
      ctx.lineTo(end.x, end.y);
      ctx.lineCap = 'square';
      ctx.strokeStyle = '#3f4b40';
      ctx.lineWidth = Math.max(1.2, Math.min(5, wall.thicknessCm * scale));
      ctx.stroke();
    }

    for (const opening of floor.openings) {
      const wall = floor.walls.find((item) => item.id === opening.wallId);
      if (!wall) continue;
      const wallLength = Math.hypot(wall.b.x - wall.a.x, wall.b.y - wall.a.y);
      if (wallLength <= 0) continue;
      const center = opening.offsetCm / wallLength;
      const halfWidth = opening.widthCm / (2 * wallLength);
      const before = toCanvas({
        x: wall.a.x + (wall.b.x - wall.a.x) * Math.max(0, center - halfWidth),
        y: wall.a.y + (wall.b.y - wall.a.y) * Math.max(0, center - halfWidth),
      });
      const after = toCanvas({
        x: wall.a.x + (wall.b.x - wall.a.x) * Math.min(1, center + halfWidth),
        y: wall.a.y + (wall.b.y - wall.a.y) * Math.min(1, center + halfWidth),
      });
      ctx.beginPath();
      ctx.moveTo(before.x, before.y);
      ctx.lineTo(after.x, after.y);
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = Math.max(2.2, wall.thicknessCm * scale + 1);
      ctx.stroke();
    }

    for (const furniture of floor.furniture) {
      const center = toCanvas({ x: furniture.x, y: furniture.y });
      ctx.save();
      ctx.translate(center.x, center.y);
      ctx.rotate((furniture.rotation * Math.PI) / 180);
      ctx.fillStyle = '#e4d9bf';
      ctx.strokeStyle = '#7b6c51';
      ctx.lineWidth = 0.8;
      ctx.fillRect(-furniture.widthCm * scale / 2, -furniture.depthCm * scale / 2,
        furniture.widthCm * scale, furniture.depthCm * scale);
      ctx.strokeRect(-furniture.widthCm * scale / 2, -furniture.depthCm * scale / 2,
        furniture.widthCm * scale, furniture.depthCm * scale);
      ctx.restore();
    }
  }, [plan]);

  return (
    <canvas
      ref={canvasRef}
      className="plan-thumbnail-canvas"
      role="img"
      aria-label={`Miniatura del plano ${plan.name}`}
      width={WIDTH}
      height={HEIGHT}
    />
  );
}
