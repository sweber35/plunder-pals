import { Container, Graphics } from 'pixi.js';
import type { TilemapData } from '@plunder-pals/shared';
import { TILE_SIZE } from '@plunder-pals/shared';

/**
 * TilemapRenderer renders a tile-based map using PixiJS Graphics.
 * 
 * This implementation uses Graphics primitives for rendering tiles.
 * For production, this could be upgraded to use @pixi/tilemap CompositeTilemap
 * for better performance with large maps.
 */
export class TilemapRenderer {
  private container: Container;
  private terrainGraphics: Graphics;
  private debugGraphics: Graphics | null = null;
  private tilemapData: TilemapData;

  // Tile colors for different terrain types
  // Tile 0 is transparent (not drawn) to show world layer behind
  private static readonly TILE_COLORS: Record<number, number> = {
    1: 0x8B4513, // Wood deck - saddle brown
  };

  constructor(tilemapData: TilemapData) {
    this.tilemapData = tilemapData;
    this.container = new Container();
    this.terrainGraphics = new Graphics();
    this.container.addChild(this.terrainGraphics);
    
    this.renderTerrain();
  }

  /**
   * Returns the container holding all tilemap graphics
   */
  getContainer(): Container {
    return this.container;
  }

  /**
   * Renders the terrain layer from TilemapData
   */
  private renderTerrain(): void {
    this.terrainGraphics.clear();

    const { width, height, terrain } = this.tilemapData;

    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const tileIndex = y * width + x;
        const tileId = terrain[tileIndex];
        
        // Skip tile 0 (transparent/empty) to show world layer behind
        if (tileId === 0) continue;
        
        const color = TilemapRenderer.TILE_COLORS[tileId] ?? 0x333333;

        const px = x * TILE_SIZE;
        const py = y * TILE_SIZE;

        // Draw tile background
        this.terrainGraphics.rect(px, py, TILE_SIZE, TILE_SIZE);
        this.terrainGraphics.fill({ color });

        // Add wood plank lines for deck tiles
        if (tileId === 1) {
          this.drawWoodPlanks(px, py);
        }
      }
    }
  }

  /**
   * Draws wood plank details on a deck tile
   */
  private drawWoodPlanks(px: number, py: number): void {
    this.terrainGraphics.stroke({ color: 0x654321, width: 1 });
    
    // Horizontal plank lines
    const plankHeight = TILE_SIZE / 4;
    for (let i = 1; i < 4; i++) {
      const lineY = py + i * plankHeight;
      this.terrainGraphics.moveTo(px, lineY);
      this.terrainGraphics.lineTo(px + TILE_SIZE, lineY);
    }
    this.terrainGraphics.stroke();
  }

  /**
   * Enables or disables debug collision overlay
   */
  setDebugMode(enabled: boolean): void {
    if (enabled) {
      if (!this.debugGraphics) {
        this.debugGraphics = new Graphics();
        this.container.addChild(this.debugGraphics);
      }
      this.renderDebugCollision();
    } else if (this.debugGraphics) {
      this.container.removeChild(this.debugGraphics);
      this.debugGraphics.destroy();
      this.debugGraphics = null;
    }
  }

  /**
   * Renders debug collision overlay showing solid tiles
   */
  renderDebugCollision(): void {
    if (!this.debugGraphics) return;
    
    this.debugGraphics.clear();

    const { width, height, collision } = this.tilemapData;

    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const tileIndex = y * width + x;
        const isSolid = collision[tileIndex] === 1;

        if (isSolid) {
          const px = x * TILE_SIZE;
          const py = y * TILE_SIZE;

          // Draw semi-transparent red overlay for solid tiles
          this.debugGraphics.rect(px, py, TILE_SIZE, TILE_SIZE);
          this.debugGraphics.fill({ color: 0xFF0000, alpha: 0.3 });
          
          // Draw X pattern to indicate collision
          this.debugGraphics.stroke({ color: 0xFF0000, width: 2, alpha: 0.5 });
          this.debugGraphics.moveTo(px + 4, py + 4);
          this.debugGraphics.lineTo(px + TILE_SIZE - 4, py + TILE_SIZE - 4);
          this.debugGraphics.moveTo(px + TILE_SIZE - 4, py + 4);
          this.debugGraphics.lineTo(px + 4, py + TILE_SIZE - 4);
          this.debugGraphics.stroke();
        }
      }
    }
  }

  /**
   * Returns the tilemap data
   */
  getTilemapData(): TilemapData {
    return this.tilemapData;
  }

  /**
   * Cleans up resources
   */
  destroy(): void {
    this.terrainGraphics.destroy();
    if (this.debugGraphics) {
      this.debugGraphics.destroy();
    }
    this.container.destroy();
  }
}
