import { Graphics } from 'pixi.js';
import { SHIP_COLLISION_CIRCLES, SHIP_ORIGIN_X, SHIP_ORIGIN_Y } from '@plunder-pals/shared';

/**
 * Debug renderer for ship collision circles.
 * Renders the collision circles relative to ship deck origin.
 */
export class ShipCollisionDebug {
  private graphics: Graphics;
  private _visible: boolean = false;

  constructor() {
    this.graphics = new Graphics();
    this.graphics.visible = false;
  }

  get container(): Graphics {
    return this.graphics;
  }

  get visible(): boolean {
    return this._visible;
  }

  set visible(value: boolean) {
    this._visible = value;
    this.graphics.visible = value;
    if (value) {
      this.draw();
    }
  }

  toggle(): boolean {
    this.visible = !this._visible;
    return this._visible;
  }

  /**
   * Draws the collision circles.
   * Circles are offset by SHIP_ORIGIN to align with deck coordinates.
   */
  private draw(): void {
    this.graphics.clear();

    // Ship center in deck coordinates
    const centerX = SHIP_ORIGIN_X;
    const centerY = SHIP_ORIGIN_Y;

    for (const circle of SHIP_COLLISION_CIRCLES) {
      // Draw circle outline (offset from ship center)
      this.graphics.circle(centerX + circle.offsetX, centerY + circle.offsetY, circle.radius);
      this.graphics.stroke({ color: 0xFF00FF, width: 2, alpha: 0.8 });

      // Draw center point
      this.graphics.circle(centerX + circle.offsetX, centerY + circle.offsetY, 3);
      this.graphics.fill({ color: 0xFF00FF, alpha: 0.8 });
    }

    // Draw ship center crosshair
    this.graphics.moveTo(centerX - 10, centerY);
    this.graphics.lineTo(centerX + 10, centerY);
    this.graphics.moveTo(centerX, centerY - 10);
    this.graphics.lineTo(centerX, centerY + 10);
    this.graphics.stroke({ color: 0xFFFF00, width: 2, alpha: 0.8 });
  }

  destroy(): void {
    this.graphics.destroy();
  }
}
