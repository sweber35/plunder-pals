import { describe, it, expect } from 'vitest';
import * as fc from 'fast-check';
import { CollisionSystem } from '../CollisionSystem';
import { TILE_SIZE, PLAYER_RADIUS } from '@plunder-pals/shared';
import type { TilemapData } from '@plunder-pals/shared';

/**
 * Feature: pirate-crew-mvp, Property 13: Collision Resolution Correctness
 * 
 * For any player position that overlaps a solid tile, the collision system
 * SHALL return a resolved position where the player circle (PLAYER_RADIUS)
 * does not overlap any solid tile.
 * 
 * Validates: Requirements 5.1, 5.2, 5.3
 */

// Helper to create a tilemap with specified solid tiles
function createTilemap(
  width: number,
  height: number,
  solidTiles: Array<{ x: number; y: number }>
): TilemapData {
  const terrain = new Array(width * height).fill(0);
  const collision = new Array(width * height).fill(0);
  
  for (const tile of solidTiles) {
    if (tile.x >= 0 && tile.x < width && tile.y >= 0 && tile.y < height) {
      const index = tile.y * width + tile.x;
      collision[index] = 1;
      terrain[index] = 1;
    }
  }
  
  return { width, height, terrain, collision };
}

// Helper to check if a circle overlaps any solid tile within the tilemap bounds
// This matches the CollisionSystem's behavior of treating out-of-bounds as solid
// but only checking tiles within the tilemap for collision resolution
function circleOverlapsSolidTileInBounds(
  x: number,
  y: number,
  radius: number,
  tilemap: TilemapData
): boolean {
  // Check if position is within valid bounds (player must stay inside tilemap)
  const minX = radius;
  const maxX = tilemap.width * TILE_SIZE - radius;
  const minY = radius;
  const maxY = tilemap.height * TILE_SIZE - radius;
  
  // If position is outside valid bounds, it's overlapping the boundary
  if (x < minX || x > maxX || y < minY || y > maxY) {
    return true;
  }

  // Check tiles within the tilemap
  const minTileX = Math.max(0, Math.floor((x - radius) / TILE_SIZE));
  const maxTileX = Math.min(tilemap.width - 1, Math.floor((x + radius) / TILE_SIZE));
  const minTileY = Math.max(0, Math.floor((y - radius) / TILE_SIZE));
  const maxTileY = Math.min(tilemap.height - 1, Math.floor((y + radius) / TILE_SIZE));

  for (let ty = minTileY; ty <= maxTileY; ty++) {
    for (let tx = minTileX; tx <= maxTileX; tx++) {
      const index = ty * tilemap.width + tx;
      if (tilemap.collision[index] !== 1) continue;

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

describe('CollisionSystem', () => {
  describe('Property 13: Collision Resolution Correctness', () => {
    /**
     * Property 13: Collision Resolution Correctness
     * 
     * For any player position that overlaps a solid tile, the collision system
     * SHALL return a resolved position where the player circle (PLAYER_RADIUS)
     * does not overlap any solid tile.
     * 
     * Validates: Requirements 5.1, 5.2, 5.3
     */
    it('resolved position does not overlap solid tiles', () => {
      fc.assert(
        fc.property(
          // Generate tilemap dimensions (must be large enough to have valid positions)
          fc.integer({ min: 5, max: 10 }),
          fc.integer({ min: 5, max: 10 }),
          // Generate number of solid tiles (leave some empty for valid positions)
          fc.integer({ min: 1, max: 3 }),
          // Generate player position (in world coordinates, within tilemap)
          fc.float({ min: 0, max: 320, noNaN: true }),
          fc.float({ min: 0, max: 320, noNaN: true }),
          // Generate radius (reasonable size)
          fc.float({ min: 4, max: PLAYER_RADIUS, noNaN: true }),
          (width, height, numSolid, playerX, playerY, radius) => {
            // Clamp player position to be within tilemap world bounds
            const clampedX = Math.min(playerX, width * TILE_SIZE);
            const clampedY = Math.min(playerY, height * TILE_SIZE);
            
            // Generate solid tiles in the interior (not on edges) to ensure valid positions exist
            const solidTiles: Array<{ x: number; y: number }> = [];
            for (let i = 0; i < numSolid; i++) {
              // Place solid tiles away from edges
              const tx = 1 + (Math.floor(clampedX / TILE_SIZE + i) % Math.max(1, width - 2));
              const ty = 1 + (Math.floor(clampedY / TILE_SIZE + i) % Math.max(1, height - 2));
              solidTiles.push({ x: tx, y: ty });
            }

            const tilemap = createTilemap(width, height, solidTiles);
            const collisionSystem = new CollisionSystem(tilemap);

            // Resolve the position
            const resolved = collisionSystem.resolveCircle(clampedX, clampedY, radius);

            // The resolved position should not overlap any solid tiles
            const stillOverlaps = circleOverlapsSolidTileInBounds(
              resolved.x,
              resolved.y,
              radius,
              tilemap
            );

            expect(stillOverlaps).toBe(false);
          }
        ),
        { numRuns: 100 }
      );
    });

    /**
     * Additional property: Resolution should not move the player if there's no collision
     */
    it('does not move player when no collision exists', () => {
      fc.assert(
        fc.property(
          // Generate tilemap with no solid tiles in the center
          fc.integer({ min: 5, max: 10 }),
          fc.integer({ min: 5, max: 10 }),
          (width, height) => {
            // Create tilemap with solid border only
            const solidTiles: Array<{ x: number; y: number }> = [];
            for (let x = 0; x < width; x++) {
              solidTiles.push({ x, y: 0 });
              solidTiles.push({ x, y: height - 1 });
            }
            for (let y = 1; y < height - 1; y++) {
              solidTiles.push({ x: 0, y });
              solidTiles.push({ x: width - 1, y });
            }

            const tilemap = createTilemap(width, height, solidTiles);
            const collisionSystem = new CollisionSystem(tilemap);

            // Place player in the center (safe area)
            const centerX = (width / 2) * TILE_SIZE;
            const centerY = (height / 2) * TILE_SIZE;
            const radius = PLAYER_RADIUS;

            // Verify player is not overlapping before resolution
            const initialOverlap = circleOverlapsSolidTileInBounds(centerX, centerY, radius, tilemap);
            
            if (!initialOverlap) {
              const resolved = collisionSystem.resolveCircle(centerX, centerY, radius);
              
              // Position should remain unchanged (within floating point tolerance)
              expect(resolved.x).toBeCloseTo(centerX, 5);
              expect(resolved.y).toBeCloseTo(centerY, 5);
            }
          }
        ),
        { numRuns: 100 }
      );
    });
  });
});
