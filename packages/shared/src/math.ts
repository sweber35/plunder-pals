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

import { SHIP_COLLISION_CIRCLES, type CollisionCircle } from './constants.js';

/**
 * Finds the point on the ship's collision hull boundary in a given direction.
 * Ray-casts from ship center outward and finds the furthest intersection
 * with the union of collision circles.
 * 
 * @param shipHeading - Ship heading in radians
 * @param directionX - X component of direction (world space, will be normalized)
 * @param directionY - Y component of direction (world space, will be normalized)
 * @returns Point on hull boundary in deck-local coordinates, or null if no intersection
 */
export function getShipHullPoint(
  shipHeading: number,
  directionX: number,
  directionY: number
): Vec2 | null {
  const dirLen = Math.sqrt(directionX * directionX + directionY * directionY);
  if (dirLen === 0) return null;

  // Normalize direction
  const dx = directionX / dirLen;
  const dy = directionY / dirLen;

  // Rotate direction into ship-local space (inverse of ship heading)
  const cos = Math.cos(-shipHeading);
  const sin = Math.sin(-shipHeading);
  const localDx = dx * cos - dy * sin;
  const localDy = dx * sin + dy * cos;

  // Find furthest intersection with any collision circle
  let maxT = 0;

  for (const circle of SHIP_COLLISION_CIRCLES) {
    const t = rayCircleIntersection(
      0, 0,           // Ray origin (ship center in local space)
      localDx, localDy, // Ray direction
      circle.offsetX, circle.offsetY, circle.radius
    );

    if (t !== null && t > maxT) {
      maxT = t;
    }
  }

  if (maxT === 0) return null;

  // Compute intersection point in ship-local space
  const localX = localDx * maxT;
  const localY = localDy * maxT;

  // Convert to deck coordinates (add deck origin offset)
  return {
    x: SHIP_ORIGIN_X + localX,
    y: SHIP_ORIGIN_Y + localY,
  };
}

/**
 * Computes ray-circle intersection.
 * Ray: P(t) = origin + t * direction, t >= 0
 * Circle: |P - center|² = radius²
 * 
 * @returns The positive t value of intersection, or null if no intersection
 */
function rayCircleIntersection(
  originX: number,
  originY: number,
  dirX: number,
  dirY: number,
  centerX: number,
  centerY: number,
  radius: number
): number | null {
  // Vector from origin to circle center
  const ocX = originX - centerX;
  const ocY = originY - centerY;

  // Quadratic coefficients: at² + bt + c = 0
  const a = dirX * dirX + dirY * dirY;
  const b = 2 * (ocX * dirX + ocY * dirY);
  const c = ocX * ocX + ocY * ocY - radius * radius;

  const discriminant = b * b - 4 * a * c;

  if (discriminant < 0) {
    return null; // No intersection
  }

  const sqrtD = Math.sqrt(discriminant);
  const t1 = (-b - sqrtD) / (2 * a);
  const t2 = (-b + sqrtD) / (2 * a);

  // Return the furthest positive intersection (we want the exit point)
  if (t2 >= 0) return t2;
  if (t1 >= 0) return t1;
  return null;
}
