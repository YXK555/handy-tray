const ORB_MARGIN = 12;
const PANEL_MARGIN = 10;
const PANEL_GAP = 12;
const EDGES = ['left', 'right', 'top', 'bottom'];

const numberOr = (value, fallback) => Number.isFinite(value) ? value : fallback;
const sizeOrDefault = size => Number.isFinite(size) && size > 0 ? size : 54;
const between = (value, min, max) => Math.min(max, Math.max(min, value));

function axisLimits(origin, length, size) {
  // Keep a full margin where possible; center an orb that cannot fit.
  const margin = Math.min(ORB_MARGIN, (length - size) / 2);
  return { min: origin + margin, max: origin + length - size - margin };
}

function limits(display, size) {
  const { x, y, width, height } = display.bounds;
  return { x: axisLimits(x, width, size), y: axisLimits(y, height, size) };
}

function ratio(value, axis) {
  return axis.max === axis.min ? 0.5 : (value - axis.min) / (axis.max - axis.min);
}

function position(x, y, edge, display, range) {
  return { x, y, edge, displayId: display.id, xRatio: ratio(x, range.x), yRatio: ratio(y, range.y) };
}

function clamp(point, display, size = 54) {
  const range = limits(display, sizeOrDefault(size));
  return {
    x: between(numberOr(point.x, (range.x.min + range.x.max) / 2), range.x.min, range.x.max),
    y: between(numberOr(point.y, (range.y.min + range.y.max) / 2), range.y.min, range.y.max),
  };
}

function restore(saved, display, size = 54) {
  const range = limits(display, sizeOrDefault(size));
  const xRatio = between(numberOr(saved?.xRatio, 1), 0, 1);
  const yRatio = between(numberOr(saved?.yRatio, 0.5), 0, 1);
  const edge = saved ? (EDGES.includes(saved.edge) ? saved.edge : null) : 'right';
  let x = range.x.min + (range.x.max - range.x.min) * xRatio;
  let y = range.y.min + (range.y.max - range.y.min) * yRatio;
  if (edge === 'left') x = range.x.min;
  if (edge === 'right') x = range.x.max;
  if (edge === 'top') y = range.y.min;
  if (edge === 'bottom') y = range.y.max;
  return position(x, y, edge, display, range);
}

function snap(point, display, size = 54, threshold = 28) {
  size = sizeOrDefault(size);
  threshold = Math.max(0, numberOr(threshold, 28));
  const range = limits(display, size);
  let { x, y } = clamp(point, display, size);
  const distances = [
    { edge: 'left', distance: x - range.x.min },
    { edge: 'right', distance: range.x.max - x },
    { edge: 'top', distance: y - range.y.min },
    { edge: 'bottom', distance: range.y.max - y },
  ];
  const horizontal = distances.slice(0, 2).sort((a, b) => a.distance - b.distance)[0];
  const vertical = distances.slice(2).sort((a, b) => a.distance - b.distance)[0];
  if (horizontal.distance <= threshold) x = horizontal.edge === 'left' ? range.x.min : range.x.max;
  if (vertical.distance <= threshold) y = vertical.edge === 'top' ? range.y.min : range.y.max;
  const nearest = distances.sort((a, b) => a.distance - b.distance)[0];
  return position(x, y, nearest.distance <= threshold ? nearest.edge : null, display, range);
}

function hiddenPosition(point, display, size = 54) {
  const half = sizeOrDefault(size) / 2;
  const bounds = display.bounds;
  let { x, y } = point;
  if (point.edge === 'left') x = bounds.x - half;
  if (point.edge === 'right') x = bounds.x + bounds.width - half;
  if (point.edge === 'top') y = bounds.y - half;
  if (point.edge === 'bottom') y = bounds.y + bounds.height - half;
  return { x, y };
}

function orbBounds(point, size = 54, padding = 10) {
  const dimension = Math.round(sizeOrDefault(size) + 2 * padding);
  return { x: Math.round(point.x - padding), y: Math.round(point.y - padding), width: dimension, height: dimension };
}

function panelBounds(point, size, display, preferred = { width: 412, height: 620 }) {
  size = sizeOrDefault(size);
  const area = display.workArea || display.bounds;
  // Drop the margin on a tiny axis rather than placing the panel off screen.
  const marginX = area.width > PANEL_MARGIN * 2 ? PANEL_MARGIN : 0;
  const marginY = area.height > PANEL_MARGIN * 2 ? PANEL_MARGIN : 0;
  const width = Math.max(1, Math.floor(Math.min(numberOr(preferred.width, 412), area.width - 2 * marginX)));
  const height = Math.max(1, Math.floor(Math.min(numberOr(preferred.height, 620), area.height - 2 * marginY)));
  const minX = area.x + marginX;
  const minY = area.y + marginY;
  const maxX = area.x + area.width - marginX - width;
  const maxY = area.y + area.height - marginY - height;
  let x = point.x + size + PANEL_GAP;
  let y = point.y + size / 2 - height / 2;

  if (point.edge === 'top' || point.edge === 'bottom') {
    x = point.x + size / 2 - width / 2;
    y = point.edge === 'top' ? point.y + size + PANEL_GAP : point.y - height - PANEL_GAP;
  } else if (x > maxX) {
    x = point.x - width - PANEL_GAP;
  }

  return { x: Math.round(between(x, minX, maxX)), y: Math.round(between(y, minY, maxY)), width, height };
}

module.exports = { restore, clamp, snap, hiddenPosition, orbBounds, panelBounds };
