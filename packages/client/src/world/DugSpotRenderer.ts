import { Container, Graphics } from 'pixi.js';
import { WORLD_TILE_SIZE, worldTerrain } from '@plunder-pals/shared';

/**
 * Renders visual indicators for dug spots on the terrain.
 */
export class DugSpotRenderer {
  readonly container: Container;
  private markers: Map<string, Graphics> = new Map();

  constructor() {
    this.container = new Container();
  }

  /**
   * Adds a dug spot marker at the given tile coordinates
   */
  addSpot(tileX: number, tileY: number): void {
    const key = `${tileX},${tileY}`;
    if (this.markers.has(key)) return;

    const marker = new Graphics();
    
    // Draw a hole/crater effect
    const size = WORLD_TILE_SIZE * 0.35;
    
    // Outer ring (darker)
    marker.circle(0, 0, size);
    marker.fill({ color: 0x8B4513, alpha: 0.6 }); // Brown
    
    // Inner darker area
    marker.circle(0, 0, size * 0.6);
    marker.fill({ color: 0x5D3A1A, alpha: 0.7 }); // Darker brown
    
    // Position at tile center in world coordinates
    marker.x = worldTerrain.originX + (tileX + 0.5) * WORLD_TILE_SIZE;
    marker.y = worldTerrain.originY + (tileY + 0.5) * WORLD_TILE_SIZE;
    
    this.container.addChild(marker);
    this.markers.set(key, marker);
  }

  /**
   * Clears all markers
   */
  clear(): void {
    this.markers.forEach(m => m.destroy());
    this.markers.clear();
  }

  /**
   * Destroys the renderer
   */
  destroy(): void {
    this.clear();
    this.container.destroy();
  }
}
