/**
 * Architectural 2D top-down CAD symbol vector renderer.
 * Draws crisp furniture, door, and window symbols in local cm coordinates centered at (0, 0),
 * with -Y as the "back" edge and +Y as the "front" facing direction.
 */

function roundRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
) {
  const rad = Math.min(r, Math.abs(w) / 2, Math.abs(h) / 2);
  ctx.beginPath();
  ctx.moveTo(x + rad, y);
  ctx.arcTo(x + w, y, x + w, y + h, rad);
  ctx.arcTo(x + w, y + h, x, y + h, rad);
  ctx.arcTo(x, y + h, x, y, rad);
  ctx.arcTo(x, y, x + w, y, rad);
  ctx.closePath();
}

export function drawFurnitureSymbol(
  ctx: CanvasRenderingContext2D,
  catalogId: string,
  w: number,
  d: number,
  finish: string,
  opts: { selected?: boolean; strokeColor?: string; bw?: boolean; lineWidth?: number } = {}
) {
  const hw = w / 2;
  const hd = d / 2;
  const fill = opts.bw ? '#fafafa' : finish || '#ece8e1';
  const stroke = opts.selected
    ? '#2563eb'
    : opts.strokeColor || (opts.bw ? '#222222' : '#4a4e54');
  const detailStroke = opts.selected
    ? 'rgba(37, 99, 235, 0.72)'
    : opts.bw
    ? '#555555'
    : 'rgba(74, 78, 84, 0.55)';
  const lw = opts.lineWidth ?? 1.4;

  ctx.save();
  ctx.fillStyle = fill;
  ctx.strokeStyle = stroke;
  ctx.lineWidth = lw;
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';

  switch (catalogId) {
    case 'sofa-3':
    case 'sofa-2': {
      const seats = catalogId === 'sofa-3' ? 3 : 2;
      const armW = Math.min(w * 0.11, 20);
      const backD = Math.min(d * 0.24, 22);
      // Base body
      roundRect(ctx, -hw, -hd, w, d, 5);
      ctx.fill();
      ctx.stroke();
      // Backrest
      ctx.strokeStyle = detailStroke;
      roundRect(ctx, -hw + armW * 0.4, -hd + 2, w - armW * 0.8, backD, 3);
      ctx.stroke();
      // Left & right arms
      roundRect(ctx, -hw + 2, -hd + 2, armW, d - 4, 3);
      ctx.stroke();
      roundRect(ctx, hw - armW - 2, -hd + 2, armW, d - 4, 3);
      ctx.stroke();
      // Seat cushions
      const innerW = w - armW * 2 - 4;
      const seatW = innerW / seats;
      for (let i = 0; i < seats; i++) {
        roundRect(
          ctx,
          -hw + armW + 2 + i * seatW + 1.5,
          -hd + backD + 3,
          seatW - 3,
          d - backD - 7,
          3
        );
        ctx.stroke();
      }
      break;
    }

    case 'sofa-l': {
      const armW = 18;
      const backD = 22;
      const seatD = Math.min(d * 0.52, 92);
      const chaiseW = Math.min(w * 0.38, 95);
      ctx.beginPath();
      ctx.moveTo(-hw, -hd);
      ctx.lineTo(hw, -hd);
      ctx.lineTo(hw, hd);
      ctx.lineTo(hw - chaiseW, hd);
      ctx.lineTo(hw - chaiseW, -hd + seatD);
      ctx.lineTo(-hw, -hd + seatD);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
      ctx.strokeStyle = detailStroke;
      // Backrest
      ctx.strokeRect(-hw + 3, -hd + 3, w - 6, backD);
      // Left arm
      ctx.strokeRect(-hw + 3, -hd + backD + 3, armW, seatD - backD - 6);
      // Chaise divider
      ctx.beginPath();
      ctx.moveTo(hw - chaiseW, -hd + backD + 3);
      ctx.lineTo(hw - chaiseW, -hd + seatD);
      ctx.stroke();
      // Cushion splits
      const mainMid = (-hw + armW + (hw - chaiseW)) / 2;
      ctx.beginPath();
      ctx.moveTo(mainMid, -hd + backD + 3);
      ctx.lineTo(mainMid, -hd + seatD - 3);
      ctx.stroke();
      break;
    }

    case 'armchair': {
      const armW = Math.min(w * 0.17, 16);
      const backD = Math.min(d * 0.25, 20);
      roundRect(ctx, -hw, -hd, w, d, 6);
      ctx.fill();
      ctx.stroke();
      ctx.strokeStyle = detailStroke;
      roundRect(ctx, -hw + 2, -hd + 2, armW, d - 4, 3);
      ctx.stroke();
      roundRect(ctx, hw - armW - 2, -hd + 2, armW, d - 4, 3);
      ctx.stroke();
      roundRect(ctx, -hw + armW + 2, -hd + 2, w - armW * 2 - 4, backD, 3);
      ctx.stroke();
      roundRect(
        ctx,
        -hw + armW + 3,
        -hd + backD + 3,
        w - armW * 2 - 6,
        d - backD - 7,
        4
      );
      ctx.stroke();
      break;
    }

    case 'coffee-table': {
      roundRect(ctx, -hw, -hd, w, d, Math.min(w, d) * 0.24);
      ctx.fill();
      ctx.stroke();
      ctx.strokeStyle = detailStroke;
      roundRect(ctx, -hw + 5, -hd + 5, w - 10, d - 10, Math.min(w, d) * 0.18);
      ctx.stroke();
      break;
    }

    case 'tv-stand': {
      roundRect(ctx, -hw, -hd, w, d, 2);
      ctx.fill();
      ctx.stroke();
      ctx.strokeStyle = detailStroke;
      // Cabinet compartments
      ctx.beginPath();
      ctx.moveTo(-hw * 0.35, -hd + 3);
      ctx.lineTo(-hw * 0.35, hd - 3);
      ctx.moveTo(hw * 0.35, -hd + 3);
      ctx.lineTo(hw * 0.35, hd - 3);
      ctx.stroke();
      // Flat-screen TV outline centered on top
      ctx.strokeStyle = stroke;
      ctx.lineWidth = lw * 1.4;
      ctx.beginPath();
      ctx.moveTo(-hw * 0.68, 0);
      ctx.lineTo(hw * 0.68, 0);
      ctx.stroke();
      ctx.lineWidth = lw;
      roundRect(ctx, -hw * 0.18, -5, w * 0.18, 10, 2);
      ctx.stroke();
      break;
    }

    case 'bed-queen':
    case 'bed-king':
    case 'bed-double':
    case 'bed-single': {
      const twoPillows = catalogId !== 'bed-single';
      const headH = Math.min(d * 0.08, 12);
      const pillowH = Math.min(d * 0.2, 36);
      roundRect(ctx, -hw, -hd, w, d, 4);
      ctx.fill();
      ctx.stroke();
      // Headboard
      ctx.fillStyle = opts.bw ? '#e8e8e8' : '#dfd8ce';
      ctx.fillRect(-hw + 1, -hd + 1, w - 2, headH);
      ctx.strokeStyle = detailStroke;
      ctx.strokeRect(-hw + 1, -hd + 1, w - 2, headH);
      // Pillows
      ctx.fillStyle = '#ffffff';
      if (twoPillows) {
        const pw = (w - 22) / 2;
        roundRect(ctx, -hw + 7, -hd + headH + 6, pw, pillowH, 5);
        ctx.fill();
        ctx.stroke();
        roundRect(ctx, hw - 7 - pw, -hd + headH + 6, pw, pillowH, 5);
        ctx.fill();
        ctx.stroke();
      } else {
        roundRect(ctx, -hw + 10, -hd + headH + 6, w - 20, pillowH, 5);
        ctx.fill();
        ctx.stroke();
      }
      // Blanket fold line + soft vertical quilt lines
      const foldY = -hd + headH + pillowH + 14;
      ctx.beginPath();
      ctx.moveTo(-hw + 3, foldY);
      ctx.lineTo(hw - 3, foldY);
      ctx.moveTo(-hw + 3, foldY + 14);
      ctx.lineTo(hw - 3, foldY + 14);
      ctx.stroke();
      break;
    }

    case 'nightstand':
    case 'dresser': {
      roundRect(ctx, -hw, -hd, w, d, 2);
      ctx.fill();
      ctx.stroke();
      ctx.strokeStyle = detailStroke;
      ctx.strokeRect(-hw + 4, -hd + 4, w - 8, d - 8);
      // Drawer handle tick on front
      ctx.beginPath();
      ctx.moveTo(-hw * 0.3, hd - 2);
      ctx.lineTo(hw * 0.3, hd - 2);
      ctx.stroke();
      break;
    }

    case 'wardrobe': {
      roundRect(ctx, -hw, -hd, w, d, 2);
      ctx.fill();
      ctx.stroke();
      ctx.strokeStyle = detailStroke;
      // Clothes rail dashed line + diagonal hangers
      ctx.beginPath();
      ctx.moveTo(-hw + 6, 0);
      ctx.lineTo(hw - 6, 0);
      ctx.stroke();
      const step = Math.max(18, w / 8);
      for (let x = -hw + 16; x < hw - 12; x += step) {
        ctx.beginPath();
        ctx.moveTo(x - 6, -hd * 0.55);
        ctx.lineTo(x + 6, hd * 0.55);
        ctx.stroke();
      }
      break;
    }

    case 'dining-table': {
      roundRect(ctx, -hw, -hd, w, d, 3);
      ctx.fill();
      ctx.stroke();
      ctx.strokeStyle = detailStroke;
      // 6 chairs tucked around table
      const chairW = Math.min(w * 0.22, 38);
      const chairD = 12;
      const xs = [-w * 0.3, 0, w * 0.3];
      for (const cx of xs) {
        roundRect(ctx, cx - chairW / 2, -hd - chairD + 2, chairW, chairD, 3);
        ctx.stroke();
        roundRect(ctx, cx - chairW / 2, hd - 2, chairW, chairD, 3);
        ctx.stroke();
      }
      break;
    }

    case 'round-table': {
      const r = Math.min(hw, hd);
      ctx.beginPath();
      ctx.arc(0, 0, r, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      ctx.strokeStyle = detailStroke;
      ctx.beginPath();
      ctx.arc(0, 0, r * 0.78, 0, Math.PI * 2);
      ctx.stroke();
      break;
    }

    case 'chair':
    case 'office-chair': {
      roundRect(ctx, -hw, -hd, w, d, catalogId === 'office-chair' ? 10 : 4);
      ctx.fill();
      ctx.stroke();
      ctx.strokeStyle = detailStroke;
      // Backrest bar
      roundRect(ctx, -hw + 3, -hd + 2, w - 6, Math.max(8, d * 0.22), 3);
      ctx.stroke();
      if (catalogId === 'office-chair') {
        ctx.beginPath();
        ctx.arc(0, 2, Math.min(hw, hd) * 0.35, 0, Math.PI * 2);
        ctx.stroke();
      }
      break;
    }

    case 'kitchen-sink': {
      ctx.fillRect(-hw, -hd, w, d);
      ctx.strokeRect(-hw, -hd, w, d);
      ctx.strokeStyle = detailStroke;
      // Double basin sink
      const bw = Math.min(w * 0.28, 42);
      const bd = d * 0.68;
      roundRect(ctx, -bw - 4, -bd / 2 + 2, bw, bd, 4);
      ctx.stroke();
      roundRect(ctx, 4, -bd / 2 + 2, bw, bd, 4);
      ctx.stroke();
      // Drains
      ctx.beginPath();
      ctx.arc(-bw / 2 - 4, 2, 3, 0, Math.PI * 2);
      ctx.arc(bw / 2 + 4, 2, 3, 0, Math.PI * 2);
      ctx.stroke();
      break;
    }

    case 'stove': {
      ctx.fillRect(-hw, -hd, w, d);
      ctx.strokeRect(-hw, -hd, w, d);
      ctx.strokeStyle = detailStroke;
      // 4 burners
      const r = Math.min(w, d) * 0.16;
      for (const bx of [-hw * 0.45, hw * 0.45]) {
        for (const by of [-hd * 0.42, hd * 0.42]) {
          ctx.beginPath();
          ctx.arc(bx, by, r, 0, Math.PI * 2);
          ctx.stroke();
          ctx.beginPath();
          ctx.arc(bx, by, r * 0.45, 0, Math.PI * 2);
          ctx.stroke();
        }
      }
      break;
    }

    case 'fridge': {
      roundRect(ctx, -hw, -hd, w, d, 3);
      ctx.fill();
      ctx.stroke();
      ctx.strokeStyle = detailStroke;
      ctx.beginPath();
      ctx.moveTo(-hw + 4, hd - 8);
      ctx.lineTo(hw - 4, hd - 8);
      ctx.moveTo(-hw + 10, -hd + 10);
      ctx.lineTo(hw - 10, hd - 14);
      ctx.moveTo(hw - 10, -hd + 10);
      ctx.lineTo(-hw + 10, hd - 14);
      ctx.stroke();
      break;
    }

    case 'kitchen-island': {
      roundRect(ctx, -hw, -hd, w, d, 3);
      ctx.fill();
      ctx.stroke();
      ctx.strokeStyle = detailStroke;
      ctx.strokeRect(-hw + 6, -hd + 6, w - 12, d - 12);
      break;
    }

    case 'toilet': {
      // Tank
      roundRect(ctx, -hw, -hd, w, d * 0.3, 3);
      ctx.fill();
      ctx.stroke();
      // Bowl oval
      ctx.beginPath();
      ctx.ellipse(0, hd * 0.2, hw * 0.86, d * 0.34, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      ctx.strokeStyle = detailStroke;
      ctx.beginPath();
      ctx.ellipse(0, hd * 0.22, hw * 0.56, d * 0.22, 0, 0, Math.PI * 2);
      ctx.stroke();
      break;
    }

    case 'sink': {
      roundRect(ctx, -hw, -hd, w, d, 3);
      ctx.fill();
      ctx.stroke();
      ctx.strokeStyle = detailStroke;
      ctx.beginPath();
      ctx.ellipse(0, 2, hw * 0.72, hd * 0.65, 0, 0, Math.PI * 2);
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(0, 2, 3, 0, Math.PI * 2);
      ctx.stroke();
      break;
    }

    case 'shower': {
      ctx.fillRect(-hw, -hd, w, d);
      ctx.strokeRect(-hw, -hd, w, d);
      ctx.strokeStyle = detailStroke;
      ctx.strokeRect(-hw + 5, -hd + 5, w - 10, d - 10);
      ctx.beginPath();
      ctx.moveTo(-hw + 5, -hd + 5);
      ctx.lineTo(hw - 5, hd - 5);
      ctx.moveTo(hw - 5, -hd + 5);
      ctx.lineTo(-hw + 5, hd - 5);
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(0, 0, 5, 0, Math.PI * 2);
      ctx.fillStyle = '#ffffff';
      ctx.fill();
      ctx.stroke();
      break;
    }

    case 'bathtub': {
      roundRect(ctx, -hw, -hd, w, d, 5);
      ctx.fill();
      ctx.stroke();
      ctx.strokeStyle = detailStroke;
      roundRect(ctx, -hw + 8, -hd + 8, w - 16, d - 16, Math.min(w, d) * 0.35);
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(-hw + 22, 0, 4, 0, Math.PI * 2);
      ctx.stroke();
      break;
    }

    case 'desk': {
      roundRect(ctx, -hw, -hd, w, d, 2);
      ctx.fill();
      ctx.stroke();
      ctx.strokeStyle = detailStroke;
      // Monitor + keyboard sketch
      ctx.strokeRect(-22, -hd + 8, 44, 6);
      ctx.strokeRect(-18, -hd + 22, 36, 12);
      break;
    }

    case 'bookshelf': {
      ctx.fillRect(-hw, -hd, w, d);
      ctx.strokeRect(-hw, -hd, w, d);
      ctx.strokeStyle = detailStroke;
      const bays = 4;
      for (let i = 1; i < bays; i++) {
        const x = -hw + (w * i) / bays;
        ctx.beginPath();
        ctx.moveTo(x, -hd + 2);
        ctx.lineTo(x, hd - 2);
        ctx.stroke();
      }
      break;
    }

    case 'rug': {
      ctx.save();
      ctx.setLineDash([4, 3]);
      ctx.fillStyle = opts.bw ? '#fbfbfb' : finish || '#f3efe8';
      ctx.fillRect(-hw, -hd, w, d);
      ctx.strokeRect(-hw, -hd, w, d);
      ctx.setLineDash([]);
      ctx.strokeStyle = detailStroke;
      ctx.strokeRect(-hw + 10, -hd + 10, w - 20, d - 20);
      ctx.restore();
      break;
    }

    case 'plant': {
      const r = Math.min(hw, hd);
      ctx.fillStyle = opts.bw ? '#f2f2f2' : finish || '#d8e5d4';
      ctx.beginPath();
      ctx.arc(0, 0, r * 0.9, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      ctx.strokeStyle = detailStroke;
      for (let a = 0; a < 6; a++) {
        const ang = (a * Math.PI) / 3;
        ctx.beginPath();
        ctx.moveTo(0, 0);
        ctx.lineTo(Math.cos(ang) * r * 0.78, Math.sin(ang) * r * 0.78);
        ctx.stroke();
      }
      ctx.beginPath();
      ctx.arc(0, 0, r * 0.25, 0, Math.PI * 2);
      ctx.fillStyle = '#ffffff';
      ctx.fill();
      ctx.stroke();
      break;
    }

    default: {
      roundRect(ctx, -hw, -hd, w, d, 3);
      ctx.fill();
      ctx.stroke();
      ctx.strokeStyle = detailStroke;
      ctx.beginPath();
      ctx.moveTo(-hw + 6, -hd + 6);
      ctx.lineTo(hw - 6, -hd + 6);
      ctx.stroke();
      break;
    }
  }

  ctx.restore();
}
