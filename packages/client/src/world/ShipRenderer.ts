import { Container, Graphics } from 'pixi.js';
import type { TilemapData, POI } from '@plunder-pals/shared';
import { TILE_SIZE, SHIP_ORIGIN_X, SHIP_ORIGIN_Y } from '@plunder-pals/shared';
import { POIRenderer } from './POIRenderer';

// Import ship deck data
import shipDeckData from '../assets/shipDeck.json';

/**
 * ShipRenderer renders the ship as seen from the world view (LandScene).
 * Shows the ship deck rotated according to ship heading.
 */
export class ShipRenderer {
  private container: Container;
  private graphics: Graphics;
  private tilemapData: TilemapData;
  private poiRenderer: POIRenderer;

  constructor() {
    this.tilemapData = shipDeckData.tilemap as TilemapData;
    this.container = new Container();
    this.graphics = new Graphics();
    this.container.addChild(this.graphics);

    // Initialize POI renderer
    this.poiRenderer = new POIRenderer(shipDeckData.pois as POI[]);
    this.container.addChild(this.poiRenderer.getContainer());

    // Set pivot to ship center for rotation
    this.container.pivot.set(SHIP_ORIGIN_X, SHIP_ORIGIN_Y);

    this.render();
  }

  get displayObject(): Container {
    return this.container;
  }

  /**
   * Updates ship position and rotation in world space.
   */
  update(worldX: number, worldY: number, heading: number): void {
    this.container.position.set(worldX, worldY);
    this.container.rotation = heading;
  }

  /**
   * Renders the ship deck tiles.
   */
  private render(): void {
    this.graphics.clear();

    const { width, height, terrain } = this.tilemapData;

    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const tileIndex = y * width + x;
        const tileId = terrain[tileIndex];

        // Skip empty tiles
        if (tileId === 0) continue;

        const px = x * TILE_SIZE;
        const py = y * TILE_SIZE;

        // Draw deck tile
        this.graphics.rect(px, py, TILE_SIZE, TILE_SIZE);
        this.graphics.fill({ color: 0x8B4513 }); // Wood brown

        // Add plank lines
        this.graphics.stroke({ color: 0x654321, width: 1 });
        const plankHeight = TILE_SIZE / 4;
        for (let i = 1; i < 4; i++) {
          const lineY = py + i * plankHeight;
          this.graphics.moveTo(px, lineY);
          this.graphics.lineTo(px + TILE_SIZE, lineY);
        }
        this.graphics.stroke();
      }
    }
  }

  destroy(): void {
    this.graphics.destroy();
    this.container.destroy();
  }
}
