import { Graphics } from 'pixi.js';
import type { POI } from '@plunder-pals/shared';

/**
 * POIHighlightRenderer renders a pulsing highlight around the nearest interactable POI.
 * Shows green for available POIs and red for occupied ones.
 */
export class POIHighlightRenderer {
  private graphics: Graphics;
  private currentPOI: POI | null = null;
  private pulsePhase: number = 0;
  private isOccupied: boolean = false;

  constructor() {
    this.graphics = new Graphics();
  }

  getGraphics(): Graphics {
    return this.graphics;
  }

  /**
   * Sets the POI to highlight (null to hide)
   */
  setHighlightedPOI(poi: POI | null, occupied: boolean = false): void {
    this.currentPOI = poi;
    this.isOccupied = occupied;
    if (!poi) {
      this.graphics.clear();
    }
  }

  /**
   * Updates the highlight animation
   */
  update(dt: number): void {
    if (!this.currentPOI) return;

    this.pulsePhase += dt * 3; // Pulse speed
    const pulse = Math.sin(this.pulsePhase) * 0.3 + 0.7; // 0.4 to 1.0

    this.render(pulse);
  }

  private render(pulse: number): void {
    if (!this.currentPOI) return;

    const poi = this.currentPOI;
    this.graphics.clear();

    // Choose color based on occupied state
    const color = this.isOccupied ? 0xff4444 : 0x44ff44; // Red if occupied, green if available
    const alpha = pulse * 0.6;

    // Draw pulsing ring
    const ringRadius = poi.radius + 8 + pulse * 4;
    this.graphics.circle(poi.x, poi.y, ringRadius);
    this.graphics.stroke({ color, width: 3, alpha });

    // Draw inner glow
    this.graphics.circle(poi.x, poi.y, poi.radius + 4);
    this.graphics.fill({ color, alpha: alpha * 0.3 });
  }

  destroy(): void {
    this.graphics.destroy();
  }
}
