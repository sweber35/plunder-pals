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
   * Iterates until position is stable to handle edge cases.
   * 
   * @param x - Circle center X in world coordinates
   * @param y - Circle center Y in world coordinates
   * @param radius - Circle radius
   * @returns Resolved position that doesn't overlap solid tiles
   */
  resolveCircle(x: number, y: number, radius: number): Vec2 {
    // Clamp initial position to valid bounds (within tilemap + radius margin)
    const minX = radius;
    const maxX = this.tilemap.width * TILE_SIZE - radius;
    const minY = radius;
    const maxY = this.tilemap.height * TILE_SIZE - radius;
    
    let resolvedX = Math.max(minX, Math.min(maxX, x));
    let resolvedY = Math.max(minY, Math.min(maxY, y));
    
    // Iterate resolution to handle complex cases (max 10 iterations)
    const maxIterations = 10;
    for (let i = 0; i < maxIterations; i++) {
      const prevX = resolvedX;
      const prevY = resolvedY;
      
      // Resolve X axis
      resolvedX = this.resolveAxis(resolvedX, resolvedY, radius, 'x');
      // Clamp to bounds
      resolvedX = Math.max(minX, Math.min(maxX, resolvedX));
      
      // Resolve Y axis using the X-resolved position
      resolvedY = this.resolveAxis(resolvedX, resolvedY, radius, 'y');
      // Clamp to bounds
      resolvedY = Math.max(minY, Math.min(maxY, resolvedY));
      
      // Check if position stabilized
      const dx = resolvedX - prevX;
      const dy = resolvedY - prevY;
      if (dx * dx + dy * dy < 0.001) {
        break;
      }
    }

    return { x: resolvedX, y: resolvedY };
  }

  /**
   * Resolves collision along a single axis, only considering tiles within bounds
   */
  private resolveAxis(
    x: number, 
    y: number, 
    radius: number, 
    axis: 'x' | 'y'
  ): number {
    // Get the range of tiles the circle might overlap (clamped to valid range)
    const minTileX = Math.max(0, Math.floor((x - radius) / TILE_SIZE));
    const maxTileX = Math.min(this.tilemap.width - 1, Math.floor((x + radius) / TILE_SIZE));
    const minTileY = Math.max(0, Math.floor((y - radius) / TILE_SIZE));
    const maxTileY = Math.min(this.tilemap.height - 1, Math.floor((y + radius) / TILE_SIZE));

    let resolved = axis === 'x' ? x : y;

    // Check all potentially overlapping tiles (only within bounds)
    for (let ty = minTileY; ty <= maxTileY; ty++) {
      for (let tx = minTileX; tx <= maxTileX; tx++) {
        // Only check tiles within the tilemap (isSolid handles out of bounds)
        const index = ty * this.tilemap.width + tx;
        if (this.tilemap.collision[index] !== 1) continue;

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
