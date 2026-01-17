import type { WorldTerrainData } from '@plunder-pals/shared';
import { TERRAIN_SAND } from '@plunder-pals/shared';

/**
 * Represents a tile coordinate in the terrain grid.
 */
export interface TileCoord {
  x: number;
  y: number;
}

/**
 * Result of building an island index from terrain data.
 */
export interface IslandIndexResult {
  /** Total number of islands found */
  islandCount: number;
  /** Grid mapping each tile to its island ID (-1 for water) */
  islandIdGrid: Int32Array;
  /** List of tile coordinates for each island, indexed by island ID */
  islandTiles: TileCoord[][];
}

/**
 * Builds an island index from terrain data using BFS flood-fill.
 * Uses 4-neighbor adjacency (N/S/E/W) to identify connected sand components.
 * 
 * @param terrain - The world terrain data to analyze
 * @returns Island index result with island count, ID grid, and tile lists
 */
export function buildIslandIndex(terrain: WorldTerrainData): IslandIndexResult {
  const { width, height, tiles } = terrain;
  const totalTiles = width * height;
  
  // Initialize island ID grid with -1 (water/unvisited)
  const islandIdGrid = new Int32Array(totalTiles).fill(-1);
  const islandTiles: TileCoord[][] = [];
  let currentIslandId = 0;

  // 4-neighbor offsets: N, S, E, W
  const dx = [0, 0, 1, -1];
  const dy = [-1, 1, 0, 0];

  // Scan all tiles in row-major order
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const idx = y * width + x;
      
      // Skip if not sand or already assigned
      if (tiles[idx] !== TERRAIN_SAND || islandIdGrid[idx] !== -1) {
        continue;
      }

      // BFS flood-fill from this tile
      const queue: TileCoord[] = [{ x, y }];
      const currentIslandTiles: TileCoord[] = [];
      islandIdGrid[idx] = currentIslandId;

      while (queue.length > 0) {
        const current = queue.shift()!;
        currentIslandTiles.push(current);

        // Check all 4 neighbors
        for (let i = 0; i < 4; i++) {
          const nx = current.x + dx[i];
          const ny = current.y + dy[i];

          // Bounds check
          if (nx < 0 || nx >= width || ny < 0 || ny >= height) {
            continue;
          }

          const nidx = ny * width + nx;

          // Skip if not sand or already assigned
          if (tiles[nidx] !== TERRAIN_SAND || islandIdGrid[nidx] !== -1) {
            continue;
          }

          // Mark and enqueue
          islandIdGrid[nidx] = currentIslandId;
          queue.push({ x: nx, y: ny });
        }
      }

      islandTiles.push(currentIslandTiles);
      currentIslandId++;
    }
  }

  return {
    islandCount: currentIslandId,
    islandIdGrid,
    islandTiles,
  };
}

/**
 * Returns the island ID for a given tile coordinate.
 * 
 * @param tileX - X coordinate in tile space
 * @param tileY - Y coordinate in tile space
 * @param terrain - The world terrain data
 * @param islandIdGrid - The island ID grid from buildIslandIndex
 * @returns Island ID (0 to N-1) for sand tiles, -1 for water or out-of-bounds
 */
export function islandIdAt(
  tileX: number,
  tileY: number,
  terrain: WorldTerrainData,
  islandIdGrid: Int32Array
): number {
  const { width, height } = terrain;

  // Bounds check
  if (tileX < 0 || tileX >= width || tileY < 0 || tileY >= height) {
    return -1;
  }

  const idx = tileY * width + tileX;
  return islandIdGrid[idx];
}
