// Tilemap data structure
export type TilemapData = {
  width: number;
  height: number;
  terrain: number[];
  collision: number[]; // 0 = empty, 1 = solid
};

// Point of Interest definition
export type POI = {
  id: string;
  kind: 'wheel' | 'cannon' | 'other';
  x: number;
  y: number;
  radius: number;
  interactionRange?: number; // Optional, defaults to radius + 32
};

// POI kind to action text mapping
export const POI_ACTION_TEXT: Record<POI['kind'], string> = {
  wheel: 'Steer Ship',
  cannon: 'Man Cannon',
  other: 'Interact',
};

// Complete world data
export type WorldData = {
  tilemap: TilemapData;
  pois: POI[];
};

// World terrain tile types
export const TERRAIN_WATER = 0;
export const TERRAIN_SAND = 1;

/**
 * World terrain data structure.
 * Represents terrain in world space that ships navigate around.
 */
export interface WorldTerrainData {
  /** Width in tiles */
  width: number;
  /** Height in tiles */
  height: number;
  /** World-space X offset of tile (0,0) */
  originX: number;
  /** World-space Y offset of tile (0,0) */
  originY: number;
  /** Tile array: 0 = water, 1 = sand */
  tiles: number[];
}

/**
 * Validates that terrain data is structurally correct.
 * @returns true if valid, false otherwise
 */
export function isValidTerrainData(terrain: WorldTerrainData): boolean {
  return terrain.tiles.length === terrain.width * terrain.height;
}
