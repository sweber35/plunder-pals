import { Container, Graphics } from 'pixi.js';
import type { POI } from '@plunder-pals/shared';
import type { RuntimePOI } from '../input/POIProximityDetector.js';

/**
 * POIRenderer renders Point of Interest markers on the ship deck.
 * Each POI is rendered as a colored circle/shape based on its kind.
 * Supports both static POIs and runtime/dynamic POIs.
 */
export class POIRenderer {
  private container: Container;
  private poiGraphics: Map<string, Graphics> = new Map();
  private pois: POI[];
  private runtimePOIs: RuntimePOI[] = [];
  private runtimeContainer: Container;

  // Progress ring state
  private boardingProgress: number = 0; // 0 to 1
  private boardingRingGraphics: Graphics | null = null;

  // Colors for different POI types
  private static readonly POI_COLORS: Record<POI['kind'], number> = {
    wheel: 0xFFD700,   // Gold for ship wheel
    cannon: 0x2C3E50,  // Dark gray for cannons
    other: 0x9B59B6,   // Purple for other POIs
  };

  // Color for boarding/anchor POI
  private static readonly ANCHOR_COLOR = 0x3498DB; // Blue for anchor

  constructor(pois: POI[]) {
    this.pois = pois;
    this.container = new Container();
    this.runtimeContainer = new Container();
    this.container.addChild(this.runtimeContainer);
    this.renderPOIs();
  }

  /**
   * Returns the container holding all POI graphics
   */
  getContainer(): Container {
    return this.container;
  }

  /**
   * Sets runtime/dynamic POIs and re-renders them
   */
  setRuntimePOIs(pois: RuntimePOI[]): void {
    this.runtimePOIs = pois;
    this.renderRuntimePOIs();
  }

  /**
   * Sets the boarding progress (0 to 1) and updates visuals
   */
  setBoardingProgress(progress: number): void {
    this.boardingProgress = Math.max(0, Math.min(1, progress));
    this.updateBoardingRing();
  }

  /**
   * Renders all static POI markers
   */
  private renderPOIs(): void {
    for (const poi of this.pois) {
      const graphics = this.createPOIGraphics(poi);
      this.poiGraphics.set(poi.id, graphics);
      this.container.addChild(graphics);
    }
  }

  /**
   * Renders runtime POI markers
   */
  private renderRuntimePOIs(): void {
    // Clear existing runtime graphics
    this.runtimeContainer.removeChildren();
    this.boardingRingGraphics = null;

    for (const poi of this.runtimePOIs) {
      const graphics = this.createRuntimePOIGraphics(poi);
      this.runtimeContainer.addChild(graphics);
    }

    // If we have boarding POI, update ring immediately
    if (this.runtimePOIs.some(p => p.id === 'boarding')) {
      this.updateBoardingRing();
    }
  }

  /**
   * Creates graphics for a single static POI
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
   * Creates graphics for a runtime POI (like boarding anchor)
   */
  private createRuntimePOIGraphics(poi: RuntimePOI): Graphics {
    const graphics = new Graphics();

    // Check if this is a boarding POI
    if (poi.id === 'boarding') {
      this.drawAnchorPOI(graphics, poi);
    } else {
      // Default runtime POI rendering
      const color = POIRenderer.POI_COLORS.other;
      graphics.circle(poi.x, poi.y, poi.radius + 4);
      graphics.fill({ color: 0xFFFFFF, alpha: 0.3 });
      graphics.circle(poi.x, poi.y, poi.radius);
      graphics.fill({ color, alpha: 0.8 });
      graphics.circle(poi.x, poi.y, poi.radius);
      graphics.stroke({ color: 0xFFFFFF, width: 2, alpha: 0.6 });
    }

    return graphics;
  }

  /**
   * Draws an anchor POI for boarding
   */
  private drawAnchorPOI(graphics: Graphics, poi: RuntimePOI): void {
    const { x, y, radius } = poi;
    const color = POIRenderer.ANCHOR_COLOR;

    // Draw outer glow/highlight circle
    graphics.circle(x, y, radius + 4);
    graphics.fill({ color: 0xFFFFFF, alpha: 0.3 });

    // Draw main POI circle
    graphics.circle(x, y, radius);
    graphics.fill({ color, alpha: 0.8 });

    // Draw border
    graphics.circle(x, y, radius);
    graphics.stroke({ color: 0xFFFFFF, width: 2, alpha: 0.6 });

    // Draw anchor icon
    this.drawAnchorIcon(graphics, x, y, radius);

    // Create separate graphics object for the progress ring so we can update it cheaply
    // It's attached to the runtimeContainer but positioned over this POI
    if (!this.boardingRingGraphics) {
      this.boardingRingGraphics = new Graphics();
      graphics.addChild(this.boardingRingGraphics);
    }
  }

  /**
   * Updates the visual state of the boarding ring
   */
  private updateBoardingRing(): void {
    if (!this.boardingRingGraphics) return;

    const graphics = this.boardingRingGraphics;
    graphics.clear();

    if (this.boardingProgress <= 0) return;

    // Find boarding POI to get position/radius
    const poi = this.runtimePOIs.find(p => p.id === 'boarding');
    if (!poi) return;

    const { x, y, radius } = poi;
    const startAngle = -Math.PI / 2;
    const endAngle = startAngle + this.boardingProgress * Math.PI * 2;

    graphics.arc(x, y, radius + 6, startAngle, endAngle);
    graphics.stroke({ color: 0xFFFFFF, width: 3, alpha: 1.0 });
  }

  /**
   * Draws an anchor icon
   */
  private drawAnchorIcon(graphics: Graphics, x: number, y: number, radius: number): void {
    const scale = radius / 16;

    graphics.stroke({ color: 0xFFFFFF, width: 2 * scale });

    // Anchor ring at top
    graphics.circle(x, y - 6 * scale, 3 * scale);
    graphics.stroke();

    // Vertical shaft
    graphics.moveTo(x, y - 3 * scale);
    graphics.lineTo(x, y + 8 * scale);
    graphics.stroke();

    // Horizontal bar (stock)
    graphics.moveTo(x - 5 * scale, y);
    graphics.lineTo(x + 5 * scale, y);
    graphics.stroke();

    // Left arm (fluke)
    graphics.moveTo(x - 6 * scale, y + 8 * scale);
    graphics.lineTo(x, y + 4 * scale);
    graphics.stroke();

    // Right arm (fluke)
    graphics.moveTo(x + 6 * scale, y + 8 * scale);
    graphics.lineTo(x, y + 4 * scale);
    graphics.stroke();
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
  getPOIAt(worldX: number, worldY: number): POI | RuntimePOI | null {
    // Check static POIs
    for (const poi of this.pois) {
      const dx = worldX - poi.x;
      const dy = worldY - poi.y;
      const distance = Math.sqrt(dx * dx + dy * dy);

      if (distance <= poi.radius) {
        return poi;
      }
    }

    // Check runtime POIs
    for (const poi of this.runtimePOIs) {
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
   * Returns all static POIs
   */
  getPOIs(): POI[] {
    return this.pois;
  }

  /**
   * Returns all runtime POIs
   */
  getRuntimePOIs(): RuntimePOI[] {
    return this.runtimePOIs;
  }

  /**
   * Returns the number of POIs (static + runtime)
   */
  getCount(): number {
    return this.pois.length + this.runtimePOIs.length;
  }

  /**
   * Cleans up resources
   */
  destroy(): void {
    for (const graphics of this.poiGraphics.values()) {
      graphics.destroy();
    }
    this.poiGraphics.clear();
    this.runtimeContainer.destroy();
    this.container.destroy();
  }
}
