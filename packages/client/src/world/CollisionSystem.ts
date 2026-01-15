import type { TilemapData, Vec2 } from '@plunder-pals/shared';
import { TILE_SIZE } from '@plunder-pals/shared';

/**
 * CollisionSystem handles circle vs tile collision detection and resolution.
 * 
 * Uses axis-separable resolution: resolves X axis first, then Y axis.
 * This prevents corner-cutting and provides stable collision response.
 */
export class CollisionSystem {
  private tilemap: TilemapData;

  constructor(tilemap: TilemapData) {
    this.tilemap = tilemap;
  }

  /**
   * Checks if a tile at the given tile coordinates is solid
   * @param tileX - Tile X coordinate (not world coordinates)
   * @param tileY - Tile Y coordinate (not world coordinates)
   * @returns true if the tile is solid or out of bounds
   */
  isSolid(tileX: number, tileY: number): boolean {
    // Out of bounds is considered solid
    if (tileX < 0 || tileX >= this.tilemap.width || 
        tileY < 0 || tileY >= this.tilemap.height) {
      return true;
    }

    const index = tileY * this.tilemap.width + tileX;
    return this.tilemap.collision[index] === 1;
  }

  /**
   * Resolves collision for a circle at the given world position.
   * Uses axis-separable resolution (X then Y) for stable collision response.
   * 
   * @param x - Circle center X in world coordinates
   * @param y - Circle center Y in world coordinates
   * @param radius - Circle radius
   * @returns Resolved position that doesn't overlap solid tiles
   */
  resolveCircle(x: number, y: number, radius: number): Vec2 {
    // First resolve X axis
    let resolvedX = this.resolveAxis(x, y, radius, 'x');
    
    // Then resolve Y axis using the X-resolved position
    let resolvedY = this.resolveAxis(resolvedX, y, radius, 'y');

    return { x: resolvedX, y: resolvedY };
  }

  /**
   * Resolves collision along a single axis
   */
  private resolveAxis(
    x: number, 
    y: number, 
    radius: number, 
    axis: 'x' | 'y'
  ): number {
    // Get the range of tiles the circle might overlap
    const minTileX = Math.floor((x - radius) / TILE_SIZE);
    const maxTileX = Math.floor((x + radius) / TILE_SIZE);
    const minTileY = Math.floor((y - radius) / TILE_SIZE);
    const maxTileY = Math.floor((y + radius) / TILE_SIZE);

    let resolved = axis === 'x' ? x : y;

    // Check all potentially overlapping tiles
    for (let ty = minTileY; ty <= maxTileY; ty++) {
      for (let tx = minTileX; tx <= maxTileX; tx++) {
        if (!this.isSolid(tx, ty)) continue;

        // Get tile bounds in world coordinates
        const tileLeft = tx * TILE_SIZE;
        const tileRight = tileLeft + TILE_SIZE;
        const tileTop = ty * TILE_SIZE;
        const tileBottom = tileTop + TILE_SIZE;

        // Check if circle overlaps this tile
        if (axis === 'x') {
          // For X-axis resolution, check if we're vertically aligned with the tile
          if (y + radius > tileTop && y - radius < tileBottom) {
            // Check horizontal overlap
            if (x + radius > tileLeft && x - radius < tileRight) {
              // Determine push direction based on circle center relative to tile center
              const tileCenterX = tileLeft + TILE_SIZE / 2;
              if (x < tileCenterX) {
                // Push left
                resolved = Math.min(resolved, tileLeft - radius);
              } else {
                // Push right
                resolved = Math.max(resolved, tileRight + radius);
              }
            }
          }
        } else {
          // For Y-axis resolution, check if we're horizontally aligned with the tile
          if (x + radius > tileLeft && x - radius < tileRight) {
            // Check vertical overlap
            if (y + radius > tileTop && y - radius < tileBottom) {
              // Determine push direction based on circle center relative to tile center
              const tileCenterY = tileTop + TILE_SIZE / 2;
              if (y < tileCenterY) {
                // Push up
                resolved = Math.min(resolved, tileTop - radius);
              } else {
                // Push down
                resolved = Math.max(resolved, tileBottom + radius);
              }
            }
          }
        }
      }
    }

    return resolved;
  }

  /**
   * Checks if a circle at the given position overlaps any solid tiles
   * @param x - Circle center X in world coordinates
   * @param y - Circle center Y in world coordinates
   * @param radius - Circle radius
   * @returns true if the circle overlaps any solid tile
   */
  checkOverlap(x: number, y: number, radius: number): boolean {
    const minTileX = Math.floor((x - radius) / TILE_SIZE);
    const maxTileX = Math.floor((x + radius) / TILE_SIZE);
    const minTileY = Math.floor((y - radius) / TILE_SIZE);
    const maxTileY = Math.floor((y + radius) / TILE_SIZE);

    for (let ty = minTileY; ty <= maxTileY; ty++) {
      for (let tx = minTileX; tx <= maxTileX; tx++) {
        if (!this.isSolid(tx, ty)) continue;

        // Get tile bounds
        const tileLeft = tx * TILE_SIZE;
        const tileRight = tileLeft + TILE_SIZE;
        const tileTop = ty * TILE_SIZE;
        const tileBottom = tileTop + TILE_SIZE;

        // Find closest point on tile to circle center
        const closestX = Math.max(tileLeft, Math.min(x, tileRight));
        const closestY = Math.max(tileTop, Math.min(y, tileBottom));

        // Check if closest point is within circle radius
        const dx = x - closestX;
        const dy = y - closestY;
        const distSq = dx * dx + dy * dy;

        if (distSq < radius * radius) {
          return true;
        }
      }
    }

    return false;
  }

  /**
   * Updates the tilemap data (useful if the world changes)
   */
  setTilemap(tilemap: TilemapData): void {
    this.tilemap = tilemap;
  }

  /**
   * Returns the current tilemap data
   */
  getTilemap(): TilemapData {
    return this.tilemap;
  }
}
