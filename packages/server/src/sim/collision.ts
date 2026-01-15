import type { TilemapData, Vec2 } from '@plunder-pals/shared';
import { TILE_SIZE } from '@plunder-pals/shared';

/**
 * Server-side CollisionSystem for authoritative collision detection.
 * Mirrors the client-side implementation for consistency.
 */
export class CollisionSystem {
  private tilemap: TilemapData;

  constructor(tilemap: TilemapData) {
    this.tilemap = tilemap;
  }

  /**
   * Checks if a tile at the given tile coordinates is solid
   */
  isSolid(tileX: number, tileY: number): boolean {
    if (tileX < 0 || tileX >= this.tilemap.width || 
        tileY < 0 || tileY >= this.tilemap.height) {
      return true;
    }

    const index = tileY * this.tilemap.width + tileX;
    return this.tilemap.collision[index] === 1;
  }

  /**
   * Resolves collision for a circle at the given world position.
   */
  resolveCircle(x: number, y: number, radius: number): Vec2 {
    const minX = radius;
    const maxX = this.tilemap.width * TILE_SIZE - radius;
    const minY = radius;
    const maxY = this.tilemap.height * TILE_SIZE - radius;
    
    let resolvedX = Math.max(minX, Math.min(maxX, x));
    let resolvedY = Math.max(minY, Math.min(maxY, y));
    
    const maxIterations = 4;
    for (let i = 0; i < maxIterations; i++) {
      const correction = this.computeCollisionCorrection(resolvedX, resolvedY, radius);
      
      if (correction.x === 0 && correction.y === 0) {
        break;
      }
      
      resolvedX += correction.x;
      resolvedY += correction.y;
      
      resolvedX = Math.max(minX, Math.min(maxX, resolvedX));
      resolvedY = Math.max(minY, Math.min(maxY, resolvedY));
    }

    return { x: resolvedX, y: resolvedY };
  }

  private computeCollisionCorrection(x: number, y: number, radius: number): Vec2 {
    const minTileX = Math.max(0, Math.floor((x - radius) / TILE_SIZE));
    const maxTileX = Math.min(this.tilemap.width - 1, Math.floor((x + radius) / TILE_SIZE));
    const minTileY = Math.max(0, Math.floor((y - radius) / TILE_SIZE));
    const maxTileY = Math.min(this.tilemap.height - 1, Math.floor((y + radius) / TILE_SIZE));

    let maxPenetration = 0;
    let correctionX = 0;
    let correctionY = 0;

    for (let ty = minTileY; ty <= maxTileY; ty++) {
      for (let tx = minTileX; tx <= maxTileX; tx++) {
        const index = ty * this.tilemap.width + tx;
        if (this.tilemap.collision[index] !== 1) continue;

        const tileLeft = tx * TILE_SIZE;
        const tileRight = tileLeft + TILE_SIZE;
        const tileTop = ty * TILE_SIZE;
        const tileBottom = tileTop + TILE_SIZE;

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

  setTilemap(tilemap: TilemapData): void {
    this.tilemap = tilemap;
  }

  getTilemap(): TilemapData {
    return this.tilemap;
  }
}
