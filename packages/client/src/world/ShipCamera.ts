import type { Container } from 'pixi.js';

/**
 * Ship pose in world space
 */
export interface ShipPose {
  x: number;      // World-space X position
  y: number;      // World-space Y position
  heading: number; // Radians (0 = facing up)
}

/**
 * 2D vector for positions and offsets
 */
export interface Vec2 {
  x: number;
  y: number;
}

/**
 * Applies ship-centric camera transform to a container.
 * 
 * The container will be positioned so the ship appears at screenCenter + panPx,
 * rotated so the ship faces "up" (negative heading rotation), and scaled by zoom.
 * 
 * @param container - The Pixi container to transform
 * @param shipPose - Ship position and heading in world space
 * @param screenCenter - Screen center point in pixels
 * @param zoom - Zoom scale factor (1.0 = normal, <1 = zoomed out)
 * @param panPx - Pan offset in screen pixels (for player-follow in DeckScene)
 */
export function applyWorldCamera(
  container: Container,
  shipPose: ShipPose,
  screenCenter: Vec2,
  zoom: number,
  panPx: Vec2
): void {
  // Set pivot to ship's world position (world rotates around ship)
  container.pivot.x = shipPose.x;
  container.pivot.y = shipPose.y;
  
  // Position container at screen center plus pan offset
  container.position.x = screenCenter.x + panPx.x;
  container.position.y = screenCenter.y + panPx.y;
  
  // Rotate world opposite to ship heading (so ship appears to face up)
  container.rotation = -shipPose.heading;
  
  // Apply zoom scale
  container.scale.set(zoom);
}
