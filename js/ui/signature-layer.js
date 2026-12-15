// El modelo guarda tres esquinas en coordenadas PDF, incluida la orientación.
const SVG = "http://www.w3.org/2000/svg";

function shape(name, attributes) {
  const node = document.createElementNS(SVG, name);
  for (const [key, value] of Object.entries(attributes)) node.setAttribute(key, value);
  return node;
}

function cornersInView(viewport, corners) {
  return [0, 2, 4].map((i) => viewport.convertToViewportPoint(corners[i], corners[i + 1]));
}

function cornersInPdf(viewport, points) {
  return points.flatMap(([x, y]) => viewport.convertToPdfPoint(x, y));
}

export function placeSignature(viewport, [x, y], signature) {
  const { image, ratio } = signature;
  const width = Math.min(150, viewport.width * 0.35, viewport.height * 0.35 * ratio);
  const height = width / ratio;
  x = Math.max(0, Math.min(viewport.width - width, x - width / 2));
  y = Math.max(0, Math.min(viewport.height - height, y - height / 2));
  return { image, corners: cornersInPdf(viewport, [[x, y], [x + width, y], [x, y + height]]) };
}

export function drawSignature(group, points, image, selected) {
  const [[x, y], [rx, ry], [bx, by]] = points;
  const dx = rx - x, dy = ry - y;
  const endX = bx + dx, endY = by + dy;
  group.replaceChildren(shape("image", {
    href: image, width: 1, height: 1, preserveAspectRatio: "none",
    transform: `matrix(${dx} ${dy} ${bx - x} ${by - y} ${x} ${y})`,
    class: "shape signature-image", "aria-label": "Firma visual",
  }));
  if (selected) {
    // El tirador se coloca en la esquina opuesta al ancla, incluso al girar la vista.
    group.append(
      shape("polygon", { points: [[x, y], [rx, ry], [endX, endY], [bx, by]].join(" "), class: "sel-box" }),
      shape("circle", { cx: endX, cy: endY, r: 7, class: "signature-handle" }),
    );
  }
}

export function renderSignature(group, viewport, annot, selected) {
  drawSignature(group, cornersInView(viewport, annot.corners), annot.image, selected);
}

export function startSignatureDrag(viewport, pointer, annot, resizing) {
  const points = cornersInView(viewport, annot.corners);
  const [[x, y], [rx, ry], [bx, by]] = points;
  const dx = rx + bx - 2 * x, dy = ry + by - 2 * y;
  const xs = [x, rx, bx, x + dx], ys = [y, ry, by, y + dy];
  const left = Math.min(...xs), right = Math.max(...xs);
  const top = Math.min(...ys), bottom = Math.max(...ys);
  const limits = [
    [left - x, x], [right - x, viewport.width - x],
    [top - y, y], [bottom - y, viewport.height - y],
  ];
  const maxScale = Math.max(1, Math.min(...limits.map(([span, room]) => span ? room / Math.abs(span) : Infinity)));
  const minScale = Math.min(1, 24 / Math.hypot(dx, dy));
  return {
    update([px, py]) {
      const shiftX = px - pointer[0], shiftY = py - pointer[1];
      let next;
      if (resizing) {
        const scale = Math.max(minScale, Math.min(maxScale, 1 + (shiftX * dx + shiftY * dy) / (dx ** 2 + dy ** 2)));
        next = points.map(([a, b]) => [x + (a - x) * scale, y + (b - y) * scale]);
      } else {
        const mx = Math.max(-left, Math.min(viewport.width - right, shiftX));
        const my = Math.max(-top, Math.min(viewport.height - bottom, shiftY));
        next = points.map(([a, b]) => [a + mx, b + my]);
      }
      return { ...annot, corners: cornersInPdf(viewport, next) };
    },
  };
}
