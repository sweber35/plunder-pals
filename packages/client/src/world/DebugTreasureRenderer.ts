import { Container, Graphics } from 'pixi.js';
import { WORLD_TILE_SIZE, worldTerrain } from '@plunder-pals/shared';

/**
 * Debug treasure location data
 */
export interface DebugTreasure {
  islandId: number;
  tileX: number;
  tileY: number;
}

/**
 * Renders debug markers for buried treasure locations.
 * Only visible when debug mode is enabled on the server.
 */
export class DebugTreasureRenderer {
  readonly container: Container;
  private markers: Graphics[] = [];
  private animationTime: number = 0;

  constructor() {
    this.container = new Container();
  }

  /**
   * Sets the treasure locations to render
   */
  setTreasures(treasures: DebugTreasure[]): void {
    // Clear existing markers
    this.markers.forEach(m => m.destroy());
    this.markers = [];

    // Create new markers
    for (const treasure of treasures) {
      const marker = new Graphics();
      this.drawMarker(marker);
      
      // Position at tile center in world coordinates
      marker.x = worldTerrain.originX + (treasure.tileX + 0.5) * WORLD_TILE_SIZE;
      marker.y = worldTerrain.originY + (treasure.tileY + 0.5) * WORLD_TILE_SIZE;
      
      this.container.addChild(marker);
      this.markers.push(marker);
    }
  }

  /**
   * Draws a treasure marker (X marks the spot)
   */
  private drawMarker(graphics: Graphics): void {
    const size = WORLD_TILE_SIZE * 0.4;
    
    // Draw X shape
    graphics.moveTo(-size, -size);
    graphics.lineTo(size, size);
    graphics.moveTo(size, -size);
    graphics.lineTo(-size, size);
    graphics.stroke({ color: 0xFF0000, width: 4 });
    
    // Draw circle around X
    graphics.circle(0, 0, size * 1.2);
    graphics.stroke({ color: 0xFF0000, width: 2 });
  }

  /**
   * Updates animation (pulsing effect)
   */
  update(dt: number): void {
    this.animationTime += dt;
    
    // Pulse scale between 0.8 and 1.2
    const pulse = 1 + 0.2 * Math.sin(this.animationTime * 4);
    
    for (const marker of this.markers) {
      marker.scale.set(pulse);
    }
  }

  /**
   * Clears all markers
   */
  clear(): void {
    this.markers.forEach(m => m.destroy());
    this.markers = [];
  }

  /**
   * Destroys the renderer
   */
  destroy(): void {
    this.clear();
    this.container.destroy();
  }
}
