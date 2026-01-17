import { Container, Text, Graphics } from 'pixi.js';
import type { IScene } from '../game/SceneManager';
import type { GameContext } from '../game/GameContext';
import { TilemapRenderer } from '../world/TilemapRenderer';
import { POIRenderer } from '../world/POIRenderer';
import { POIHighlightRenderer } from '../world/POIHighlightRenderer';
import { CollisionSystem } from '../world/CollisionSystem';
import { FloatingJoystick, type ActivationZone } from '../input/FloatingJoystick';
import { POIProximityDetector } from '../input/POIProximityDetector';
import { InterpolationBuffer } from '../net/InterpolationBuffer';
import type { WorldData, Vec2, POI } from '@plunder-pals/shared';
import { PLAYER_SPEED, PLAYER_RADIUS, TILE_SIZE, SNAP_THRESHOLD } from '@plunder-pals/shared';

// Import the hardcoded ship deck data
import shipDeckData from '../assets/shipDeck.json';

// Lerp factor for smooth reconciliation (per second)
const RECONCILE_LERP_SPEED = 10;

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

  // Debug zone overlay
  private debugZoneOverlay: Graphics | null = null;

  // World container for camera follow
  private worldContainer: Container | null = null;

  // Remote players
  private remotePlayerSprites: Map<string, Graphics> = new Map();
  private playersContainer: Container | null = null;

  // Server reconciliation
  private serverPositionTarget: Vec2 | null = null;

  // POI interaction system
  private poiProximity: POIProximityDetector | null = null;
  private poiHighlight: POIHighlightRenderer | null = null;
  private currentNearestPOI: POI | null = null;
  private occupiedPOIs: Set<string> = new Set();
  private unsubscribePOIStatus: (() => void) | null = null;
  private unsubscribePOIGranted: (() => void) | null = null;

  // Callback for POI state changes (for App UI)
  private onPOIStateChange: ((poi: POI | null, occupied: boolean) => void) | null = null;

  // Store position when leaving scene (for restoration when returning)
  private static savedPlayerPosition: Vec2 | null = null;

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

    // Initialize POI proximity detector
    this.poiProximity = new POIProximityDetector(worldData.pois);

    // Initialize POI highlight renderer
    this.poiHighlight = new POIHighlightRenderer();
    this.worldContainer.addChild(this.poiHighlight.getGraphics());

    // Create players container (for remote players)
    this.playersContainer = new Container();
    this.worldContainer.addChild(this.playersContainer);

    // Create local player sprite (colored circle)
    this.localPlayerSprite = new Graphics();
    this.drawPlayerSprite();
    this.worldContainer.addChild(this.localPlayerSprite);

    // Initialize player position - use server position if player already exists, otherwise center
    this.initializePlayerPosition(ctx, worldData);

    // Create joystick with activation zone in bottom-left region
    this.setupJoystick(ctx);

    // Create joystick visual graphics (added to main container, not world container)
    this.joystickGraphics = new Graphics();
    this.container.addChild(this.joystickGraphics);

    // Create debug zone overlay to visualize joystick activation zone
    // this.debugZoneOverlay = new Graphics();
    // this.container.addChild(this.debugZoneOverlay);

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

    // Set up network state listeners if connected
    this.setupNetworkListeners(ctx);
  }

  /**
   * Sets up listeners for network state changes
   */
  private setupNetworkListeners(ctx: GameContext): void {
    const room = ctx.netClient?.getRoom();
    if (!room) return;

    console.log(`📍 setupNetworkListeners: Starting, checking existing players...`);

    // First, handle any players that already exist in the room state
    // This is important when returning to the deck scene from another scene
    let existingPlayerCount = 0;
    room.state.players.forEach((player, sessionId) => {
      existingPlayerCount++;
      console.log(`📍 setupNetworkListeners: Found existing player ${sessionId} at (${player.x}, ${player.y})`);
      if (sessionId === ctx.localPlayerId) {
        // Initialize local player position from existing server state
        this.localPlayerPosition = { x: player.x, y: player.y };
        if (this.localPlayerSprite) {
          this.localPlayerSprite.x = player.x;
          this.localPlayerSprite.y = player.y;
        }
        console.log(`📍 setupNetworkListeners: Restored local player position: (${player.x}, ${player.y})`);
        
        // Listen for local player position changes (for reconciliation)
        if (player.onChange) {
          player.onChange(() => {
            this.handleServerPositionUpdate({ x: player.x, y: player.y });
          });
        }
      } else {
        // Create interpolation buffer for existing remote player
        const buffer = new InterpolationBuffer();
        buffer.push(player.x, player.y, Date.now());
        ctx.interpolationBuffers.set(sessionId, buffer);

        // Create sprite for remote player
        this.createRemotePlayerSprite(sessionId);

        // Listen for position changes
        if (player.onChange) {
          player.onChange(() => {
            const buf = ctx.interpolationBuffers.get(sessionId);
            if (buf) {
              buf.push(player.x, player.y, Date.now());
            }
          });
        }
      }
    });
    console.log(`📍 setupNetworkListeners: Found ${existingPlayerCount} existing players`);

    // Listen for NEW player state changes (players joining after we set up listeners)
    room.state.players.onAdd((player, sessionId) => {
      console.log(`📍 onAdd: Player ${sessionId} added at (${player.x}, ${player.y})`);
      // Skip local player
      if (sessionId === ctx.localPlayerId) {
        // Initialize local player position from server
        this.localPlayerPosition = { x: player.x, y: player.y };
        if (this.localPlayerSprite) {
          this.localPlayerSprite.x = player.x;
          this.localPlayerSprite.y = player.y;
        }
        console.log(`📍 onAdd: Set local player position to (${player.x}, ${player.y})`);
        
        // Listen for local player position changes (for reconciliation)
        if (player.onChange) {
          player.onChange(() => {
            this.handleServerPositionUpdate({ x: player.x, y: player.y });
          });
        }
        return;
      }

      // Create interpolation buffer for remote player
      const buffer = new InterpolationBuffer();
      buffer.push(player.x, player.y, Date.now());
      ctx.interpolationBuffers.set(sessionId, buffer);

      // Create sprite for remote player
      this.createRemotePlayerSprite(sessionId);

      // Listen for position changes
      if (player.onChange) {
        player.onChange(() => {
          const buf = ctx.interpolationBuffers.get(sessionId);
          if (buf) {
            buf.push(player.x, player.y, Date.now());
          }
        });
      }
    });

    room.state.players.onRemove((_player, sessionId) => {
      // Remove interpolation buffer
      ctx.interpolationBuffers.delete(sessionId);

      // Remove sprite
      this.removeRemotePlayerSprite(sessionId);
    });

    // Set up POI network listeners
    this.setupPOIListeners(ctx);
  }

  /**
   * Sets up listeners for POI status changes
   */
  private setupPOIListeners(ctx: GameContext): void {
    if (!ctx.netClient) return;

    // Listen for POI status changes
    this.unsubscribePOIStatus = ctx.netClient.onPOIStatus((status) => {
      if (status.occupied) {
        this.occupiedPOIs.add(status.poiId);
      } else {
        this.occupiedPOIs.delete(status.poiId);
      }
      this.poiProximity?.setOccupiedPOIs(this.occupiedPOIs);
      
      // Update highlight if this affects the current nearest POI
      if (this.currentNearestPOI?.id === status.poiId) {
        this.poiHighlight?.setHighlightedPOI(this.currentNearestPOI, status.occupied);
        this.notifyPOIStateChange();
      }
    });

    // Listen for POI granted (transition to helm)
    this.unsubscribePOIGranted = ctx.netClient.onPOIGranted((poiId) => {
      if (poiId === 'wheel') {
        ctx.sceneManager.setScene('helm');
      }
    });
  }

  exit(ctx: GameContext): void {
    // Save player position before exiting (for restoration when returning)
    DeckScene.savedPlayerPosition = { ...this.localPlayerPosition };
    console.log(`📍 exit: Saved player position: (${this.localPlayerPosition.x}, ${this.localPlayerPosition.y})`);

    // Clean up POI listeners
    this.unsubscribePOIStatus?.();
    this.unsubscribePOIGranted?.();
    this.unsubscribePOIStatus = null;
    this.unsubscribePOIGranted = null;

    // Clean up POI systems
    this.poiHighlight?.destroy();
    this.poiHighlight = null;
    this.poiProximity = null;
    this.currentNearestPOI = null;
    this.occupiedPOIs.clear();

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

    // Clean up debug zone overlay
    if (this.debugZoneOverlay) {
      this.debugZoneOverlay.destroy();
      this.debugZoneOverlay = null;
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

    // Clean up remote player sprites
    this.remotePlayerSprites.forEach((sprite) => sprite.destroy());
    this.remotePlayerSprites.clear();

    // Clean up players container
    if (this.playersContainer) {
      this.playersContainer.destroy();
      this.playersContainer = null;
    }

    // Clear interpolation buffers
    ctx.interpolationBuffers.clear();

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
    this.updateLocalPlayer(ctx, dt);

    // Apply server reconciliation
    this.reconcileWithServer(dt);

    // Update remote players
    this.updateRemotePlayers(ctx);

    // Update POI proximity detection
    this.updatePOIProximity(ctx);

    // Update POI highlight animation
    this.poiHighlight?.update(dt);

    // Update camera to follow player
    this.updateCamera(ctx);

    // Update joystick activation zone (in case screen resized)
    this.updateJoystickZone(ctx);

    // Update joystick visual feedback
    this.updateJoystickVisuals();

    // Update debug zone overlay
    this.updateDebugZoneOverlay(ctx);

    // Update network client (for rate-limited sending)
    if (ctx.netClient) {
      ctx.netClient.update(dt * 1000); // Convert to ms
    }
  }

  /**
   * Updates POI proximity detection and highlight
   */
  private updatePOIProximity(_ctx: GameContext): void {
    if (!this.poiProximity) return;

    const state = this.poiProximity.detect(this.localPlayerPosition);

    // Check if nearest POI changed
    if (state.nearestPOI?.id !== this.currentNearestPOI?.id) {
      this.currentNearestPOI = state.nearestPOI;
      const isOccupied = state.nearestPOI ? this.occupiedPOIs.has(state.nearestPOI.id) : false;
      this.poiHighlight?.setHighlightedPOI(state.nearestPOI, isOccupied);
      console.log(`🎯 POI changed: ${state.nearestPOI?.id ?? 'none'}, occupied: ${isOccupied}`);
      this.notifyPOIStateChange();
    }
  }

  /**
   * Notifies listeners of POI state changes
   */
  private notifyPOIStateChange(): void {
    if (this.onPOIStateChange) {
      const isOccupied = this.currentNearestPOI ? this.occupiedPOIs.has(this.currentNearestPOI.id) : false;
      console.log(`🎯 Notifying POI state: ${this.currentNearestPOI?.id ?? 'none'}, occupied: ${isOccupied}`);
      this.onPOIStateChange(this.currentNearestPOI, isOccupied);
    }
  }

  /**
   * Updates local player position based on joystick input
   */
  private updateLocalPlayer(ctx: GameContext, dt: number): void {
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

      // Send movement input to server
      if (ctx.netClient) {
        ctx.netClient.sendMove(state.vec);
      }
    }
  }

  /**
   * Handles server position update for reconciliation
   */
  private handleServerPositionUpdate(serverPos: Vec2): void {
    // Calculate error distance
    const dx = serverPos.x - this.localPlayerPosition.x;
    const dy = serverPos.y - this.localPlayerPosition.y;
    const errorDistance = Math.sqrt(dx * dx + dy * dy);

    if (errorDistance > SNAP_THRESHOLD) {
      // Snap to server position immediately
      this.localPlayerPosition = { ...serverPos };
      if (this.localPlayerSprite) {
        this.localPlayerSprite.x = serverPos.x;
        this.localPlayerSprite.y = serverPos.y;
      }
      this.serverPositionTarget = null;
    } else if (errorDistance > 1) {
      // Set target for smooth lerp
      this.serverPositionTarget = { ...serverPos };
    }
  }

  /**
   * Applies smooth reconciliation toward server position
   */
  private reconcileWithServer(dt: number): void {
    if (!this.serverPositionTarget || !this.localPlayerSprite) return;

    // Lerp toward target
    const lerpFactor = Math.min(1, RECONCILE_LERP_SPEED * dt);
    
    this.localPlayerPosition.x += (this.serverPositionTarget.x - this.localPlayerPosition.x) * lerpFactor;
    this.localPlayerPosition.y += (this.serverPositionTarget.y - this.localPlayerPosition.y) * lerpFactor;

    this.localPlayerSprite.x = this.localPlayerPosition.x;
    this.localPlayerSprite.y = this.localPlayerPosition.y;

    // Check if we've reached the target
    const dx = this.serverPositionTarget.x - this.localPlayerPosition.x;
    const dy = this.serverPositionTarget.y - this.localPlayerPosition.y;
    if (dx * dx + dy * dy < 1) {
      this.serverPositionTarget = null;
    }
  }

  /**
   * Updates remote player positions from interpolation buffers
   */
  private updateRemotePlayers(ctx: GameContext): void {
    const renderTime = InterpolationBuffer.getRenderTime(Date.now());

    ctx.interpolationBuffers.forEach((buffer, playerId) => {
      const sprite = this.remotePlayerSprites.get(playerId);
      if (!sprite) return;

      const pos = buffer.getInterpolatedPosition(renderTime);
      if (pos) {
        sprite.x = pos.x;
        sprite.y = pos.y;
      }
    });
  }

  /**
   * Creates a sprite for a remote player
   */
  private createRemotePlayerSprite(playerId: string): void {
    if (this.remotePlayerSprites.has(playerId) || !this.playersContainer) return;

    const sprite = new Graphics();
    
    // Draw remote player circle (different color from local)
    sprite.circle(0, 0, PLAYER_RADIUS);
    sprite.fill({ color: 0xFF6600 }); // Orange for remote players
    sprite.stroke({ color: 0xCC4400, width: 2 });

    // Draw direction indicator
    sprite.poly([
      { x: 0, y: -PLAYER_RADIUS - 4 },
      { x: -4, y: -PLAYER_RADIUS + 2 },
      { x: 4, y: -PLAYER_RADIUS + 2 },
    ]);
    sprite.fill({ color: 0xFF6600 });

    this.playersContainer.addChild(sprite);
    this.remotePlayerSprites.set(playerId, sprite);
  }

  /**
   * Removes a remote player sprite
   */
  private removeRemotePlayerSprite(playerId: string): void {
    const sprite = this.remotePlayerSprites.get(playerId);
    if (sprite) {
      sprite.destroy();
      this.remotePlayerSprites.delete(playerId);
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
   * Updates debug zone overlay to show joystick activation zone
   */
  private updateDebugZoneOverlay(ctx: GameContext): void {
    if (!this.debugZoneOverlay) return;

    this.debugZoneOverlay.clear();

    // Draw the joystick activation zone (bottom-left quadrant)
    const w = ctx.app.screen.width;
    const h = ctx.app.screen.height;
    const zoneX = 0;
    const zoneY = h / 2;
    const zoneW = w / 2;
    const zoneH = h / 2;

    // Draw zone border
    this.debugZoneOverlay.rect(zoneX, zoneY, zoneW, zoneH);
    this.debugZoneOverlay.stroke({ color: 0xFF00FF, width: 3, alpha: 0.8 });

    // Draw corner markers to make the zone more visible
    const markerSize = 20;
    
    // Top-left corner of zone
    this.debugZoneOverlay.moveTo(zoneX, zoneY + markerSize);
    this.debugZoneOverlay.lineTo(zoneX, zoneY);
    this.debugZoneOverlay.lineTo(zoneX + markerSize, zoneY);
    this.debugZoneOverlay.stroke({ color: 0xFF00FF, width: 4, alpha: 1 });

    // Top-right corner of zone
    this.debugZoneOverlay.moveTo(zoneX + zoneW - markerSize, zoneY);
    this.debugZoneOverlay.lineTo(zoneX + zoneW, zoneY);
    this.debugZoneOverlay.lineTo(zoneX + zoneW, zoneY + markerSize);
    this.debugZoneOverlay.stroke({ color: 0xFF00FF, width: 4, alpha: 1 });

    // Bottom-left corner of zone
    this.debugZoneOverlay.moveTo(zoneX, zoneY + zoneH - markerSize);
    this.debugZoneOverlay.lineTo(zoneX, zoneY + zoneH);
    this.debugZoneOverlay.lineTo(zoneX + markerSize, zoneY + zoneH);
    this.debugZoneOverlay.stroke({ color: 0xFF00FF, width: 4, alpha: 1 });

    // Bottom-right corner of zone
    this.debugZoneOverlay.moveTo(zoneX + zoneW - markerSize, zoneY + zoneH);
    this.debugZoneOverlay.lineTo(zoneX + zoneW, zoneY + zoneH);
    this.debugZoneOverlay.lineTo(zoneX + zoneW, zoneY + zoneH - markerSize);
    this.debugZoneOverlay.stroke({ color: 0xFF00FF, width: 4, alpha: 1 });

    // Also draw the full screen bounds for reference
    this.debugZoneOverlay.rect(0, 0, w, h);
    this.debugZoneOverlay.stroke({ color: 0x00FFFF, width: 2, alpha: 0.5 });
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
   * Updates the joystick activation zone to match current screen size
   */
  private updateJoystickZone(ctx: GameContext): void {
    if (!this.joystick) return;
    
    const zone: ActivationZone = {
      x: 0,
      y: ctx.app.screen.height / 2,
      width: ctx.app.screen.width / 2,
      height: ctx.app.screen.height / 2,
    };
    
    this.joystick.setActivationZone(zone);
  }

  /**
   * Initializes player position - uses saved position if returning, otherwise spawns at center
   */
  private initializePlayerPosition(ctx: GameContext, worldData: WorldData): void {
    const localPlayerId = ctx.localPlayerId;
    
    console.log(`📍 initializePlayerPosition: localPlayerId=${localPlayerId}, savedPosition=${DeckScene.savedPlayerPosition ? `(${DeckScene.savedPlayerPosition.x}, ${DeckScene.savedPlayerPosition.y})` : 'null'}`);
    
    // Check if we have a saved position (returning from another scene)
    if (DeckScene.savedPlayerPosition) {
      this.localPlayerPosition = { ...DeckScene.savedPlayerPosition };
      console.log(`📍 Restored player position from saved: (${this.localPlayerPosition.x}, ${this.localPlayerPosition.y})`);
      
      // Clear saved position after using it
      DeckScene.savedPlayerPosition = null;
      
      // Update sprite position
      if (this.localPlayerSprite) {
        this.localPlayerSprite.x = this.localPlayerPosition.x;
        this.localPlayerSprite.y = this.localPlayerPosition.y;
      }
      return;
    }

    // Fall back to center spawn for new players
    console.log(`📍 Falling back to center spawn`);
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

  /**
   * Returns the current nearest POI (for UI to show interact button)
   */
  getNearestPOI(): POI | null {
    return this.currentNearestPOI;
  }

  /**
   * Returns whether the nearest POI is occupied
   */
  isNearestPOIOccupied(): boolean {
    if (!this.currentNearestPOI) return false;
    return this.occupiedPOIs.has(this.currentNearestPOI.id);
  }

  /**
   * Requests interaction with the nearest POI
   */
  interactWithNearestPOI(ctx: GameContext): void {
    if (!this.currentNearestPOI || !ctx.netClient) return;
    if (this.occupiedPOIs.has(this.currentNearestPOI.id)) return;

    ctx.netClient.sendPOIInteract(this.currentNearestPOI.id);
  }

  /**
   * Sets a callback for POI state changes (for App UI updates)
   */
  setOnPOIStateChange(callback: ((poi: POI | null, occupied: boolean) => void) | null): void {
    this.onPOIStateChange = callback;
    // Immediately notify with current state when callback is set
    if (callback) {
      this.notifyPOIStateChange();
    }
  }
}
