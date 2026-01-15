import { Container, Graphics } from 'pixi.js';
import type { POI } from '@plunder-pals/shared';

/**
 * POIRenderer renders Point of Interest markers on the ship deck.
 * Each POI is rendered as a colored circle/shape based on its kind.
 */
export class POIRenderer {
  private container: Container;
  private poiGraphics: Map<string, Graphics> = new Map();
  private pois: POI[];

  // Colors for different POI types
  private static readonly POI_COLORS: Record<POI['kind'], number> = {
    wheel: 0xFFD700,   // Gold for ship wheel
    cannon: 0x2C3E50,  // Dark gray for cannons
    other: 0x9B59B6,   // Purple for other POIs
  };



  constructor(pois: POI[]) {
    this.pois = pois;
    this.container = new Container();
    this.renderPOIs();
  }

  /**
   * Returns the container holding all POI graphics
   */
  getContainer(): Container {
    return this.container;
  }

  /**
   * Renders all POI markers
   */
  private renderPOIs(): void {
    for (const poi of this.pois) {
      const graphics = this.createPOIGraphics(poi);
      this.poiGraphics.set(poi.id, graphics);
      this.container.addChild(graphics);
    }
  }

  /**
   * Creates graphics for a single POI
   */
  private createPOIGraphics(poi: POI): Graphics {
    const graphics = new Graphics();
    const color = POIRenderer.POI_COLORS[poi.kind];

    // Draw outer glow/highlight circle
    graphics.circle(poi.x, poi.y, poi.radius + 4);
    graphics.fill({ color: 0xFFFFFF, alpha: 0.3 });

    // Draw main POI circle
    graphics.circle(poi.x, poi.y, poi.radius);
    graphics.fill({ color, alpha: 0.8 });

    // Draw border
    graphics.circle(poi.x, poi.y, poi.radius);
    graphics.stroke({ color: 0xFFFFFF, width: 2, alpha: 0.6 });

    // Draw inner icon based on POI kind
    this.drawPOIIcon(graphics, poi);

    return graphics;
  }

  /**
   * Draws an icon inside the POI circle
   */
  private drawPOIIcon(graphics: Graphics, poi: POI): void {
    switch (poi.kind) {
      case 'wheel':
        this.drawWheelIcon(graphics, poi);
        break;
      case 'cannon':
        this.drawCannonIcon(graphics, poi);
        break;
      default:
        this.drawDefaultIcon(graphics, poi);
    }
  }

  /**
   * Draws a ship wheel icon
   */
  private drawWheelIcon(graphics: Graphics, poi: POI): void {
    const { x, y, radius } = poi;
    const innerRadius = radius * 0.3;
    const spokeLength = radius * 0.7;

    // Draw center hub
    graphics.circle(x, y, innerRadius);
    graphics.fill({ color: 0x8B4513 });

    // Draw spokes
    graphics.stroke({ color: 0x8B4513, width: 3 });
    for (let i = 0; i < 8; i++) {
      const angle = (i * Math.PI * 2) / 8;
      const startX = x + Math.cos(angle) * innerRadius;
      const startY = y + Math.sin(angle) * innerRadius;
      const endX = x + Math.cos(angle) * spokeLength;
      const endY = y + Math.sin(angle) * spokeLength;
      
      graphics.moveTo(startX, startY);
      graphics.lineTo(endX, endY);
    }
    graphics.stroke();
  }

  /**
   * Draws a cannon icon
   */
  private drawCannonIcon(graphics: Graphics, poi: POI): void {
    const { x, y, radius } = poi;
    const barrelWidth = radius * 0.4;
    const barrelLength = radius * 0.8;

    // Draw cannon barrel (pointing outward from ship center)
    graphics.roundRect(
      x - barrelWidth / 2,
      y - barrelLength / 2,
      barrelWidth,
      barrelLength,
      2
    );
    graphics.fill({ color: 0x1a1a1a });

    // Draw cannon ball indicator
    graphics.circle(x, y, radius * 0.2);
    graphics.fill({ color: 0x333333 });
  }

  /**
   * Draws a default star icon
   */
  private drawDefaultIcon(graphics: Graphics, poi: POI): void {
    const { x, y, radius } = poi;
    const innerRadius = radius * 0.4;
    const outerRadius = radius * 0.7;
    const points = 5;

    graphics.stroke({ color: 0xFFFFFF, width: 2 });
    
    for (let i = 0; i < points * 2; i++) {
      const r = i % 2 === 0 ? outerRadius : innerRadius;
      const angle = (i * Math.PI) / points - Math.PI / 2;
      const px = x + Math.cos(angle) * r;
      const py = y + Math.sin(angle) * r;
      
      if (i === 0) {
        graphics.moveTo(px, py);
      } else {
        graphics.lineTo(px, py);
      }
    }
    graphics.closePath();
    graphics.stroke();
  }

  /**
   * Returns the POI at the given world coordinates, if any
   */
  getPOIAt(worldX: number, worldY: number): POI | null {
    for (const poi of this.pois) {
      const dx = worldX - poi.x;
      const dy = worldY - poi.y;
      const distance = Math.sqrt(dx * dx + dy * dy);
      
      if (distance <= poi.radius) {
        return poi;
      }
    }
    return null;
  }

  /**
   * Returns all POIs
   */
  getPOIs(): POI[] {
    return this.pois;
  }

  /**
   * Returns the number of POIs
   */
  getCount(): number {
    return this.pois.length;
  }

  /**
   * Cleans up resources
   */
  destroy(): void {
    for (const graphics of this.poiGraphics.values()) {
      graphics.destroy();
    }
    this.poiGraphics.clear();
    this.container.destroy();
  }
}
