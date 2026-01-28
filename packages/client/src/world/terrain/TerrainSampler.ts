/**
 * TerrainSampler abstraction for querying terrain tile types.
 * Allows WaterFieldSystem to work with different terrain data sources.
 *
 * @module world/terrain/TerrainSampler
 */

import type { WorldTerrainData } from '@plunder-pals/shared';
import { WORLD_TILE_SIZE } from '@plunder-pals/shared';

/**
 * Abstraction for querying terrain tile types.
 * Allows WaterFieldSystem to work with different terrain data sources.
 */
export interface TerrainSampler {
  /**
   * Returns true if the tile at global coordinates (tx, ty) is water.
   * @param tx - Global tile X coordinate
   * @param ty - Global tile Y coordinate
   * @returns true if water, false if land
   */
  isWater(tx: number, ty: number): boolean;
}

/**
 * TerrainSampler implementation that wraps WorldTerrainData.
 * Converts global tile coordinates to local array indices.
 */
export class WorldTerrainSampler implements TerrainSampler {
  private terrain: WorldTerrainData;
  private originTileX: number;
  private originTileY: number;

  constructor(terrain: WorldTerrainData) {
    this.terrain = terrain;
    // Convert world origin to tile coordinates
    this.originTileX = Math.floor(terrain.originX / WORLD_TILE_SIZE);
    this.originTileY = Math.floor(terrain.originY / WORLD_TILE_SIZE);
  }

  isWater(tx: number, ty: number): boolean {
    // Convert global tile coords to local array indices
    const localX = tx - this.originTileX;
    const localY = ty - this.originTileY;

    // Out of bounds = water
    if (
      localX < 0 ||
      localX >= this.terrain.width ||
      localY < 0 ||
      localY >= this.terrain.height
    ) {
      return true;
    }

    const index = localY * this.terrain.width + localX;
    return this.terrain.tiles[index] === 0; // 0 = water
  }
}
