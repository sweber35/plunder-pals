import type { TilemapData, Vec2 } from '@plunder-pals/shared';
import { TILE_SIZE } from '@plunder-pals/shared';

/**
 * CollisionSystem handles circle vs tile collision detection and resolution.
 * 
 * Uses closest-point collision detection with minimum penetration resolution
 * for smooth movement along diagonal walls.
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
   * Uses iterative closest-point resolution for smooth diagonal wall sliding.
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
    
    // Iterate resolution to handle multiple overlapping tiles
    const maxIterations = 4;
    for (let i = 0; i < maxIterations; i++) {
      const correction = this.computeCollisionCorrection(resolvedX, resolvedY, radius);
      
      if (correction.x === 0 && correction.y === 0) {
        break; // No collision, we're done
      }
      
      resolvedX += correction.x;
      resolvedY += correction.y;
      
      // Clamp to bounds
      resolvedX = Math.max(minX, Math.min(maxX, resolvedX));
      resolvedY = Math.max(minY, Math.min(maxY, resolvedY));
    }

    return { x: resolvedX, y: resolvedY };
  }

  /**
   * Computes the correction vector to resolve collision with the deepest penetrating tile.
   * Uses closest-point on AABB to circle center for accurate collision detection.
   */
  private computeCollisionCorrection(x: number, y: number, radius: number): Vec2 {
    // Get the range of tiles the circle might overlap (clamped to valid range)
    const minTileX = Math.max(0, Math.floor((x - radius) / TILE_SIZE));
    const maxTileX = Math.min(this.tilemap.width - 1, Math.floor((x + radius) / TILE_SIZE));
    const minTileY = Math.max(0, Math.floor((y - radius) / TILE_SIZE));
    const maxTileY = Math.min(this.tilemap.height - 1, Math.floor((y + radius) / TILE_SIZE));

    let maxPenetration = 0;
    let correctionX = 0;
    let correctionY = 0;

    // Find the tile with deepest penetration
    for (let ty = minTileY; ty <= maxTileY; ty++) {
      for (let tx = minTileX; tx <= maxTileX; tx++) {
        const index = ty * this.tilemap.width + tx;
        if (this.tilemap.collision[index] !== 1) continue;

        // Get tile bounds in world coordinates
        const tileLeft = tx * TILE_SIZE;
        const tileRight = tileLeft + TILE_SIZE;
        const tileTop = ty * TILE_SIZE;
        const tileBottom = tileTop + TILE_SIZE;

        // Find closest point on tile AABB to circle center
        const closestX = Math.max(tileLeft, Math.min(x, tileRight));
        const closestY = Math.max(tileTop, Math.min(y, tileBottom));

        // Vector from closest point to circle center
        const dx = x - closestX;
        const dy = y - closestY;
        const distSq = dx * dx + dy * dy;

        // Check if circle overlaps this tile
        if (distSq < radius * radius && distSq > 0.0001) {
          const dist = Math.sqrt(distSq);
          const penetration = radius - dist;

          if (penetration > maxPenetration) {
            maxPenetration = penetration;
            // Push circle away from closest point
            correctionX = (dx / dist) * penetration;
            correctionY = (dy / dist) * penetration;
          }
        } else if (distSq <= 0.0001) {
          // Circle center is inside the tile - use axis-aligned push
          // Find minimum penetration axis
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
              correctionX = penLeft < penRight ? -penetration : penetration;
              correctionY = 0;
            }
          } else {
            const penetration = minPenY;
            if (penetration > maxPenetration) {
              maxPenetration = penetration;
              correctionX = 0;
              correctionY = penTop < penBottom ? -penetration : penetration;
            }
          }
        }
      }
    }

    return { x: correctionX, y: correctionY };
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
