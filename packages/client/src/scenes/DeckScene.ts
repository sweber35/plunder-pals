import { Container, Text, Graphics } from 'pixi.js';
import type { IScene } from '../game/SceneManager';
import type { GameContext } from '../game/GameContext';
import { TilemapRenderer } from '../world/TilemapRenderer';
import { POIRenderer } from '../world/POIRenderer';
import { CollisionSystem } from '../world/CollisionSystem';
import { FloatingJoystick, type ActivationZone } from '../input/FloatingJoystick';
import type { WorldData, Vec2 } from '@plunder-pals/shared';
import { PLAYER_SPEED, PLAYER_RADIUS, TILE_SIZE } from '@plunder-pals/shared';

// Import the hardcoded ship deck data
import shipDeckData from '../assets/shipDeck.json';

/**
 * DeckScene - The scene where players walk around the ship deck.
 * Renders the tilemap and POIs from WorldData.
 * Handles local player movement with joystick input and collision.
 */
export class DeckScene implements IScene {
  readonly name = 'deck';
  readonly container = new Container();

  private tilemapRenderer: TilemapRenderer | null = null;
  private poiRenderer: POIRenderer | null = null;
  private label: Text | null = null;
  private debugMode: boolean = false;

  // Player movement
  private localPlayerSprite: Graphics | null = null;
  private localPlayerPosition: Vec2 = { x: 0, y: 0 };
  private collisionSystem: CollisionSystem | null = null;
  private joystick: FloatingJoystick | null = null;

  // Joystick visual feedback
  private joystickGraphics: Graphics | null = null;

  // World container for camera follow
  private worldContainer: Container | null = null;

  enter(ctx: GameContext, _params?: unknown): void {
    // Load world data from hardcoded JSON
    const worldData: WorldData = shipDeckData as WorldData;
    
    // Store world data in context for other systems to use
    ctx.worldData = worldData;

    // Create world container for camera follow
    this.worldContainer = new Container();
    this.container.addChild(this.worldContainer);

    // Create tilemap renderer
    this.tilemapRenderer = new TilemapRenderer(worldData.tilemap);
    this.worldContainer.addChild(this.tilemapRenderer.getContainer());

    // Create POI renderer
    this.poiRenderer = new POIRenderer(worldData.pois);
    this.worldContainer.addChild(this.poiRenderer.getContainer());

    // Create collision system
    this.collisionSystem = new CollisionSystem(worldData.tilemap);

    // Create local player sprite (colored circle)
    this.localPlayerSprite = new Graphics();
    this.drawPlayerSprite();
    this.worldContainer.addChild(this.localPlayerSprite);

    // Initialize player position at center of the deck
    this.initializePlayerPosition(worldData);

    // Create joystick with activation zone in bottom-left region
    this.setupJoystick(ctx);

    // Create joystick visual graphics (added to main container, not world container)
    this.joystickGraphics = new Graphics();
    this.container.addChild(this.joystickGraphics);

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

    // Initial camera update
    this.updateCamera(ctx);
  }

  exit(ctx: GameContext): void {
    // Clean up joystick
    if (this.joystick) {
      this.joystick.destroy();
      this.joystick = null;
    }

    // Clean up joystick graphics
    if (this.joystickGraphics) {
      this.joystickGraphics.destroy();
      this.joystickGraphics = null;
    }

    // Clean up player sprite
    if (this.localPlayerSprite) {
      this.localPlayerSprite.destroy();
      this.localPlayerSprite = null;
    }

    // Clean up renderers
    if (this.tilemapRenderer) {
      this.tilemapRenderer.destroy();
      this.tilemapRenderer = null;
    }

    if (this.poiRenderer) {
      this.poiRenderer.destroy();
      this.poiRenderer = null;
    }

    // Clean up collision system
    this.collisionSystem = null;

    // Clear world data from context
    ctx.worldData = null;

    // Clean up world container
    if (this.worldContainer) {
      this.worldContainer.destroy();
      this.worldContainer = null;
    }

    // Clean up all children
    this.container.removeChildren();
    this.label = null;
  }

  update(ctx: GameContext, dt: number): void {
    // Update local player movement
    this.updateLocalPlayer(dt);

    // Update camera to follow player
    this.updateCamera(ctx);

    // Update joystick visual feedback
    this.updateJoystickVisuals();
  }

  /**
   * Updates local player position based on joystick input
   */
  private updateLocalPlayer(dt: number): void {
    if (!this.joystick || !this.collisionSystem || !this.localPlayerSprite) return;

    const state = this.joystick.getState();
    
    if (state.active && (state.vec.x !== 0 || state.vec.y !== 0)) {
      // Calculate movement delta
      const moveX = state.vec.x * PLAYER_SPEED * dt;
      const moveY = state.vec.y * PLAYER_SPEED * dt;

      // Apply movement
      let newX = this.localPlayerPosition.x + moveX;
      let newY = this.localPlayerPosition.y + moveY;

      // Resolve collision
      const resolved = this.collisionSystem.resolveCircle(newX, newY, PLAYER_RADIUS);
      this.localPlayerPosition.x = resolved.x;
      this.localPlayerPosition.y = resolved.y;

      // Update sprite position
      this.localPlayerSprite.x = this.localPlayerPosition.x;
      this.localPlayerSprite.y = this.localPlayerPosition.y;

      // Update sprite rotation to face movement direction
      // atan2 gives angle from positive X axis, but our sprite points up (negative Y)
      // So we add PI/2 to rotate from "right-facing" to "up-facing" reference
      this.localPlayerSprite.rotation = Math.atan2(state.vec.y, state.vec.x) + Math.PI / 2;
    }
  }

  /**
   * Updates camera to follow the local player
   */
  private updateCamera(ctx: GameContext): void {
    if (!this.worldContainer) return;

    // Center camera on player
    const screenCenterX = ctx.app.screen.width / 2;
    const screenCenterY = ctx.app.screen.height / 2;

    this.worldContainer.x = screenCenterX - this.localPlayerPosition.x;
    this.worldContainer.y = screenCenterY - this.localPlayerPosition.y;
  }

  /**
   * Updates joystick visual feedback
   */
  private updateJoystickVisuals(): void {
    if (!this.joystickGraphics || !this.joystick) return;

    this.joystickGraphics.clear();

    if (!this.joystick.isActive()) return;

    const center = this.joystick.getCenter();
    const current = this.joystick.getCurrentPosition();
    const maxRadius = this.joystick.getMaxRadius();

    // Draw joystick base (outer circle)
    this.joystickGraphics.circle(center.x, center.y, maxRadius);
    this.joystickGraphics.fill({ color: 0x000000, alpha: 0.3 });
    this.joystickGraphics.stroke({ color: 0xFFFFFF, width: 2, alpha: 0.5 });

    // Calculate knob position (clamped to maxRadius)
    const dx = current.x - center.x;
    const dy = current.y - center.y;
    const dist = Math.sqrt(dx * dx + dy * dy);
    
    let knobX = current.x;
    let knobY = current.y;
    
    if (dist > maxRadius) {
      // Clamp to circle edge
      knobX = center.x + (dx / dist) * maxRadius;
      knobY = center.y + (dy / dist) * maxRadius;
    }

    // Draw joystick knob (inner circle)
    const knobRadius = maxRadius * 0.4;
    this.joystickGraphics.circle(knobX, knobY, knobRadius);
    this.joystickGraphics.fill({ color: 0xFFFFFF, alpha: 0.7 });
  }

  /**
   * Sets up the floating joystick with activation zone
   */
  private setupJoystick(ctx: GameContext): void {
    // Activation zone: bottom-left quadrant of the screen
    const zone: ActivationZone = {
      x: 0,
      y: ctx.app.screen.height / 2,
      width: ctx.app.screen.width / 2,
      height: ctx.app.screen.height / 2,
    };

    this.joystick = new FloatingJoystick(
      ctx.app.canvas as HTMLCanvasElement,
      zone,
      50,  // maxRadius
      0.1  // deadzone
    );
  }

  /**
   * Initializes player position at a valid spawn point on the deck
   */
  private initializePlayerPosition(worldData: WorldData): void {
    // Find center of the deck (middle of tilemap)
    const centerTileX = Math.floor(worldData.tilemap.width / 2);
    const centerTileY = Math.floor(worldData.tilemap.height / 2);

    // Convert to world coordinates (center of tile)
    this.localPlayerPosition = {
      x: centerTileX * TILE_SIZE + TILE_SIZE / 2,
      y: centerTileY * TILE_SIZE + TILE_SIZE / 2,
    };

    // Update sprite position
    if (this.localPlayerSprite) {
      this.localPlayerSprite.x = this.localPlayerPosition.x;
      this.localPlayerSprite.y = this.localPlayerPosition.y;
    }
  }

  /**
   * Draws the local player sprite as a colored circle
   */
  private drawPlayerSprite(): void {
    if (!this.localPlayerSprite) return;

    this.localPlayerSprite.clear();
    
    // Draw player circle
    this.localPlayerSprite.circle(0, 0, PLAYER_RADIUS);
    this.localPlayerSprite.fill({ color: 0x00FF00 }); // Green for local player
    this.localPlayerSprite.stroke({ color: 0x008800, width: 2 });

    // Draw direction indicator (small triangle pointing up)
    this.localPlayerSprite.poly([
      { x: 0, y: -PLAYER_RADIUS - 4 },
      { x: -4, y: -PLAYER_RADIUS + 2 },
      { x: 4, y: -PLAYER_RADIUS + 2 },
    ]);
    this.localPlayerSprite.fill({ color: 0x00FF00 });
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

  /**
   * Returns the local player position
   */
  getLocalPlayerPosition(): Vec2 {
    return { ...this.localPlayerPosition };
  }

  /**
   * Sets the local player position (for server reconciliation)
   */
  setLocalPlayerPosition(pos: Vec2): void {
    this.localPlayerPosition = { ...pos };
    if (this.localPlayerSprite) {
      this.localPlayerSprite.x = pos.x;
      this.localPlayerSprite.y = pos.y;
    }
  }

  /**
   * Returns the collision system
   */
  getCollisionSystem(): CollisionSystem | null {
    return this.collisionSystem;
  }

  /**
   * Returns the joystick (for input state access)
   */
  getJoystick(): FloatingJoystick | null {
    return this.joystick;
  }
}
