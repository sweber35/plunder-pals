import { Container, Text } from 'pixi.js';
import type { IScene } from '../game/SceneManager';
import type { GameContext } from '../game/GameContext';
import { TilemapRenderer } from '../world/TilemapRenderer';
import { POIRenderer } from '../world/POIRenderer';
import type { WorldData } from '@plunder-pals/shared';

// Import the hardcoded ship deck data
import shipDeckData from '../assets/shipDeck.json';

/**
 * DeckScene - The scene where players walk around the ship deck.
 * Renders the tilemap and POIs from WorldData.
 */
export class DeckScene implements IScene {
  readonly name = 'deck';
  readonly container = new Container();

  private tilemapRenderer: TilemapRenderer | null = null;
  private poiRenderer: POIRenderer | null = null;
  private label: Text | null = null;
  private debugMode: boolean = false;

  enter(ctx: GameContext, _params?: unknown): void {
    // Load world data from hardcoded JSON
    const worldData: WorldData = shipDeckData as WorldData;
    
    // Store world data in context for other systems to use
    ctx.worldData = worldData;

    // Create tilemap renderer
    this.tilemapRenderer = new TilemapRenderer(worldData.tilemap);
    this.container.addChild(this.tilemapRenderer.getContainer());

    // Create POI renderer
    this.poiRenderer = new POIRenderer(worldData.pois);
    this.container.addChild(this.poiRenderer.getContainer());

    // Add a label to identify the scene (temporary, for debugging)
    this.label = new Text({
      text: 'DECK SCENE',
      style: {
        fontFamily: 'Arial',
        fontSize: 16,
        fill: 0xFFFFFF,
        fontWeight: 'bold',
        dropShadow: {
          color: 0x000000,
          blur: 2,
          distance: 1,
        },
      },
    });
    this.label.x = 8;
    this.label.y = 8;
    this.container.addChild(this.label);

    // Center the tilemap in the view
    this.centerTilemap(ctx);
  }

  exit(ctx: GameContext): void {
    // Clean up renderers
    if (this.tilemapRenderer) {
      this.tilemapRenderer.destroy();
      this.tilemapRenderer = null;
    }

    if (this.poiRenderer) {
      this.poiRenderer.destroy();
      this.poiRenderer = null;
    }

    // Clear world data from context
    ctx.worldData = null;

    // Clean up all children
    this.container.removeChildren();
    this.label = null;
  }

  update(_ctx: GameContext, _dt: number): void {
    // Future: Update player positions, handle input, etc.
  }

  /**
   * Centers the tilemap in the view
   */
  private centerTilemap(ctx: GameContext): void {
    if (!this.tilemapRenderer) return;

    const tilemapData = this.tilemapRenderer.getTilemapData();
    const tilemapWidth = tilemapData.width * 32; // TILE_SIZE
    const tilemapHeight = tilemapData.height * 32;

    // Calculate offset to center the tilemap
    const offsetX = (ctx.app.screen.width - tilemapWidth) / 2;
    const offsetY = (ctx.app.screen.height - tilemapHeight) / 2;

    // Apply offset to tilemap container
    this.tilemapRenderer.getContainer().x = offsetX;
    this.tilemapRenderer.getContainer().y = offsetY;

    // Apply same offset to POI container
    if (this.poiRenderer) {
      this.poiRenderer.getContainer().x = offsetX;
      this.poiRenderer.getContainer().y = offsetY;
    }
  }

  /**
   * Toggles debug collision overlay
   */
  setDebugMode(enabled: boolean): void {
    this.debugMode = enabled;
    if (this.tilemapRenderer) {
      this.tilemapRenderer.setDebugMode(enabled);
    }
  }

  /**
   * Returns whether debug mode is enabled
   */
  isDebugMode(): boolean {
    return this.debugMode;
  }

  /**
   * Returns the POI renderer for interaction detection
   */
  getPOIRenderer(): POIRenderer | null {
    return this.poiRenderer;
  }

  /**
   * Returns the tilemap renderer
   */
  getTilemapRenderer(): TilemapRenderer | null {
    return this.tilemapRenderer;
  }
}
