// 2D Vector interface
export interface Vec2 {
  x: number;
  y: number;
}

// Add two vectors
export function vec2Add(a: Vec2, b: Vec2): Vec2 {
  return { x: a.x + b.x, y: a.y + b.y };
}

// Subtract vector b from vector a
export function vec2Sub(a: Vec2, b: Vec2): Vec2 {
  return { x: a.x - b.x, y: a.y - b.y };
}

// Scale a vector by a scalar
export function vec2Scale(v: Vec2, s: number): Vec2 {
  return { x: v.x * s, y: v.y * s };
}

// Get the length of a vector
export function vec2Length(v: Vec2): number {
  return Math.sqrt(v.x * v.x + v.y * v.y);
}

// Normalize a vector to unit length (returns zero vector if input is zero)
export function vec2Normalize(v: Vec2): Vec2 {
  const len = vec2Length(v);
  if (len === 0) {
    return { x: 0, y: 0 };
  }
  return { x: v.x / len, y: v.y / len };
}

// Clamp a vector to a maximum length
export function vec2Clamp(v: Vec2, maxLength: number): Vec2 {
  const len = vec2Length(v);
  if (len <= maxLength) {
    return { x: v.x, y: v.y };
  }
  const scale = maxLength / len;
  return { x: v.x * scale, y: v.y * scale };
}

// Linear interpolation between two vectors
export function vec2Lerp(a: Vec2, b: Vec2, t: number): Vec2 {
  return {
    x: a.x + (b.x - a.x) * t,
    y: a.y + (b.y - a.y) * t,
  };
}

// Distance between two points
export function vec2Distance(a: Vec2, b: Vec2): number {
  return vec2Length(vec2Sub(b, a));
}

// Ship deck origin (center of deck in deck-local coordinates)
export const SHIP_ORIGIN_X = 160;
export const SHIP_ORIGIN_Y = 160;

/**
 * Transform deck-local coordinates to world coordinates.
 * @param deckX - X position in deck-local space
 * @param deckY - Y position in deck-local space
 * @param shipX - Ship X position in world space
 * @param shipY - Ship Y position in world space
 * @param shipHeading - Ship heading in radians
 * @returns World coordinates
 */
export function deckToWorld(
  deckX: number,
  deckY: number,
  shipX: number,
  shipY: number,
  shipHeading: number
): Vec2 {
  // Offset from deck origin
  const offsetX = deckX - SHIP_ORIGIN_X;
  const offsetY = deckY - SHIP_ORIGIN_Y;

  // Rotate by ship heading
  const cos = Math.cos(shipHeading);
  const sin = Math.sin(shipHeading);

  return {
    x: shipX + offsetX * cos - offsetY * sin,
    y: shipY + offsetX * sin + offsetY * cos,
  };
}

/**
 * Transform world coordinates to deck-local coordinates.
 * @param worldX - X position in world space
 * @param worldY - Y position in world space
 * @param shipX - Ship X position in world space
 * @param shipY - Ship Y position in world space
 * @param shipHeading - Ship heading in radians
 * @returns Deck-local coordinates
 */
export function worldToDeck(
  worldX: number,
  worldY: number,
  shipX: number,
  shipY: number,
  shipHeading: number
): Vec2 {
  // Offset from ship position in world space
  const offsetX = worldX - shipX;
  const offsetY = worldY - shipY;

  // Inverse rotation (rotate by -shipHeading)
  const cos = Math.cos(-shipHeading);
  const sin = Math.sin(-shipHeading);

  return {
    x: SHIP_ORIGIN_X + offsetX * cos - offsetY * sin,
    y: SHIP_ORIGIN_Y + offsetX * sin + offsetY * cos,
  };
}
