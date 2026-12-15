import { pdfjsLib } from "./pdfjs.js";

const { OPS, Util } = pdfjsLib;
const EPS = 1.5;
const strokes = new Set([OPS.stroke, OPS.closeStroke, OPS.fillStroke, OPS.eoFillStroke, OPS.closeFillStroke, OPS.closeEOFillStroke]);
const fills = new Set([OPS.fill, OPS.eoFill, OPS.fillStroke, OPS.eoFillStroke, OPS.closeFillStroke, OPS.closeEOFillStroke]);

function linesFromPaths(operators, viewport) {
  const { fnArray, argsArray } = operators;
  const lines = [], boxes = [], stack = [];
  let matrix = viewport.transform, fill = "FF000000";
  let paths = [], rectangles = [];
  function addRectangle(segments) {
    if (segments.length !== 4 || segments.some(([a, b]) => Math.abs(a[0] - b[0]) > EPS && Math.abs(a[1] - b[1]) > EPS)) return;
    const points = segments.map(([point]) => point);
    const xs = points.map(([x]) => x), ys = points.map(([, y]) => y);
    const x = Math.min(...xs), y = Math.min(...ys), r = Math.max(...xs), b = Math.max(...ys);
    if (points.every(([a, c]) => (Math.abs(a - x) < EPS || Math.abs(a - r) < EPS) &&
      (Math.abs(c - y) < EPS || Math.abs(c - b) < EPS))) rectangles.push({ x, y, r, b, fill });
  }
  const add = (a, b) => {
    if (Math.abs(a[1] - b[1]) <= EPS && Math.abs(a[0] - b[0]) > 8) {
      lines.push({ axis: "h", at: (a[1] + b[1]) / 2, start: Math.min(a[0], b[0]), end: Math.max(a[0], b[0]) });
    } else if (Math.abs(a[0] - b[0]) <= EPS && Math.abs(a[1] - b[1]) > 8) {
      lines.push({ axis: "v", at: (a[0] + b[0]) / 2, start: Math.min(a[1], b[1]), end: Math.max(a[1], b[1]) });
    }
  };
  for (const [i, op] of fnArray.entries()) {
    const args = argsArray[i];
    if ([OPS.save, OPS.paintFormXObjectBegin, OPS.beginGroup].includes(op)) {
      stack.push({ matrix, fill });
      if (op === OPS.paintFormXObjectBegin && args[0]) matrix = Util.transform(matrix, args[0]);
    } else if ([OPS.restore, OPS.paintFormXObjectEnd, OPS.endGroup].includes(op)) {
      ({ matrix, fill } = stack.pop() || { matrix: viewport.transform, fill: "FF000000" });
    } else if (op === OPS.transform) matrix = Util.transform(matrix, args);
    else if (op === OPS.setFillRGBColor) {
      fill = Array.isArray(args) && /^#[\da-f]{6}$/i.test(args[0]) ? `FF${args[0].slice(1)}`
        : "FF" + Array.from(args).slice(0, 3).map((value) => Number(value).toString(16).padStart(2, "0")).join("");
    } else if (op === OPS.constructPath) {
      const [commands, numbers] = args;
      const pt = (x, y) => Util.applyTransform([x, y], matrix);
      let current, start, j = 0, firstSegment = 0, curved = false;
      for (const command of commands) {
        if (command === OPS.rectangle) {
          const x = numbers[j++], y = numbers[j++], w = numbers[j++], h = numbers[j++];
          const [a, b, c, d] = [pt(x, y), pt(x + w, y), pt(x + w, y + h), pt(x, y + h)];
          const segments = [[a, b], [b, c], [c, d], [d, a]];
          paths.push(...segments);
          addRectangle(segments);
        } else if (command === OPS.moveTo) {
          current = start = pt(numbers[j++], numbers[j++]);
          firstSegment = paths.length;
          curved = false;
        } else if (command === OPS.lineTo) {
          const next = pt(numbers[j++], numbers[j++]);
          if (current) paths.push([current, next]);
          current = next;
        } else if (command === OPS.closePath) {
          if (current && start) {
            paths.push([current, start]);
            if (!curved) addRectangle(paths.slice(firstSegment));
          }
          current = start;
        } else {
          curved = true;
          j += command === OPS.curveTo ? 6 : 4;
          current = pt(numbers[j - 2], numbers[j - 1]);
        }
      }
    } else if (strokes.has(op) || fills.has(op) || op === OPS.endPath) {
      if (strokes.has(op)) for (const [a, b] of paths) add(a, b);
      if (fills.has(op)) {
        for (const box of rectangles) {
          const { x, y, r, b } = box;
          if (r - x <= 2) add([(x + r) / 2, y], [(x + r) / 2, b]);
          else if (b - y <= 2) add([x, (y + b) / 2], [r, (y + b) / 2]);
          else if (!["FF000000", "FFFFFFFF"].includes(box.fill.toUpperCase())) boxes.push(box);
        }
      }
      paths = [];
      rectangles = [];
    }
  }
  return { lines, boxes };
}

function snapSegments(segments) {
  const groups = [];
  for (const segment of segments.sort((a, b) => a.at - b.at)) {
    const last = groups.at(-1);
    if (last && segment.at - last.at <= EPS) last.parts.push(segment);
    else groups.push({ at: segment.at, parts: [segment] });
  }
  return groups.flatMap(({ at, parts }) => {
    const merged = [];
    for (const part of parts.sort((a, b) => a.start - b.start)) {
      const last = merged.at(-1);
      if (last && part.start <= last.end + EPS) last.end = Math.max(last.end, part.end);
      else merged.push({ at, start: part.start, end: part.end });
    }
    return merged;
  });
}

const covers = (segment, value) => segment.start <= value + EPS && segment.end >= value - EPS;

export function findGrid(operators, viewport, { allowOpenEdges = false } = {}) {
  const { lines, boxes } = linesFromPaths(operators, viewport);
  const h = snapSegments(lines.filter((line) => line.axis === "h"));
  const v = snapSegments(lines.filter((line) => line.axis === "v"));
  if (!h.length || !v.length || h.length * v.length > 500_000) return null;
  const parent = Array.from({ length: h.length + v.length }, (_, index) => index);
  function root(index) {
    while (parent[index] !== index) { parent[index] = parent[parent[index]]; index = parent[index]; }
    return index;
  }
  for (const [i, line] of h.entries()) {
    for (const [j, vertical] of v.entries()) {
      if (covers(line, vertical.at) && covers(vertical, line.at)) parent[root(i)] = root(h.length + j);
    }
  }
  const groups = new Map();
  for (const [index, segment] of [...h, ...v].entries()) {
    const id = root(index);
    if (!groups.has(id)) groups.set(id, { h: [], v: [] });
    groups.get(id)[index < h.length ? "h" : "v"].push(segment);
  }
  let best = null;
  for (const group of groups.values()) {
    const xs = [...new Set(group.v.map(({ at }) => at))];
    if (xs.length < 3 || xs.length > 100) continue;
    const left = xs[0], right = xs.at(-1);
    const full = group.h.filter((line) => covers(line, left) && covers(line, right));
    const partial = allowOpenEdges ? group.h.filter((line) => line.end - line.start >= (right - left) * 0.28 &&
      xs.filter((x) => covers(line, x)).length >= 2) : full;
    const sides = group.v.filter(({ at }) => at === left || at === right);
    const yBounds = allowOpenEdges && partial.length ? [
      Math.min(...sides.map(({ start }) => start)), ...partial.map(({ at }) => at),
      Math.max(...sides.map(({ end }) => end)),
    ] : full.map(({ at }) => at);
    const ys = [...new Set(yBounds)].filter(Number.isFinite).sort((a, b) => a - b)
      .filter((y, index, all) => !index || y - all[index - 1] > EPS);
    if (ys.length < (allowOpenEdges ? 2 : 3) || ys.length > 300 || right - left < 45 || xs.length * ys.length > 15_000) continue;
    const top = ys[0], bottom = ys.at(-1);
    const score = (xs.length - 1) * (ys.length - 1);
    if (!best || score > best.score) best = { left, right, top, bottom, xs, ys, edges: group.v, boxes, score };
  }
  return best;
}

export function gridCells(grid, top, bottom) {
  const midpoint = (top + bottom) / 2;
  const indexes = grid.xs.map((x, i) => i === 0 || i === grid.xs.length - 1 ||
    grid.edges.some((edge) => edge.at === x && covers(edge, midpoint)) ? i : -1).filter((i) => i >= 0);
  return indexes.slice(0, -1).map((column, i) => {
    const end = indexes[i + 1];
    const x = (grid.xs[column] + grid.xs[end]) / 2;
    const fill = grid.boxes.findLast((box) => box.x <= x && box.r >= x && box.y <= midpoint && box.b >= midpoint)?.fill;
    return { column, end, items: [], fill };
  });
}
