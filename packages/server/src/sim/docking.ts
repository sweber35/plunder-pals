import type { Vec2, WorldTerrainData } from '@plunder-pals/shared';
import { WORLD_TILE_SIZE, TERRAIN_WATER, TERRAIN_SAND } from '@plunder-pals/shared';

/**
 * Result of docking computation.
 */
export interface DockingResult {
  /** Whether the ship is close enough to shoreline for docking */
  dockable: boolean;
  /** World X coordinate of the nearest shoreline point */
  shorelineWorldX: number;
  /** World Y coordinate of the nearest shoreline point */
  shorelineWorldY: number;
  /** X component of shore normal (points from land toward water) */
  shoreNormalX: number;
  /** Y component of shore normal (points from land toward water) */
  shoreNormalY: number;
}

/**
 * Computes docking availability and shoreline information.
 * Finds the nearest shoreline point (land tile adjacent to water) within maxDistance.
 * 
 * @param shipX - Ship X position in world coordinates
 * @param shipY - Ship Y position in world coordinates
 * @param terrain - World terrain data
 * @param maxDistance - Maximum distance for docking to be valid
 * @returns DockingResult with docking status and shoreline info
 */
export function computeDocking(
  shipX: number,
  shipY: number,
  terrain: WorldTerrainData,
  maxDistance: number
): DockingResult {
  const notDockable: DockingResult = {
    dockable: false,
    shorelineWorldX: 0,
    shorelineWorldY: 0,
    shoreNormalX: 0,
    shoreNormalY: 0,
  };

  // Convert ship position to tile coordinates
  const shipTileX = Math.floor((shipX - terrain.originX) / WORLD_TILE_SIZE);
  const shipTileY = Math.floor((shipY - terrain.originY) / WORLD_TILE_SIZE);

  // Scan radius in tiles
  const tileRadius = Math.ceil(maxDistance / WORLD_TILE_SIZE) + 1;

  let nearestDistSq = maxDistance * maxDistance;
  let nearestShoreX = 0;
  let nearestShoreY = 0;
  let nearestNormalX = 0;
  let nearestNormalY = 0;
  let found = false;

  // Scan tiles within radius
  for (let dy = -tileRadius; dy <= tileRadius; dy++) {
    for (let dx = -tileRadius; dx <= tileRadius; dx++) {
      const tileX = shipTileX + dx;
      const tileY = shipTileY + dy;

      // Skip out-of-bounds tiles
      if (tileX < 0 || tileX >= terrain.width ||
          tileY < 0 || tileY >= terrain.height) {
        continue;
      }

      const index = tileY * terrain.width + tileX;
      const tileType = terrain.tiles[index];

      // Only consider land tiles
      if (tileType !== TERRAIN_SAND) continue;

      // Check if this land tile is adjacent to water (shoreline)
      const shorelineInfo = getShorelineInfo(tileX, tileY, terrain);
      if (!shorelineInfo.isShoreline) continue;

      // Compute world position of tile center
      const tileWorldX = terrain.originX + tileX * WORLD_TILE_SIZE + WORLD_TILE_SIZE / 2;
      const tileWorldY = terrain.originY + tileY * WORLD_TILE_SIZE + WORLD_TILE_SIZE / 2;

      // Compute distance to ship
      const distX = tileWorldX - shipX;
      const distY = tileWorldY - shipY;
      const distSq = distX * distX + distY * distY;

      if (distSq < nearestDistSq) {
        nearestDistSq = distSq;
        nearestShoreX = tileWorldX;
        nearestShoreY = tileWorldY;
        nearestNormalX = shorelineInfo.normalX;
        nearestNormalY = shorelineInfo.normalY;
        found = true;
      }
    }
  }

  if (!found) {
    return notDockable;
  }

  return {
    dockable: true,
    shorelineWorldX: nearestShoreX,
    shorelineWorldY: nearestShoreY,
    shoreNormalX: nearestNormalX,
    shoreNormalY: nearestNormalY,
  };
}

/**
 * Checks if a land tile is on the shoreline and computes the shore normal.
 */
function getShorelineInfo(
  tileX: number,
  tileY: number,
  terrain: WorldTerrainData
): { isShoreline: boolean; normalX: number; normalY: number } {
  // Check adjacent tiles for water
  const neighbors = [
    { dx: -1, dy: 0 },  // left
    { dx: 1, dy: 0 },   // right
    { dx: 0, dy: -1 },  // up
    { dx: 0, dy: 1 },   // down
  ];

  let normalX = 0;
  let normalY = 0;
  let waterCount = 0;

  for (const { dx, dy } of neighbors) {
    const nx = tileX + dx;
    const ny = tileY + dy;

    // Out of bounds = water
    let isWater = true;
    if (nx >= 0 && nx < terrain.width && ny >= 0 && ny < terrain.height) {
      const index = ny * terrain.width + nx;
      isWater = terrain.tiles[index] === TERRAIN_WATER;
    }

    if (isWater) {
      // Accumulate normal pointing toward water
      normalX += dx;
      normalY += dy;
      waterCount++;
    }
  }

  if (waterCount === 0) {
    return { isShoreline: false, normalX: 0, normalY: 0 };
  }

  // Normalize the normal vector
  const len = Math.sqrt(normalX * normalX + normalY * normalY);
  if (len > 0) {
    normalX /= len;
    normalY /= len;
  }

  return { isShoreline: true, normalX, normalY };
}

/**
 * Finds a valid spawn position on land near the shoreline.
 * Offsets inland from the shoreline to avoid water collision.
 * 
 * @param shorelineX - Shoreline X position in world coordinates
 * @param shorelineY - Shoreline Y position in world coordinates
 * @param shoreNormalX - Shore normal X (points toward water)
 * @param shoreNormalY - Shore normal Y (points toward water)
 * @param insetDistance - Distance to offset inland from shoreline
 * @returns Spawn position in world coordinates
 */
export function computeShoreSpawnPosition(
  shorelineX: number,
  shorelineY: number,
  shoreNormalX: number,
  shoreNormalY: number,
  insetDistance: number
): Vec2 {
  // Move inland (opposite of shore normal which points toward water)
  return {
    x: shorelineX - shoreNormalX * insetDistance,
    y: shorelineY - shoreNormalY * insetDistance,
  };
}
