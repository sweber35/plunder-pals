import type { WorldTerrainData } from '@plunder-pals/shared';
import { TERRAIN_SAND, WORLD_TILE_SIZE } from '@plunder-pals/shared';

/**
 * Result of ship-terrain collision resolution
 */
export interface CollisionResult {
  /** Whether a collision occurred */
  collided: boolean;
  /** Resolved X position */
  resolvedX: number;
  /** Resolved Y position */
  resolvedY: number;
  /** Resolved X velocity */
  resolvedVx: number;
  /** Resolved Y velocity */
  resolvedVy: number;
}

/**
 * Converts world coordinates to tile coordinates
 */
export function worldToTile(
  worldX: number,
  worldY: number,
  terrain: WorldTerrainData,
  tileSize: number
): { tileX: number; tileY: number } {
  const tileX = Math.floor((worldX - terrain.originX) / tileSize);
  const tileY = Math.floor((worldY - terrain.originY) / tileSize);
  return { tileX, tileY };
}

/**
 * Converts tile coordinates to world coordinates (center of tile)
 */
export function tileToWorld(
  tileX: number,
  tileY: number,
  terrain: WorldTerrainData,
  tileSize: number
): { worldX: number; worldY: number } {
  const worldX = terrain.originX + tileX * tileSize + tileSize / 2;
  const worldY = terrain.originY + tileY * tileSize + tileSize / 2;
  return { worldX, worldY };
}

/**
 * Checks if a tile is solid (sand/land)
 */
export function isTileSolid(
  tileX: number,
  tileY: number,
  terrain: WorldTerrainData
): boolean {
  // Out of bounds = water (not solid)
  if (tileX < 0 || tileX >= terrain.width || tileY < 0 || tileY >= terrain.height) {
    return false;
  }
  const index = tileY * terrain.width + tileX;
  return terrain.tiles[index] === TERRAIN_SAND;
}


/**
 * Computes collision correction for a circle against solid terrain tiles.
 * Returns the push-out vector and collision normal.
 */
function computeCollisionCorrection(
  x: number,
  y: number,
  radius: number,
  terrain: WorldTerrainData,
  tileSize: number
): { correctionX: number; correctionY: number; normalX: number; normalY: number } {
  // Find tiles that could overlap with the circle
  const minTileX = Math.floor((x - radius - terrain.originX) / tileSize);
  const maxTileX = Math.floor((x + radius - terrain.originX) / tileSize);
  const minTileY = Math.floor((y - radius - terrain.originY) / tileSize);
  const maxTileY = Math.floor((y + radius - terrain.originY) / tileSize);

  let maxPenetration = 0;
  let correctionX = 0;
  let correctionY = 0;
  let normalX = 0;
  let normalY = 0;

  for (let ty = minTileY; ty <= maxTileY; ty++) {
    for (let tx = minTileX; tx <= maxTileX; tx++) {
      if (!isTileSolid(tx, ty, terrain)) continue;

      // Tile bounds in world space
      const tileLeft = terrain.originX + tx * tileSize;
      const tileRight = tileLeft + tileSize;
      const tileTop = terrain.originY + ty * tileSize;
      const tileBottom = tileTop + tileSize;

      // Find closest point on tile to circle center
      const closestX = Math.max(tileLeft, Math.min(x, tileRight));
      const closestY = Math.max(tileTop, Math.min(y, tileBottom));

      const dx = x - closestX;
      const dy = y - closestY;
      const distSq = dx * dx + dy * dy;

      if (distSq < radius * radius && distSq > 0.0001) {
        // Circle overlaps tile edge/corner
        const dist = Math.sqrt(distSq);
        const penetration = radius - dist;

        if (penetration > maxPenetration) {
          maxPenetration = penetration;
          normalX = dx / dist;
          normalY = dy / dist;
          correctionX = normalX * penetration;
          correctionY = normalY * penetration;
        }
      } else if (distSq <= 0.0001) {
        // Circle center is inside tile - push out via shortest axis
        const penLeft = (x + radius) - tileLeft;
        const penRight = tileRight - (x - radius);
        const penTop = (y + radius) - tileTop;
        const penBottom = tileBottom - (y - radius);

        const minPenX = Math.min(penLeft, penRight);
        const minPenY = Math.min(penTop, penBottom);

        if (minPenX < minPenY) {
          const penetration = minPenX;
          if (penetration > maxPenetration) {
            maxPenetration = penetration;
            if (penLeft < penRight) {
              normalX = -1;
              correctionX = -penetration;
            } else {
              normalX = 1;
              correctionX = penetration;
            }
            normalY = 0;
            correctionY = 0;
          }
        } else {
          const penetration = minPenY;
          if (penetration > maxPenetration) {
            maxPenetration = penetration;
            normalX = 0;
            correctionX = 0;
            if (penTop < penBottom) {
              normalY = -1;
              correctionY = -penetration;
            } else {
              normalY = 1;
              correctionY = penetration;
            }
          }
        }
      }
    }
  }

  return { correctionX, correctionY, normalX, normalY };
}


/**
 * Resolves ship collision with terrain.
 * Treats ship as a circle, terrain tiles as axis-aligned boxes.
 * Supports sliding along edges by preserving perpendicular velocity.
 * 
 * @param shipX - Ship X position
 * @param shipY - Ship Y position
 * @param shipVx - Ship X velocity
 * @param shipVy - Ship Y velocity
 * @param shipRadius - Ship collision radius
 * @param terrain - World terrain data
 * @param tileSize - Size of terrain tiles in world units
 * @returns Collision result with resolved position and velocity
 */
export function resolveShipTerrainCollision(
  shipX: number,
  shipY: number,
  shipVx: number,
  shipVy: number,
  shipRadius: number,
  terrain: WorldTerrainData,
  tileSize: number = WORLD_TILE_SIZE
): CollisionResult {
  let resolvedX = shipX;
  let resolvedY = shipY;
  let resolvedVx = shipVx;
  let resolvedVy = shipVy;
  let collided = false;

  // Iteratively resolve collisions (handle corners and multiple tiles)
  const maxIterations = 4;
  for (let i = 0; i < maxIterations; i++) {
    const correction = computeCollisionCorrection(
      resolvedX,
      resolvedY,
      shipRadius,
      terrain,
      tileSize
    );

    if (correction.correctionX === 0 && correction.correctionY === 0) {
      break;
    }

    collided = true;

    // Apply position correction
    resolvedX += correction.correctionX;
    resolvedY += correction.correctionY;

    // Remove velocity component in collision direction (allow sliding)
    // Project velocity onto collision normal and subtract it
    const velDotNormal = resolvedVx * correction.normalX + resolvedVy * correction.normalY;
    
    // Only remove velocity if moving into the collision
    if (velDotNormal < 0) {
      resolvedVx -= velDotNormal * correction.normalX;
      resolvedVy -= velDotNormal * correction.normalY;
    }
  }

  return {
    collided,
    resolvedX,
    resolvedY,
    resolvedVx,
    resolvedVy,
  };
}
