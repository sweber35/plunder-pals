import { Container, Graphics } from 'pixi.js';
import type { WorldTerrainData } from '@plunder-pals/shared';
import { TERRAIN_SAND, WORLD_TILE_SIZE } from '@plunder-pals/shared';

/**
 * WorldTerrainRenderer renders world terrain tiles (islands, landmasses) in world space.
 * 
 * Terrain is rendered using Graphics primitives. Water tiles (type 0) are not drawn,
 * allowing the ocean to show through. Sand tiles (type 1) are rendered with a sand color.
 */
export class WorldTerrainRenderer {
  readonly container: Container;
  private terrainGraphics: Graphics;
  private terrain: WorldTerrainData;

  // Sand/beach color
  private static readonly SAND_COLOR = 0xC2B280;
  // Darker sand for variation
  private static readonly SAND_DARK_COLOR = 0xA89968;

  constructor(terrain: WorldTerrainData) {
    this.terrain = terrain;
    this.container = new Container();
    this.terrainGraphics = new Graphics();
    this.container.addChild(this.terrainGraphics);
    
    this.renderTerrain();
  }

  /**
   * Renders all terrain tiles
   */
  private renderTerrain(): void {
    this.terrainGraphics.clear();

    const { width, height, tiles, originX, originY } = this.terrain;

    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const tileIndex = y * width + x;
        const tileType = tiles[tileIndex];
        
        // Skip water tiles (type 0) - they're transparent
        if (tileType !== TERRAIN_SAND) continue;
        
        // Calculate world position
        const worldX = originX + x * WORLD_TILE_SIZE;
        const worldY = originY + y * WORLD_TILE_SIZE;

        // Draw sand tile with slight color variation based on position
        const useVariation = (x + y) % 3 === 0;
        const color = useVariation ? WorldTerrainRenderer.SAND_DARK_COLOR : WorldTerrainRenderer.SAND_COLOR;

        this.terrainGraphics.rect(worldX, worldY, WORLD_TILE_SIZE, WORLD_TILE_SIZE);
        this.terrainGraphics.fill({ color });

        // Add some texture/detail to sand tiles
        this.drawSandDetails(worldX, worldY, x, y);
      }
    }
  }

  /**
   * Draws subtle details on sand tiles for visual interest
   */
  private drawSandDetails(worldX: number, worldY: number, tileX: number, tileY: number): void {
    // Add small dots/pebbles based on tile position for deterministic variation
    const seed = tileX * 31 + tileY * 17;
    
    this.terrainGraphics.fill({ color: 0x9A8A60, alpha: 0.3 });
    
    // Draw a few small circles as pebbles/texture
    const numDots = (seed % 3) + 1;
    for (let i = 0; i < numDots; i++) {
      const dotX = worldX + ((seed * (i + 1) * 7) % 24) + 4;
      const dotY = worldY + ((seed * (i + 1) * 11) % 24) + 4;
      const radius = ((seed * (i + 1)) % 2) + 1;
      this.terrainGraphics.circle(dotX, dotY, radius);
    }
    this.terrainGraphics.fill();
  }

  /**
   * Destroys the renderer and cleans up resources
   */
  destroy(): void {
    this.terrainGraphics.destroy();
    this.container.destroy();
  }
}
