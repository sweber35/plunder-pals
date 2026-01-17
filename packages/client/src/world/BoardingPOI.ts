import type { Vec2, WorldTerrainData } from '@plunder-pals/shared';
import {
  WORLD_TILE_SIZE,
  TERRAIN_WATER,
  TERRAIN_SAND,
  DOCK_MAX_DISTANCE_PX,
  DOCK_INTERACT_RANGE_PX,
  worldToDeck,
} from '@plunder-pals/shared';
import type { RuntimePOI } from '../input/POIProximityDetector.js';

/**
 * Ship pose for coordinate transformation.
 */
export interface ShipPose {
  x: number;
  y: number;
  heading: number;
}

/**
 * Result of boarding POI computation.
 */
export interface BoardingPOIState {
  /** Whether the boarding POI should be visible */
  visible: boolean;
  /** The boarding POI data (null if not visible) */
  poi: RuntimePOI | null;
}

/**
 * Docking result from shoreline detection.
 */
interface DockingResult {
  dockable: boolean;
  shorelineWorldX: number;
  shorelineWorldY: number;
  shoreNormalX: number;
  shoreNormalY: number;
}

/**
 * Computes the boarding POI state based on player surface and ship position.
 * 
 * @param surface - Player's current surface ('ship' or 'land')
 * @param shipPose - Current ship pose
 * @param playerPos - Player's position (deck coords if on ship, world coords if on land)
 * @param terrain - World terrain data
 * @param maxDistance - Maximum docking distance (defaults to DOCK_MAX_DISTANCE_PX)
 * @returns BoardingPOIState with visibility and POI data
 */
export function computeBoardingPOI(
  surface: 'ship' | 'land',
  shipPose: ShipPose,
  _playerPos: Vec2,
  terrain: WorldTerrainData,
  maxDistance: number = DOCK_MAX_DISTANCE_PX
): BoardingPOIState {
  // Find nearest shoreline to ship
  const docking = computeDocking(shipPose.x, shipPose.y, terrain, maxDistance);

  if (!docking.dockable) {
    return { visible: false, poi: null };
  }

  if (surface === 'ship') {
    return computeBoardingPOIForShip(shipPose, docking);
  } else {
    return computeBoardingPOIForLand(shipPose, docking);
  }
}

/**
 * Computes boarding POI for a player on the ship.
 * POI appears on ship edge facing the shoreline (in deck coordinates).
 */
function computeBoardingPOIForShip(
  shipPose: ShipPose,
  docking: DockingResult
): BoardingPOIState {
  // Direction from ship to shoreline in world space
  const dirX = docking.shorelineWorldX - shipPose.x;
  const dirY = docking.shorelineWorldY - shipPose.y;
  const dist = Math.sqrt(dirX * dirX + dirY * dirY);
  
  if (dist === 0) {
    return { visible: false, poi: null };
  }

  // Normalize direction
  const normX = dirX / dist;
  const normY = dirY / dist;

  // Position POI on ship edge (offset from center toward shoreline)
  const edgeOffset = 48; // Distance from ship center to edge
  const poiWorldX = shipPose.x + normX * edgeOffset;
  const poiWorldY = shipPose.y + normY * edgeOffset;

  // Convert to deck coordinates
  const deckPos = worldToDeck(
    poiWorldX,
    poiWorldY,
    shipPose.x,
    shipPose.y,
    shipPose.heading
  );

  const poi: RuntimePOI = {
    id: 'boarding',
    kind: 'other',
    x: deckPos.x,
    y: deckPos.y,
    radius: 16,
    interactionRange: DOCK_INTERACT_RANGE_PX,
    dynamic: true,
    actionText: 'Disembark',
  };

  return { visible: true, poi };
}

/**
 * Computes boarding POI for a player on land.
 * POI appears at the shoreline facing the ship (in world coordinates).
 */
function computeBoardingPOIForLand(
  _shipPose: ShipPose,
  docking: DockingResult
): BoardingPOIState {
  const poi: RuntimePOI = {
    id: 'boarding',
    kind: 'other',
    x: docking.shorelineWorldX,
    y: docking.shorelineWorldY,
    radius: 16,
    interactionRange: DOCK_INTERACT_RANGE_PX,
    dynamic: true,
    actionText: 'Board ship',
  };

  return { visible: true, poi };
}

/**
 * Computes docking availability and shoreline information.
 * Client-side version of the server's computeDocking function.
 */
function computeDocking(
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
  const neighbors = [
    { dx: -1, dy: 0 },
    { dx: 1, dy: 0 },
    { dx: 0, dy: -1 },
    { dx: 0, dy: 1 },
  ];

  let normalX = 0;
  let normalY = 0;
  let waterCount = 0;

  for (const { dx, dy } of neighbors) {
    const nx = tileX + dx;
    const ny = tileY + dy;

    let isWater = true;
    if (nx >= 0 && nx < terrain.width && ny >= 0 && ny < terrain.height) {
      const index = ny * terrain.width + nx;
      isWater = terrain.tiles[index] === TERRAIN_WATER;
    }

    if (isWater) {
      normalX += dx;
      normalY += dy;
      waterCount++;
    }
  }

  if (waterCount === 0) {
    return { isShoreline: false, normalX: 0, normalY: 0 };
  }

  const len = Math.sqrt(normalX * normalX + normalY * normalY);
  if (len > 0) {
    normalX /= len;
    normalY /= len;
  }

  return { isShoreline: true, normalX, normalY };
}
