import { Container, Graphics, Text, Assets } from 'pixi.js';
import type { IScene } from '../game/SceneManager';
import type { GameContext } from '../game/GameContext';
import { RowingGesture } from '../input/RowingGesture';
import { INTERP_DELAY_MS, PLAYER_RADIUS, worldTerrain, deckToWorld, DEBUG_SHOW_MASK_BLUR, DEBUG_SHOW_WAKE, DEBUG_OVERLAY_ALPHA, DEBUG_WATER_SHADER_ENABLED, DEBUG_WATER_SHADER_MODE } from '@plunder-pals/shared';
import type { WorldData } from '@plunder-pals/shared';
import { OceanRenderer } from '../world/OceanRenderer';
import { WorldTerrainRenderer } from '../world/WorldTerrainRenderer';
import { TilemapRenderer } from '../world/TilemapRenderer';
import { POIRenderer } from '../world/POIRenderer';
import { ShipCollisionDebug } from '../world/ShipCollisionDebug';
import { InterpolationBuffer } from '../net/InterpolationBuffer';
import { TreasureChestRenderer } from '../world/TreasureChestRenderer';
import { ShipRenderer } from '../world/ShipRenderer';
import { applyWorldCamera, type ShipPose } from '../world/ShipCamera';
import { WorldTerrainSampler } from '../world/terrain/TerrainSampler';
import { WaterFieldSystem } from '../world/water/WaterFieldSystem';
import { WaterShaderFilter } from '../world/water/WaterShaderFilter';
import { TerrainMaskFilter } from '../world/terrain/TerrainMaskFilter';

// Import ship deck data
import shipDeckData from '../assets/shipDeck.json';

// Ship deck origin (center of 320x320 deck)
const SHIP_ORIGIN_X = 160;
const SHIP_ORIGIN_Y = 160;

/**
 * Ship state snapshot for interpolation
 */
interface ShipSnapshot {
  x: number;
  y: number;
  heading: number;
  timestamp: number;
}

/**
 * HelmScene - The scene where players pilot the ship using rowing gestures.
 * Shows a zoomed-out view of the ship on the ocean.
 */
export class HelmScene implements IScene {
  readonly name = 'helm';
  readonly container = new Container();

  // Rendering
  private oceanRenderer: OceanRenderer | null = null;
  private waterFieldSystem: WaterFieldSystem | null = null;
  private waterShaderFilter: WaterShaderFilter | null = null;
  private terrainMaskFilter: TerrainMaskFilter | null = null;
  private elapsedTime: number = 0;
  private terrainRenderer: WorldTerrainRenderer | null = null;
  private tilemapRenderer: TilemapRenderer | null = null;
  private poiRenderer: POIRenderer | null = null;
  private shipCollisionDebug: ShipCollisionDebug | null = null;
  private shipContainer: Container | null = null;
  private playersContainer: Container | null = null;
  private remotePlayerSprites: Map<string, Graphics> = new Map();
  private landPlayerSprites: Map<string, Graphics> = new Map();
  private landPlayerBuffers: Map<string, InterpolationBuffer> = new Map();
  // Players on OTHER ships (deck coords, transformed to world using their ship's pose)
  private otherShipPlayerSprites: Map<string, Graphics> = new Map();
  private otherShipPlayerBuffers: Map<string, { buffer: InterpolationBuffer; shipId: string; latestHeading: number }> = new Map();
  private treasureChestRenderer: TreasureChestRenderer | null = null;
  private label: Text | null = null;
  private coordsLabel: Text | null = null;
  private rowingLabel: Text | null = null;
  private worldContainer: Container | null = null;
  private debugZoneOverlay: Graphics | null = null;

  // Input
  private rowingGesture: RowingGesture | null = null;

  // Ship interpolation
  private shipSnapshots: ShipSnapshot[] = [];
  private readonly maxSnapshots = 10; // Need enough snapshots to cover INTERP_DELAY_MS window

  // Zoom level for helm view (< 1 = zoomed out)
  private readonly zoomScale = 0.4;

  // Interpolated ship state for rendering
  private renderedShip: ShipPose = { x: 0, y: 0, heading: 0 };
  private currentShipId: string | null = null;

  // Cleanup function for ship state subscription
  private unsubscribeShipState: (() => void) | null = null;

  // Cleanup function for players state subscription
  private unsubscribePlayersState: (() => void) | null = null;

  // Keybind handler for debug exports
  private keydownHandler: ((e: KeyboardEvent) => void) | null = null;

  // Ship renderers for OTHER ships (rendered in world layer)
  private otherShipRenderers: Map<string, ShipRenderer> = new Map();
  // Snapshots for OTHER ships (for interpolation)
  private otherShipSnapshots: Map<string, ShipSnapshot[]> = new Map();
  // All ship poses (for cross-ship player rendering)
  private allShipPoses: Map<string, ShipPose> = new Map();

  // Wake trail buffer - stores recent ship positions for procedural wake rendering
  private wakeTrail: Array<{ x: number; y: number; heading: number }> = [];
  private readonly maxWakeTrailPoints = 32;
  private wakeTrailAccumulator = 0;
  private readonly wakeTrailInterval = 0.05;  // Seconds between trail points
  private wakeDecayTimer = 0;
  private lastShipPose = { x: 0, y: 0, heading: 0 };  enter(ctx: GameContext, _params?: unknown): void {
    // Create world container for camera transformations
    // The world rotates around the ship, so we need a pivot point
    this.worldContainer = new Container();
    this.container.addChild(this.worldContainer);

    // Create ocean background with grid using OceanRenderer
    // Size ocean to match terrain dimensions (with some padding)
    const sampler = new WorldTerrainSampler(worldTerrain);
    this.waterFieldSystem = new WaterFieldSystem({ sampler, renderer: ctx.app.renderer });
    // Expose for debugging/export from browser console
    (window as unknown as { waterFieldSystem: WaterFieldSystem }).waterFieldSystem = this.waterFieldSystem;
    this.oceanRenderer = new OceanRenderer(this.waterFieldSystem, {
      debugShowMaskBlur: DEBUG_SHOW_MASK_BLUR,
      debugShowWake: DEBUG_SHOW_WAKE,
      debugOverlayAlpha: DEBUG_OVERLAY_ALPHA,
    });
    this.worldContainer.addChild(this.oceanRenderer.container);

    // Load caustic texture and create water shader filter asynchronously
    this.initWaterShaderFilter();

    // Create terrain renderer (islands/landmasses) - added after ocean so terrain renders on top
    this.terrainRenderer = new WorldTerrainRenderer(worldTerrain);
    this.worldContainer.addChild(this.terrainRenderer.container);

    // Create terrain mask filter to smooth island edges using the water mask
    this.terrainMaskFilter = new TerrainMaskFilter();
    this.terrainRenderer.container.filters = [this.terrainMaskFilter.filter];

    // Create treasure chest renderer (renders chests on land in world coordinates)
    this.treasureChestRenderer = new TreasureChestRenderer();
    this.worldContainer.addChild(this.treasureChestRenderer.container);

    // Create ship container (holds deck tilemap and POIs, stays fixed at screen center)
    this.shipContainer = new Container();
    this.container.addChild(this.shipContainer);

    // Load world data and create ship deck renderers
    const worldData: WorldData = shipDeckData as WorldData;

    // Create tilemap renderer for ship deck
    this.tilemapRenderer = new TilemapRenderer(worldData.tilemap);
    this.shipContainer.addChild(this.tilemapRenderer.getContainer());

    // Create POI renderer with simplified icons for helm view
    this.poiRenderer = new POIRenderer(worldData.pois);
    this.shipContainer.addChild(this.poiRenderer.getContainer());

    // Create players container for remote players (added after POIs so players render on top)
    this.playersContainer = new Container();
    this.shipContainer.addChild(this.playersContainer);

    // Create ship collision debug renderer (added last so it renders on top)
    this.shipCollisionDebug = new ShipCollisionDebug();
    this.shipContainer.addChild(this.shipCollisionDebug.container);

    // Set pivot to center of deck so it rotates around its center
    this.shipContainer.pivot.set(SHIP_ORIGIN_X, SHIP_ORIGIN_Y);

    // Add UI elements (added to main container, not affected by camera)
    this.label = new Text({
      text: 'HELM SCENE',
      style: {
        fontFamily: 'Arial',
        fontSize: 24,
        fill: 0xFFFFFF,
        fontWeight: 'bold',
        dropShadow: { color: 0x000000, blur: 2, distance: 1 },
      },
    });
    this.label.x = 8;
    this.label.y = 8;
    this.container.addChild(this.label);

    // Add coordinates display
    this.coordsLabel = new Text({
      text: 'Ship: (0, 0) H: 0°',
      style: {
        fontFamily: 'Arial',
        fontSize: 18,
        fill: 0xFFFFFF,
        dropShadow: { color: 0x000000, blur: 2, distance: 1 },
      },
    });
    this.coordsLabel.x = 8;
    this.coordsLabel.y = 40;
    this.container.addChild(this.coordsLabel);

    // Add rowing debug display
    this.rowingLabel = new Text({
      text: 'Rowing: L=0.00 R=0.00 | Vel: (0, 0)',
      style: {
        fontFamily: 'Arial',
        fontSize: 18,
        fill: 0xFFFF00,
        dropShadow: { color: 0x000000, blur: 2, distance: 1 },
      },
    });
    this.rowingLabel.x = 8;
    this.rowingLabel.y = 65;
    this.container.addChild(this.rowingLabel);

    // Create rowing gesture input
    this.rowingGesture = new RowingGesture(
      ctx.app.canvas as HTMLCanvasElement,
      100,
      800
    );
    console.log('HelmScene: Created RowingGesture, stored reference:', this.rowingGesture);

    // Set up network state listeners
    this.setupNetworkListeners(ctx);

    // Create debug zone overlay (shows touch input zones)
    // Uncomment to enable: this.debugZoneOverlay = new Graphics(); this.container.addChild(this.debugZoneOverlay);

    // Ship collision debug - uncomment to enable:
    // this.shipCollisionDebug!.visible = true;

    // Set up keybind for debug PNG export (P key)
    this.keydownHandler = (e: KeyboardEvent) => {
      if (e.key === 'p' || e.key === 'P') {
        if (this.waterFieldSystem) {
          console.log('📸 Exporting water textures via P keybind...');
          this.waterFieldSystem.exportAllPNG();
        }
      }
    };
    window.addEventListener('keydown', this.keydownHandler);

    // Initial camera update
    this.updateCamera(ctx);
  }

  /**
   * Updates the debug zone overlay to match current screen size
   */
  private updateDebugZoneOverlay(ctx: GameContext): void {
    if (!this.debugZoneOverlay) return;

    this.debugZoneOverlay.clear();

    const w = ctx.app.screen.width;
    const h = ctx.app.screen.height;
    const halfW = w / 2;

    // Draw left zone border (red)
    this.debugZoneOverlay.rect(0, 0, halfW, h);
    this.debugZoneOverlay.stroke({ color: 0xFF0000, width: 3, alpha: 0.7 });

    // Draw right zone border (green)
    this.debugZoneOverlay.rect(halfW, 0, halfW, h);
    this.debugZoneOverlay.stroke({ color: 0x00FF00, width: 3, alpha: 0.7 });

    // Draw center divider line (yellow)
    this.debugZoneOverlay.moveTo(halfW, 0);
    this.debugZoneOverlay.lineTo(halfW, h);
    this.debugZoneOverlay.stroke({ color: 0xFFFF00, width: 2, alpha: 0.8 });

    // Add zone labels
    // Note: We can't easily add text to Graphics, so just use the borders
  }

  /**
   * Initializes the water shader filter asynchronously.
   * Loads the caustic texture and creates the filter, then applies it to the ocean renderer.
   */
  private async initWaterShaderFilter(): Promise<void> {
    if (!this.oceanRenderer || !this.waterFieldSystem) return;

    try {
      // Load caustic textures
      const [causticTexture, causticContractTexture] = await Promise.all([
        Assets.load('/src/assets/caustic2.png'),
        Assets.load('/src/assets/caustic-contract.png').catch(() => null),
      ]);
      // PixiJS v8 uses addressMode instead of wrapMode
      causticTexture.source.style.addressMode = 'repeat';
      if (causticContractTexture?.source) {
        causticContractTexture.source.style.addressMode = 'repeat';
      }

      // Create water shader filter
      this.waterShaderFilter = new WaterShaderFilter({
        causticTexture,
        causticContractTexture: causticContractTexture ?? undefined,
        debugMode: DEBUG_WATER_SHADER_MODE,
      });

      // Set initial textures from WaterFieldSystem
      this.waterShaderFilter.setTextures(
        this.waterFieldSystem.maskTexture_debug,
        this.waterFieldSystem.maskBlurTexture,
        this.waterFieldSystem.wakeTexture
      );

      // Apply filter to ocean renderer if enabled
      if (DEBUG_WATER_SHADER_ENABLED) {
        this.oceanRenderer.setOceanFilter(this.waterShaderFilter.filter);
      }

      console.log('🌊 HelmScene: Water shader filter initialized');
    } catch (error) {
      console.error('🌊 HelmScene: Failed to initialize water shader filter:', error);
    }
  }

  exit(ctx: GameContext): void {
    // Remove keybind handler
    if (this.keydownHandler) {
      window.removeEventListener('keydown', this.keydownHandler);
      this.keydownHandler = null;
    }
    // Unsubscribe from ship state updates
    if (this.unsubscribeShipState) {
      this.unsubscribeShipState();
      this.unsubscribeShipState = null;
    }
    // Unsubscribe from players state updates
    if (this.unsubscribePlayersState) {
      this.unsubscribePlayersState();
      this.unsubscribePlayersState = null;
    }
    if (this.rowingGesture) {
      this.rowingGesture.destroy();
      this.rowingGesture = null;
    }
    if (this.oceanRenderer) {
      this.oceanRenderer.destroy();
      this.oceanRenderer = null;
    }
    if (this.waterFieldSystem) {
      this.waterFieldSystem.destroy();
      this.waterFieldSystem = null;
    }
    if (this.waterShaderFilter) {
      this.waterShaderFilter.destroy();
      this.waterShaderFilter = null;
    }
    if (this.terrainMaskFilter) {
      this.terrainMaskFilter.destroy();
      this.terrainMaskFilter = null;
    }
    if (this.terrainRenderer) {
      this.terrainRenderer.destroy();
      this.terrainRenderer = null;
    }
    if (this.treasureChestRenderer) {
      this.treasureChestRenderer.destroy();
      this.treasureChestRenderer = null;
    }
    if (this.tilemapRenderer) {
      this.tilemapRenderer.destroy();
      this.tilemapRenderer = null;
    }
    if (this.poiRenderer) {
      this.poiRenderer.destroy();
      this.poiRenderer = null;
    }
    if (this.shipCollisionDebug) {
      this.shipCollisionDebug.destroy();
      this.shipCollisionDebug = null;
    }
    // Clean up remote player sprites
    this.remotePlayerSprites.forEach((sprite) => sprite.destroy());
    this.remotePlayerSprites.clear();

    // Clean up land player sprites
    this.landPlayerSprites.forEach((sprite) => sprite.destroy());
    this.landPlayerSprites.clear();
    this.landPlayerBuffers.clear();
    if (this.playersContainer) {
      this.playersContainer.destroy();
      this.playersContainer = null;
    }
    // Clear interpolation buffers for remote players
    ctx.interpolationBuffers.clear();

    // Clean up other ship renderers
    this.otherShipRenderers.forEach((renderer) => renderer.destroy());
    this.otherShipRenderers.clear();
    this.otherShipSnapshots.clear();
    this.allShipPoses.clear();

    // Clean up other ship player sprites
    this.otherShipPlayerSprites.forEach((sprite) => sprite.destroy());
    this.otherShipPlayerSprites.clear();
    this.otherShipPlayerBuffers.clear();
    if (this.shipContainer) {
      this.shipContainer.destroy();
      this.shipContainer = null;
    }
    if (this.worldContainer) {
      this.worldContainer.destroy();
      this.worldContainer = null;
    }
    if (this.debugZoneOverlay) {
      this.debugZoneOverlay.destroy();
      this.debugZoneOverlay = null;
    }
    this.container.removeChildren();
    this.label = null;
    this.coordsLabel = null;
    this.rowingLabel = null;
    this.shipSnapshots = [];
  }

  update(ctx: GameContext, dt: number): void {
    // Process rowing input and send to server
    this.processRowingInput(ctx);

    // Update ship interpolation from network
    this.updateShipInterpolation();

    // Update other ships interpolation
    this.updateOtherShipsInterpolation();

    // Update water field system with ship position and velocity
    if (this.waterFieldSystem) {
      const focusWorld = { x: this.renderedShip.x, y: this.renderedShip.y };

      // OLD texture-based wake disabled - using trail buffer approach instead
      // const shipVelocity = this.calculateShipVelocity();
      // const wakeEmitter = {
      //   position: { x: this.renderedShip.x, y: this.renderedShip.y },
      //   velocity: shipVelocity,
      // };

      this.waterFieldSystem.update(dt, focusWorld);  // No wakeEmitter = no texture stamps
    }

    // Update ocean renderer
    if (this.oceanRenderer) {
      this.oceanRenderer.update(dt);
    }

    // Update water shader filter with time, window, and textures
    if (this.waterShaderFilter && this.waterFieldSystem) {
      // Track elapsed time for shader animation
      this.elapsedTime += dt;

      // Detect ship movement or rotation by comparing to last frame's pose
      const dx = this.renderedShip.x - this.lastShipPose.x;
      const dy = this.renderedShip.y - this.lastShipPose.y;
      const moveDistSq = dx * dx + dy * dy;
      
      // Detect heading change (rotation) - normalize angle difference
      let dHeading = this.renderedShip.heading - this.lastShipPose.heading;
      if (dHeading > Math.PI) dHeading -= Math.PI * 2;
      if (dHeading < -Math.PI) dHeading += Math.PI * 2;
      const isRotating = Math.abs(dHeading) > 0.005;  // More than ~0.3 degrees per frame
      
      const isMoving = moveDistSq > 0.01 || isRotating;  // Either translating or rotating
      
      // Update last pose
      this.lastShipPose.x = this.renderedShip.x;
      this.lastShipPose.y = this.renderedShip.y;
      this.lastShipPose.heading = this.renderedShip.heading;

      // Update wake trail buffer
      this.wakeTrailAccumulator += dt;
      if (this.wakeTrailAccumulator >= this.wakeTrailInterval) {
        this.wakeTrailAccumulator = 0;
        
        if (isMoving) {
          // Ship is moving or rotating - add new trail point and reset decay timer
          this.wakeDecayTimer = 0;
          this.wakeTrail.unshift({
            x: this.renderedShip.x,
            y: this.renderedShip.y,
            heading: this.renderedShip.heading,
          });
          
          // Trim trail to max length
          if (this.wakeTrail.length > this.maxWakeTrailPoints) {
            this.wakeTrail.pop();
          }
        } else {
          // Ship is stationary - increment decay timer and remove points gradually
          this.wakeDecayTimer += this.wakeTrailInterval;
          
          // Remove one point every 0.1 seconds when stationary
          if (this.wakeDecayTimer >= 0.1 && this.wakeTrail.length > 0) {
            this.wakeDecayTimer = 0;
            this.wakeTrail.pop();
          }
        }
      }

      // Update shader uniforms
      this.waterShaderFilter.setTime(this.elapsedTime);
      this.waterShaderFilter.setWindow(
        this.waterFieldSystem.originWorld,
        this.waterFieldSystem.worldSize
      );
      
      // Pass ship position and heading for world-space UV calculation
      this.waterShaderFilter.setShipPose(
        this.renderedShip.x,
        this.renderedShip.y,
        this.renderedShip.heading
      );
      
      // Pass wake trail buffer to shader
      this.waterShaderFilter.setWakeTrail(this.wakeTrail);
      
      // Pass screen size and resolution for pixel-to-world ratio calculation
      this.waterShaderFilter.setScreenSize(
        ctx.app.screen.width,
        ctx.app.screen.height,
        ctx.app.renderer.resolution
      );
      
      // Pass the world coordinate at screen center
      // In HelmScene, panPx is always (0,0), so centerWorld === shipPos
      this.waterShaderFilter.setCenterWorld(
        this.renderedShip.x,
        this.renderedShip.y
      );
      
      // Pass the zoom level
      this.waterShaderFilter.setZoom(this.zoomScale);
      
      // Refresh textures (wake changes each frame)
      this.waterShaderFilter.setTextures(
        this.waterFieldSystem.maskTexture_debug,
        this.waterFieldSystem.maskBlurTexture,
        this.waterFieldSystem.wakeTexture
      );
    }

    // Update terrain mask filter with same uniforms as water shader
    if (this.terrainMaskFilter && this.waterFieldSystem) {
      this.terrainMaskFilter.setWindow(
        this.waterFieldSystem.originWorld.x,
        this.waterFieldSystem.originWorld.y,
        this.waterFieldSystem.worldSize
      );
      // In HelmScene, panPx is always (0,0), so centerWorld === shipPos
      this.terrainMaskFilter.setCenterWorld(this.renderedShip.x, this.renderedShip.y);
      this.terrainMaskFilter.setZoom(this.zoomScale);
      this.terrainMaskFilter.setShipHeading(this.renderedShip.heading);
      this.terrainMaskFilter.setScreenSize(
        ctx.app.screen.width,
        ctx.app.screen.height,
        ctx.app.renderer.resolution
      );
      this.terrainMaskFilter.setMaskBlurTexture(this.waterFieldSystem.maskBlurTexture);
      this.terrainMaskFilter.setTime(this.elapsedTime);
    }

    // Update remote players
    this.updateRemotePlayers(ctx);

    // Update treasure chests from server state
    this.updateTreasureChests(ctx, dt);

    // Update camera to follow ship (world rotates around ship)
    this.updateCamera(ctx);

    // Update debug zone overlay (in case screen resized)
    this.updateDebugZoneOverlay(ctx);

    // Update coordinates display
    if (this.coordsLabel) {
      const heading = Math.round(this.renderedShip.heading * 180 / Math.PI);
      this.coordsLabel.text = `Ship: (${Math.round(this.renderedShip.x)}, ${Math.round(this.renderedShip.y)}) H: ${heading}°`;
    }

    // Update network client
    if (ctx.netClient) {
      ctx.netClient.update(dt * 1000);
    }
  }

  /**
   * Updates camera so the world rotates around the ship.
   * Ship stays fixed at screen center, always pointing up.
   * World translates and rotates to show ship's perspective.
   */
  private updateCamera(ctx: GameContext): void {
    if (!this.worldContainer) return;

    const screenCenterX = ctx.app.screen.width / 2;
    const screenCenterY = ctx.app.screen.height / 2;

    // Position ship container at screen center and apply zoom
    if (this.shipContainer) {
      this.shipContainer.x = screenCenterX;
      this.shipContainer.y = screenCenterY;
      this.shipContainer.scale.set(this.zoomScale);
      // Ship container doesn't rotate - it always points up
    }

    // Apply ship-centric camera transform using shared helper
    // HelmScene uses panPx = (0, 0) since ship is always centered
    applyWorldCamera(
      this.worldContainer,
      this.renderedShip,
      { x: screenCenterX, y: screenCenterY },
      this.zoomScale,
      { x: 0, y: 0 }
    );
  }

  private setupNetworkListeners(ctx: GameContext): void {
    console.log('HelmScene: Setting up network listeners');

    if (!ctx.netClient) {
      this.renderedShip = { x: 0, y: 0, heading: 0 };
      console.log('HelmScene: No network client, using default position');
      return;
    }

    // Initialize with default position
    this.renderedShip = { x: 0, y: 0, heading: 0 };
    this.pushShipSnapshot(0, 0, 0);

    // Subscribe to ship state updates via NetworkClient
    this.unsubscribeShipState = ctx.netClient.onShipsState((ships) => {
      // Track which ships we see this update
      const seenShipIds = new Set<string>();

      ships.forEach(s => {
        seenShipIds.add(s.shipId);
        this.allShipPoses.set(s.shipId, { x: s.x, y: s.y, heading: s.heading });

        // Handle other ships (not our current ship)
        if (s.shipId !== this.currentShipId && this.worldContainer) {
          // Create renderer if it doesn't exist
          if (!this.otherShipRenderers.has(s.shipId)) {
            const shipRenderer = new ShipRenderer();
            this.worldContainer.addChild(shipRenderer.displayObject);
            this.otherShipRenderers.set(s.shipId, shipRenderer);
            this.otherShipSnapshots.set(s.shipId, []);
          }

          // Push snapshot for interpolation
          const snapshots = this.otherShipSnapshots.get(s.shipId);
          if (snapshots) {
            snapshots.push({ x: s.x, y: s.y, heading: s.heading, timestamp: Date.now() });
            while (snapshots.length > this.maxSnapshots) {
              snapshots.shift();
            }
          }
        } else if (s.shipId === this.currentShipId) {
          // Handle our current ship
          const { x, y, heading } = s;
          if (!isNaN(x) && !isNaN(y) && !isNaN(heading)) {
            const last = this.shipSnapshots[this.shipSnapshots.length - 1];
            if (!last || x !== last.x || y !== last.y || heading !== last.heading) {
              this.pushShipSnapshot(x, y, heading);
            }
          }
        }
      });

      // Remove renderers and snapshots for ships that no longer exist
      this.otherShipRenderers.forEach((renderer, shipId) => {
        if (!seenShipIds.has(shipId) || shipId === this.currentShipId) {
          renderer.destroy();
          this.otherShipRenderers.delete(shipId);
          this.otherShipSnapshots.delete(shipId);
        }
      });
    });

    // Subscribe to players state updates for remote player rendering
    this.unsubscribePlayersState = ctx.netClient.onPlayersState((players) => {
      this.processPlayersFromMessage(ctx, players);
    });

    console.log('HelmScene: Subscribed to ship and players state updates');
  }

  private pushShipSnapshot(x: number, y: number, heading: number): void {
    this.shipSnapshots.push({ x, y, heading, timestamp: Date.now() });
    while (this.shipSnapshots.length > this.maxSnapshots) {
      this.shipSnapshots.shift();
    }
  }

  private updateShipInterpolation(): void {
    // If no snapshots, use default position
    if (this.shipSnapshots.length === 0) {
      this.renderedShip = { x: 0, y: 0, heading: 0 };
      return;
    }

    if (this.shipSnapshots.length < 2) {
      const s = this.shipSnapshots[0];
      this.renderedShip = { x: s.x, y: s.y, heading: s.heading };
      return;
    }

    const renderTime = Date.now() - INTERP_DELAY_MS;
    let older: ShipSnapshot | null = null;
    let newer: ShipSnapshot | null = null;

    // Find the two snapshots that bracket renderTime
    for (let i = 0; i < this.shipSnapshots.length - 1; i++) {
      if (this.shipSnapshots[i].timestamp <= renderTime &&
        this.shipSnapshots[i + 1].timestamp >= renderTime) {
        older = this.shipSnapshots[i];
        newer = this.shipSnapshots[i + 1];
        break;
      }
    }

    // If we found a valid interpolation pair, interpolate
    if (older && newer) {
      const duration = newer.timestamp - older.timestamp;
      const elapsed = renderTime - older.timestamp;
      const t = duration > 0 ? Math.min(1, elapsed / duration) : 1;

      this.renderedShip.x = older.x + (newer.x - older.x) * t;
      this.renderedShip.y = older.y + (newer.y - older.y) * t;

      // Interpolate heading with proper angle wrapping
      let headingDiff = newer.heading - older.heading;
      if (headingDiff > Math.PI) headingDiff -= Math.PI * 2;
      if (headingDiff < -Math.PI) headingDiff += Math.PI * 2;
      this.renderedShip.heading = older.heading + headingDiff * t;
    } else {
      // No valid pair found - extrapolate smoothly from the two most recent snapshots
      // instead of snapping to latest (which causes jitter)
      const len = this.shipSnapshots.length;
      const latest = this.shipSnapshots[len - 1];
      const prev = this.shipSnapshots[len - 2];

      // Calculate velocity from the last two snapshots
      const dt = (latest.timestamp - prev.timestamp) / 1000;
      if (dt > 0 && dt < 0.5) { // Sanity check: only extrapolate if dt is reasonable
        const vx = (latest.x - prev.x) / dt;
        const vy = (latest.y - prev.y) / dt;

        // Heading velocity with angle wrapping
        let headingDiff = latest.heading - prev.heading;
        if (headingDiff > Math.PI) headingDiff -= Math.PI * 2;
        if (headingDiff < -Math.PI) headingDiff += Math.PI * 2;
        const vHeading = headingDiff / dt;

        // Extrapolate from latest snapshot to renderTime
        const extrapolateTime = (renderTime - latest.timestamp) / 1000;
        // Clamp extrapolation to prevent runaway values
        const clampedExtrapolate = Math.max(-0.2, Math.min(0.2, extrapolateTime));

        this.renderedShip.x = latest.x + vx * clampedExtrapolate;
        this.renderedShip.y = latest.y + vy * clampedExtrapolate;
        this.renderedShip.heading = latest.heading + vHeading * clampedExtrapolate;
      } else {
        // Fallback: just use latest snapshot
        this.renderedShip = { x: latest.x, y: latest.y, heading: latest.heading };
      }
    }
  }

  /**
   * Calculates the ship's velocity from interpolation snapshots.
   * Used for wake emitter to create directional wake effects.
   *
   * @returns Velocity vector { x, y } in world units per second
   */
  private calculateShipVelocity(): { x: number; y: number } {
    // Need at least 2 snapshots to calculate velocity
    if (this.shipSnapshots.length < 2) {
      return { x: 0, y: 0 };
    }

    // Use the two most recent snapshots
    const len = this.shipSnapshots.length;
    const latest = this.shipSnapshots[len - 1];
    const prev = this.shipSnapshots[len - 2];

    // Calculate time delta in seconds
    const dt = (latest.timestamp - prev.timestamp) / 1000;

    // Sanity check: only calculate if dt is reasonable
    if (dt <= 0 || dt > 0.5) {
      return { x: 0, y: 0 };
    }

    // Calculate velocity components
    const vx = (latest.x - prev.x) / dt;
    const vy = (latest.y - prev.y) / dt;

    return { x: vx, y: vy };
  }

  /**
   * Updates interpolation for other ships (rendered in world layer)
   */
  private updateOtherShipsInterpolation(): void {
    const renderTime = Date.now() - INTERP_DELAY_MS;

    this.otherShipRenderers.forEach((renderer, shipId) => {
      const snapshots = this.otherShipSnapshots.get(shipId);
      if (!snapshots || snapshots.length === 0) return;

      if (snapshots.length < 2) {
        const s = snapshots[0];
        renderer.update(s.x, s.y, s.heading);
        return;
      }

      // Find bracketing snapshots
      let older: ShipSnapshot | null = null;
      let newer: ShipSnapshot | null = null;

      for (let i = 1; i < snapshots.length; i++) {
        if (snapshots[i].timestamp >= renderTime) {
          older = snapshots[i - 1];
          newer = snapshots[i];
          break;
        }
      }

      if (older && newer) {
        // Interpolate between snapshots
        const t = (renderTime - older.timestamp) / (newer.timestamp - older.timestamp);
        const clampedT = Math.max(0, Math.min(1, t));

        const x = older.x + (newer.x - older.x) * clampedT;
        const y = older.y + (newer.y - older.y) * clampedT;

        // Interpolate heading with angle wrapping
        let headingDiff = newer.heading - older.heading;
        if (headingDiff > Math.PI) headingDiff -= Math.PI * 2;
        if (headingDiff < -Math.PI) headingDiff += Math.PI * 2;
        const heading = older.heading + headingDiff * clampedT;

        renderer.update(x, y, heading);
      } else {
        // Extrapolate from latest snapshot
        const latest = snapshots[snapshots.length - 1];
        const prev = snapshots[snapshots.length - 2];
        const dt = (latest.timestamp - prev.timestamp) / 1000;

        if (dt > 0 && dt < 0.5) {
          const vx = (latest.x - prev.x) / dt;
          const vy = (latest.y - prev.y) / dt;

          let headingDiff = latest.heading - prev.heading;
          if (headingDiff > Math.PI) headingDiff -= Math.PI * 2;
          if (headingDiff < -Math.PI) headingDiff += Math.PI * 2;
          const vHeading = headingDiff / dt;

          const extrapolateTime = (renderTime - latest.timestamp) / 1000;
          const clampedExtrapolate = Math.max(-0.2, Math.min(0.2, extrapolateTime));

          renderer.update(
            latest.x + vx * clampedExtrapolate,
            latest.y + vy * clampedExtrapolate,
            latest.heading + vHeading * clampedExtrapolate
          );
        } else {
          renderer.update(latest.x, latest.y, latest.heading);
        }
      }
    });
  }

  private processRowingInput(ctx: GameContext): void {
    if (!this.rowingGesture) return;

    const state = this.rowingGesture.getState();

    // Debug: log when there's any input (positive or negative)
    if (state.leftImpulse !== 0 || state.rightImpulse !== 0) {
      console.log(`HelmScene processRowingInput: L=${state.leftImpulse.toFixed(2)} R=${state.rightImpulse.toFixed(2)}`);
    }

    // Update debug display (show impulses before reset)
    if (this.rowingLabel) {
      this.rowingLabel.text = `Rowing: L=${state.leftImpulse.toFixed(2)} R=${state.rightImpulse.toFixed(2)} | Pos: (${this.renderedShip.x.toFixed(0)}, ${this.renderedShip.y.toFixed(0)})`;
    }

    // Send to server if there's any input (positive or negative)
    if (ctx.netClient && (state.leftImpulse !== 0 || state.rightImpulse !== 0)) {
      console.log(`HelmScene: Sending rowing input L=${state.leftImpulse.toFixed(2)} R=${state.rightImpulse.toFixed(2)}`);
      ctx.netClient.sendRow(state.leftImpulse, state.rightImpulse);
      // Reset after sending so next stroke can accumulate
      this.rowingGesture.reset();
    }
  }

  /**
   * Process players from network message - renders remote players only (excludes local player)
   */
  private processPlayersFromMessage(ctx: GameContext, players: Array<{ id: string; deckX: number; deckY: number; worldX: number; worldY: number; heading: number; mode: string; surface: string; shipId?: string }>): void {
    const currentPlayerIds = new Set<string>();

    // First pass: find local player to determine current ship
    const localPlayer = players.find(p => p.id === ctx.localPlayerId);
    if (localPlayer && localPlayer.shipId) {
      if (this.currentShipId !== localPlayer.shipId) {
        console.log(`📍 HelmScene: Anchoring to ship ${localPlayer.shipId}`);
        this.currentShipId = localPlayer.shipId;
        // Reset snapshots when switching ships
        this.shipSnapshots = [];
      }
    }

    for (const player of players) {
      // Process players on current ship
      if (player.surface === 'ship' && player.shipId === this.currentShipId) {
        currentPlayerIds.add(player.id);

        // Skip local player - we don't render ourselves in helm view
        if (player.id === ctx.localPlayerId) {
          continue;
        }

        // Handle remote players on ship
        if (!this.remotePlayerSprites.has(player.id)) {
          // Create sprite for new remote player
          console.log(`HelmScene: Creating sprite for remote player ${player.id} at (${player.deckX}, ${player.deckY})`);
          this.createRemotePlayerSprite(player.id);

          // Create interpolation buffer
          const buffer = new InterpolationBuffer();
          buffer.push(player.deckX, player.deckY, Date.now());
          ctx.interpolationBuffers.set(player.id, buffer);
        } else {
          // Update existing remote player's interpolation buffer
          const buf = ctx.interpolationBuffers.get(player.id);
          if (buf) {
            buf.push(player.deckX, player.deckY, Date.now());
          }
        }

        // Update remote player rotation directly (no interpolation needed for heading)
        const sprite = this.remotePlayerSprites.get(player.id);
        if (sprite) {
          sprite.rotation = player.heading;
        }

        // Remove from land sprites if they switched surfaces
        if (this.landPlayerSprites.has(player.id)) {
          this.removeLandPlayerSprite(player.id);
        }
        // Remove from other-ship sprites if they switched
        if (this.otherShipPlayerSprites.has(player.id)) {
          this.removeOtherShipPlayerSprite(player.id);
        }
      } else if (player.surface === 'land' && this.currentShipId) {
        // Render land players in world layer
        currentPlayerIds.add(player.id);

        if (!this.landPlayerSprites.has(player.id)) {
          this.createLandPlayerSprite(player.id);
          // Create interpolation buffer for smooth movement
          const buffer = new InterpolationBuffer();
          buffer.push(player.worldX, player.worldY, Date.now());
          this.landPlayerBuffers.set(player.id, buffer);
        } else {
          // Update interpolation buffer
          const buf = this.landPlayerBuffers.get(player.id);
          if (buf) {
            buf.push(player.worldX, player.worldY, Date.now());
          }
        }

        const sprite = this.landPlayerSprites.get(player.id);
        if (sprite) {
          sprite.rotation = player.heading;
        }

        // Remove from ship sprites if they switched surfaces
        if (this.remotePlayerSprites.has(player.id)) {
          this.removeRemotePlayerSprite(player.id);
          ctx.interpolationBuffers.delete(player.id);
        }
        // Remove from other-ship sprites if they switched
        if (this.otherShipPlayerSprites.has(player.id)) {
          this.removeOtherShipPlayerSprite(player.id);
        }
      } else if (player.surface === 'ship' && player.shipId && player.shipId !== this.currentShipId) {
        // Player is on a DIFFERENT ship - render in world layer using their ship's pose
        currentPlayerIds.add(player.id);

        if (!this.otherShipPlayerSprites.has(player.id)) {
          this.createOtherShipPlayerSprite(player.id);
          const buffer = new InterpolationBuffer();
          buffer.push(player.deckX, player.deckY, Date.now());
          this.otherShipPlayerBuffers.set(player.id, { buffer, shipId: player.shipId, latestHeading: player.heading });
        } else {
          const entry = this.otherShipPlayerBuffers.get(player.id);
          if (entry) {
            entry.buffer.push(player.deckX, player.deckY, Date.now());
            entry.shipId = player.shipId;
            entry.latestHeading = player.heading;
          }
        }

        // Remove from same-ship and land sprites if they switched
        if (this.remotePlayerSprites.has(player.id)) {
          this.removeRemotePlayerSprite(player.id);
          ctx.interpolationBuffers.delete(player.id);
        }
        if (this.landPlayerSprites.has(player.id)) {
          this.removeLandPlayerSprite(player.id);
        }
      }
    }

    // Remove sprites for players no longer in state
    this.remotePlayerSprites.forEach((_, sessionId) => {
      if (!currentPlayerIds.has(sessionId)) {
        console.log(`HelmScene: Removing sprite for player ${sessionId}`);
        this.removeRemotePlayerSprite(sessionId);
        ctx.interpolationBuffers.delete(sessionId);
      }
    });

    this.landPlayerSprites.forEach((_, sessionId) => {
      if (!currentPlayerIds.has(sessionId)) {
        this.removeLandPlayerSprite(sessionId);
      }
    });

    this.otherShipPlayerSprites.forEach((_, sessionId) => {
      if (!currentPlayerIds.has(sessionId)) {
        this.removeOtherShipPlayerSprite(sessionId);
      }
    });
  }

  /**
   * Creates a sprite for a remote player (orange circle)
   */
  private createRemotePlayerSprite(playerId: string): void {
    if (this.remotePlayerSprites.has(playerId) || !this.playersContainer) return;

    const sprite = new Graphics();

    // Draw remote player circle (orange for remote players)
    sprite.circle(0, 0, PLAYER_RADIUS);
    sprite.fill({ color: 0xFF6600 }); // Orange for remote players
    sprite.stroke({ color: 0xCC4400, width: 2 });

    // Draw direction indicator (small triangle pointing up)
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
   * Creates a sprite for a player on land (rendered in world layer)
   */
  private createLandPlayerSprite(playerId: string): void {
    if (this.landPlayerSprites.has(playerId) || !this.worldContainer) return;

    const sprite = new Graphics();

    // Cyan for land players
    sprite.circle(0, 0, PLAYER_RADIUS);
    sprite.fill({ color: 0x00FFFF });
    sprite.stroke({ color: 0x008888, width: 2 });

    sprite.poly([
      { x: 0, y: -PLAYER_RADIUS - 4 },
      { x: -4, y: -PLAYER_RADIUS + 2 },
      { x: 4, y: -PLAYER_RADIUS + 2 },
    ]);
    sprite.fill({ color: 0x00FFFF });

    this.worldContainer.addChild(sprite);
    this.landPlayerSprites.set(playerId, sprite);
  }

  /**
   * Removes a land player sprite
   */
  private removeLandPlayerSprite(playerId: string): void {
    const sprite = this.landPlayerSprites.get(playerId);
    if (sprite) {
      sprite.destroy();
      this.landPlayerSprites.delete(playerId);
    }
    this.landPlayerBuffers.delete(playerId);
  }

  /**
   * Creates a sprite for a player on another ship (rendered in world layer, purple)
   */
  private createOtherShipPlayerSprite(playerId: string): void {
    if (this.otherShipPlayerSprites.has(playerId) || !this.worldContainer) return;

    const sprite = new Graphics();

    // Purple for players on other ships
    sprite.circle(0, 0, PLAYER_RADIUS);
    sprite.fill({ color: 0xFF00FF });
    sprite.stroke({ color: 0x880088, width: 2 });

    sprite.poly([
      { x: 0, y: -PLAYER_RADIUS - 4 },
      { x: -4, y: -PLAYER_RADIUS + 2 },
      { x: 4, y: -PLAYER_RADIUS + 2 },
    ]);
    sprite.fill({ color: 0xFF00FF });

    this.worldContainer.addChild(sprite);
    this.otherShipPlayerSprites.set(playerId, sprite);
  }

  /**
   * Removes a sprite for a player on another ship
   */
  private removeOtherShipPlayerSprite(playerId: string): void {
    const sprite = this.otherShipPlayerSprites.get(playerId);
    if (sprite) {
      sprite.destroy();
      this.otherShipPlayerSprites.delete(playerId);
    }
    this.otherShipPlayerBuffers.delete(playerId);
  }

  /**
   * Updates remote player positions from interpolation buffers
   */
  private updateRemotePlayers(ctx: GameContext): void {
    const renderTime = InterpolationBuffer.getRenderTime(Date.now());

    ctx.interpolationBuffers.forEach((buffer, playerId) => {
      // Skip local player
      if (playerId === ctx.localPlayerId) return;

      const sprite = this.remotePlayerSprites.get(playerId);
      if (!sprite) return;

      const pos = buffer.getInterpolatedPosition(renderTime);
      if (pos) {
        sprite.x = pos.x;
        sprite.y = pos.y;
      }
    });

    // Update land players from their interpolation buffers
    this.landPlayerBuffers.forEach((buffer, playerId) => {
      const sprite = this.landPlayerSprites.get(playerId);
      if (!sprite) return;

      const pos = buffer.getInterpolatedPosition(renderTime);
      if (pos) {
        sprite.x = pos.x;
        sprite.y = pos.y;
      }
    });

    // Update other-ship players - transform deck coords to world coords using their ship's pose
    this.otherShipPlayerBuffers.forEach((entry, playerId) => {
      const sprite = this.otherShipPlayerSprites.get(playerId);
      if (!sprite) return;

      const shipPose = this.allShipPoses.get(entry.shipId);
      if (!shipPose) return;

      const deckPos = entry.buffer.getInterpolatedPosition(renderTime);
      if (deckPos) {
        const worldPos = deckToWorld(deckPos.x, deckPos.y, shipPose.x, shipPose.y, shipPose.heading);
        sprite.x = worldPos.x;
        sprite.y = worldPos.y;
        // Apply rotation: player heading (deck relative) + ship heading (world relative)
        sprite.rotation = entry.latestHeading + shipPose.heading;
      }
    });
  }

  /**
   * Updates treasure chest rendering from server state
   */
  private updateTreasureChests(ctx: GameContext, dt: number): void {
    if (!this.treasureChestRenderer || !ctx.netClient) return;

    // Push new snapshots from server state
    const chests = ctx.netClient.getTreasureChests();
    this.treasureChestRenderer.updateChests(chests);

    // Update interpolation and rendering
    this.treasureChestRenderer.update(dt);
  }

  getRowingGesture(): RowingGesture | null {
    return this.rowingGesture;
  }

  getCurrentShipId(): string | null {
    return this.currentShipId;
  }
}
