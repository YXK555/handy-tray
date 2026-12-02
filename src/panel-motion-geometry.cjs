'use strict';

function validateBounds(bounds) {
  if (!bounds || !['x', 'y', 'width', 'height'].every(key => Number.isFinite(bounds[key])) || bounds.width <= 0 || bounds.height <= 0) {
    throw new TypeError('Motion bounds must be finite rectangles with positive dimensions');
  }
}

function createMotionGeometry(panelBounds, orbBounds) {
  validateBounds(panelBounds);
  validateBounds(orbBounds);
  const x = Math.floor(Math.min(panelBounds.x, orbBounds.x));
  const y = Math.floor(Math.min(panelBounds.y, orbBounds.y));
  const right = Math.ceil(Math.max(panelBounds.x + panelBounds.width, orbBounds.x + orbBounds.width));
  const bottom = Math.ceil(Math.max(panelBounds.y + panelBounds.height, orbBounds.y + orbBounds.height));
  return {
    canvas: { x, y, width: right - x, height: bottom - y },
    panel: { x: panelBounds.x - x, y: panelBounds.y - y, width: panelBounds.width, height: panelBounds.height },
    orb: { x: orbBounds.x + orbBounds.width / 2 - x, y: orbBounds.y + orbBounds.height / 2 - y, size: Math.min(orbBounds.width, orbBounds.height) },
  };
}

module.exports = { createMotionGeometry };
