import type { WorldTerrainData, CollisionCircle } from '@plunder-pals/shared';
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
 * Transforms a collision circle's offset from ship-local space to world space
 * based on ship heading.
 */
function transformCircleToWorld(
  circle: CollisionCircle,
  shipX: number,
  shipY: number,
  shipHeading: number
): { x: number; y: number; radius: number } {
  const cos = Math.cos(shipHeading);
  const sin = Math.sin(shipHeading);
  
  // Rotate offset by ship heading
  const worldOffsetX = circle.offsetX * cos - circle.offsetY * sin;
  const worldOffsetY = circle.offsetX * sin + circle.offsetY * cos;
  
  return {
    x: shipX + worldOffsetX,
    y: shipY + worldOffsetY,
    radius: circle.radius,
  };
}

/**
 * Resolves ship collision with terrain using multiple collision circles.
 * Each circle is transformed to world space based on ship heading,
 * then checked against terrain tiles.
 * 
 * @param shipX - Ship center X position
 * @param shipY - Ship center Y position
 * @param shipHeading - Ship heading in radians
 * @param shipVx - Ship X velocity
 * @param shipVy - Ship Y velocity
 * @param collisionCircles - Array of collision circles defining ship shape
 * @param terrain - World terrain data
 * @param tileSize - Size of terrain tiles in world units
 * @returns Collision result with resolved position and velocity
 */
export function resolveShipTerrainCollision(
  shipX: number,
  shipY: number,
  shipHeading: number,
  shipVx: number,
  shipVy: number,
  collisionCircles: CollisionCircle[],
  terrain: WorldTerrainData,
  tileSize: number = WORLD_TILE_SIZE
): CollisionResult {
  let resolvedX = shipX;
  let resolvedY = shipY;
  let resolvedVx = shipVx;
  let resolvedVy = shipVy;
  let collided = false;

  // Iteratively resolve collisions across all circles
  const maxIterations = 4;
  
  for (let iter = 0; iter < maxIterations; iter++) {
    let maxCorrectionMag = 0;
    let bestCorrectionX = 0;
    let bestCorrectionY = 0;
    let bestNormalX = 0;
    let bestNormalY = 0;

    // Check each collision circle
    for (const circle of collisionCircles) {
      const worldCircle = transformCircleToWorld(circle, resolvedX, resolvedY, shipHeading);
      
      const correction = computeCollisionCorrection(
        worldCircle.x,
        worldCircle.y,
        worldCircle.radius,
        terrain,
        tileSize
      );

      const correctionMag = Math.sqrt(
        correction.correctionX * correction.correctionX +
        correction.correctionY * correction.correctionY
      );

      // Keep the largest correction (deepest penetration)
      if (correctionMag > maxCorrectionMag) {
        maxCorrectionMag = correctionMag;
        bestCorrectionX = correction.correctionX;
        bestCorrectionY = correction.correctionY;
        bestNormalX = correction.normalX;
        bestNormalY = correction.normalY;
      }
    }

    if (maxCorrectionMag < 0.001) {
      break;
    }

    collided = true;

    // Apply position correction to ship center
    resolvedX += bestCorrectionX;
    resolvedY += bestCorrectionY;

    // Remove velocity component in collision direction (allow sliding)
    const velDotNormal = resolvedVx * bestNormalX + resolvedVy * bestNormalY;
    
    // Only remove velocity if moving into the collision
    if (velDotNormal < 0) {
      resolvedVx -= velDotNormal * bestNormalX;
      resolvedVy -= velDotNormal * bestNormalY;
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
