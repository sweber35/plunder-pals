import { Container, Graphics } from 'pixi.js';

/**
 * Configuration options for OceanRenderer
 */
export interface OceanRendererOptions {
  /** Ocean size in world units (default: 4000) */
  size?: number;
  /** Grid line spacing in world units (default: 200) */
  gridSpacing?: number;
  /** Ocean fill color (default: 0x1E90FF - dodger blue) */
  oceanColor?: number;
  /** Grid line color (default: 0x4169E1 - royal blue) */
  gridColor?: number;
  /** Whether to draw origin marker (default: true) */
  showOriginMarker?: boolean;
}

/**
 * OceanRenderer - Renders ocean background with grid pattern.
 * 
 * Used by both HelmScene and DeckScene to provide consistent
 * world-space background visualization.
 */
export class OceanRenderer {
  readonly container: Container;
  private graphics: Graphics;

  constructor(options?: OceanRendererOptions) {
    const {
      size = 4000,
      gridSpacing = 200,
      oceanColor = 0x1E90FF,
      gridColor = 0x4169E1,
      showOriginMarker = true,
    } = options ?? {};

    this.container = new Container();
    this.graphics = new Graphics();
    this.container.addChild(this.graphics);

    this.drawOcean(size, oceanColor);
    this.drawGrid(size, gridSpacing, gridColor);
    
    if (showOriginMarker) {
      this.drawOriginMarker();
    }
  }

  /**
   * Draws the ocean background fill
   */
  private drawOcean(size: number, color: number): void {
    const half = size / 2;
    this.graphics.rect(-half, -half, size, size);
    this.graphics.fill({ color });
  }

  /**
   * Draws grid lines for visual reference
   */
  private drawGrid(size: number, spacing: number, color: number): void {
    const half = size / 2;
    
    // Vertical lines
    for (let x = -half; x <= half; x += spacing) {
      this.graphics.moveTo(x, -half);
      this.graphics.lineTo(x, half);
    }
    
    // Horizontal lines
    for (let y = -half; y <= half; y += spacing) {
      this.graphics.moveTo(-half, y);
      this.graphics.lineTo(half, y);
    }
    
    this.graphics.stroke({ color, width: 2, alpha: 0.5 });
  }

  /**
   * Draws origin marker (red X at world origin)
   */
  private drawOriginMarker(): void {
    this.graphics.moveTo(-50, -50);
    this.graphics.lineTo(50, 50);
    this.graphics.moveTo(50, -50);
    this.graphics.lineTo(-50, 50);
    this.graphics.stroke({ color: 0xFF0000, width: 4 });
  }

  /**
   * Destroys the renderer and cleans up resources
   */
  destroy(): void {
    this.graphics.destroy();
    this.container.destroy();
  }
}
