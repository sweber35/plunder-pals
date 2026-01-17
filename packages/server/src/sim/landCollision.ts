import type { Vec2, WorldTerrainData } from '@plunder-pals/shared';
import { WORLD_TILE_SIZE, TERRAIN_WATER } from '@plunder-pals/shared';

/**
 * LandCollisionSystem handles collision detection for players walking on land.
 * Water tiles are solid (blocking), land tiles are passable.
 * This is the inverse of ship terrain collision.
 */
export class LandCollisionSystem {
  private terrain: WorldTerrainData;

  constructor(terrain: WorldTerrainData) {
    this.terrain = terrain;
  }

  /**
   * Checks if a tile at the given tile coordinates is solid (water).
   * Out-of-bounds tiles are treated as solid (water).
   */
  isSolid(tileX: number, tileY: number): boolean {
    if (tileX < 0 || tileX >= this.terrain.width ||
        tileY < 0 || tileY >= this.terrain.height) {
      return true; // Out of bounds = water = solid
    }

    const index = tileY * this.terrain.width + tileX;
    return this.terrain.tiles[index] === TERRAIN_WATER;
  }

  /**
   * Converts world coordinates to tile coordinates.
   */
  worldToTile(worldX: number, worldY: number): { tileX: number; tileY: number } {
    const tileX = Math.floor((worldX - this.terrain.originX) / WORLD_TILE_SIZE);
    const tileY = Math.floor((worldY - this.terrain.originY) / WORLD_TILE_SIZE);
    return { tileX, tileY };
  }

  /**
   * Converts tile coordinates to world coordinates (tile center).
   */
  tileToWorld(tileX: number, tileY: number): Vec2 {
    return {
      x: this.terrain.originX + tileX * WORLD_TILE_SIZE + WORLD_TILE_SIZE / 2,
      y: this.terrain.originY + tileY * WORLD_TILE_SIZE + WORLD_TILE_SIZE / 2,
    };
  }

  /**
   * Resolves collision for a circle at the given world position.
   * Pushes the circle out of any water tiles it overlaps.
   */
  resolveCircle(x: number, y: number, radius: number): Vec2 {
    let resolvedX = x;
    let resolvedY = y;

    const maxIterations = 4;
    for (let i = 0; i < maxIterations; i++) {
      const correction = this.computeCollisionCorrection(resolvedX, resolvedY, radius);

      if (correction.x === 0 && correction.y === 0) {
        break;
      }

      resolvedX += correction.x;
      resolvedY += correction.y;
    }

    return { x: resolvedX, y: resolvedY };
  }

  /**
   * Computes the collision correction vector for a circle at the given position.
   */
  private computeCollisionCorrection(x: number, y: number, radius: number): Vec2 {
    // Convert to tile space for scanning
    const { tileX: centerTileX, tileY: centerTileY } = this.worldToTile(x, y);
    
    // Scan tiles within radius
    const tileRadius = Math.ceil(radius / WORLD_TILE_SIZE) + 1;
    const minTileX = centerTileX - tileRadius;
    const maxTileX = centerTileX + tileRadius;
    const minTileY = centerTileY - tileRadius;
    const maxTileY = centerTileY + tileRadius;

    let maxPenetration = 0;
    let correctionX = 0;
    let correctionY = 0;

    for (let ty = minTileY; ty <= maxTileY; ty++) {
      for (let tx = minTileX; tx <= maxTileX; tx++) {
        if (!this.isSolid(tx, ty)) continue;

        // Get tile bounds in world space
        const tileLeft = this.terrain.originX + tx * WORLD_TILE_SIZE;
        const tileRight = tileLeft + WORLD_TILE_SIZE;
        const tileTop = this.terrain.originY + ty * WORLD_TILE_SIZE;
        const tileBottom = tileTop + WORLD_TILE_SIZE;

        // Find closest point on tile to circle center
        const closestX = Math.max(tileLeft, Math.min(x, tileRight));
        const closestY = Math.max(tileTop, Math.min(y, tileBottom));

        const dx = x - closestX;
        const dy = y - closestY;
        const distSq = dx * dx + dy * dy;

        if (distSq < radius * radius && distSq > 0.0001) {
          const dist = Math.sqrt(distSq);
          const penetration = radius - dist;

          if (penetration > maxPenetration) {
            maxPenetration = penetration;
            correctionX = (dx / dist) * penetration;
            correctionY = (dy / dist) * penetration;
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
   * Checks if a world position is on valid land (not water).
   */
  isOnLand(worldX: number, worldY: number): boolean {
    const { tileX, tileY } = this.worldToTile(worldX, worldY);
    return !this.isSolid(tileX, tileY);
  }
}
