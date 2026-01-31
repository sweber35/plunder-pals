import { Container, Text, Graphics, Assets } from 'pixi.js';
import type { IScene } from '../game/SceneManager.js';
import type { GameContext } from '../game/GameContext.js';
import { FloatingJoystick, type ActivationZone } from '../input/FloatingJoystick.js';
import { POIProximityDetector, type RuntimePOI } from '../input/POIProximityDetector.js';
import { POIRenderer } from '../world/POIRenderer.js';
import { POIHighlightRenderer } from '../world/POIHighlightRenderer.js';
import { InterpolationBuffer } from '../net/InterpolationBuffer.js';
import { OceanRenderer } from '../world/OceanRenderer.js';
import { WorldTerrainRenderer } from '../world/WorldTerrainRenderer.js';
import { ShipRenderer } from '../world/ShipRenderer.js';
import { DebugTreasureRenderer } from '../world/DebugTreasureRenderer.js';
import { DugSpotRenderer } from '../world/DugSpotRenderer.js';
import { TreasureChestRenderer } from '../world/TreasureChestRenderer.js';
import { computeBoardingPOI, type ShipPose } from '../world/BoardingPOI.js';
import { WorldTerrainSampler } from '../world/terrain/TerrainSampler.js';
import { WaterFieldSystem } from '../world/water/WaterFieldSystem.js';
import { WaterShaderFilter } from '../world/water/WaterShaderFilter.js';
import { TerrainMaskFilter } from '../world/terrain/TerrainMaskFilter.js';
import type { Vec2, POI, DigFailReason } from '@plunder-pals/shared';
import {
  PLAYER_SPEED,
  PLAYER_RADIUS,
  SNAP_THRESHOLD,
  INTERP_DELAY_MS,
  worldTerrain,
  deckToWorld,
  BOARDING_HOLD_DURATION_MS,
  DEBUG_SHOW_MASK_BLUR,
  DEBUG_SHOW_WAKE,
  DEBUG_OVERLAY_ALPHA,
  DEBUG_WATER_SHADER_ENABLED,
  DEBUG_WATER_SHADER_MODE,
} from '@plunder-pals/shared';

// Lerp factor for smooth reconciliation (per second)
const RECONCILE_LERP_SPEED = 10;

// Camera pan smoothing rate (higher = faster response)
const PAN_LERP_RATE = 12;

// Land zoom level (1.0 = normal)
const LAND_ZOOM = 1.0;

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
 * LandScene - The scene where players walk around on islands/landmasses.
 * Uses world coordinates directly (north-up orientation, no rotation).
 */
export class LandScene implements IScene {
  readonly name = 'land';
  readonly container = new Container();

  // Rendering layers
  private worldLayer: Container | null = null;
  private playerLayer: Container | null = null;
  private waterFieldSystem: WaterFieldSystem | null = null;
  private waterShaderFilter: WaterShaderFilter | null = null;
  private terrainMaskFilter: TerrainMaskFilter | null = null;
  private elapsedTime: number = 0;
  private oceanRenderer: OceanRenderer | null = null;
  private terrainRenderer: WorldTerrainRenderer | null = null;
  // Map of ship renderers by shipId
  private shipRenderers: Map<string, ShipRenderer> = new Map();
  private shipPlayersContainer: Container | null = null;
  private debugTreasureRenderer: DebugTreasureRenderer | null = null;
  private dugSpotRenderer: DugSpotRenderer | null = null;
  private treasureChestRenderer: TreasureChestRenderer | null = null;

  // UI
  private label: Text | null = null;

  // Camera pan offset (smoothed)
  private panPx: Vec2 = { x: 0, y: 0 };

  // Ships interpolation (for boarding POI computation and rendering)
  private shipSnapshots: Map<string, ShipSnapshot[]> = new Map();
  private readonly maxSnapshots = 10;
  // Map of interpolated ship states
  private renderedShips: Map<string, ShipPose & { teamId: string }> = new Map();
  private unsubscribeShipsState: (() => void) | null = null;

  // Player movement
  private localPlayerSprite: Graphics | null = null;
  private localPlayerPosition: Vec2 = { x: 0, y: 0 };
  private joystick: FloatingJoystick | null = null;

  // Joystick visual feedback
  private joystickGraphics: Graphics | null = null;

  // Remote players
  private remotePlayerSprites: Map<string, Graphics> = new Map();
  private shipPlayerSprites: Map<string, Graphics> = new Map();
  private shipPlayerBuffers: Map<string, { buffer: InterpolationBuffer; shipId: string }> = new Map();

  // Server reconciliation
  private serverPositionTarget: Vec2 | null = null;

  // POI interaction system
  private poiProximity: POIProximityDetector | null = null;
  private poiRenderer: POIRenderer | null = null;
  private poiHighlight: POIHighlightRenderer | null = null;
  private currentNearestPOI: POI | RuntimePOI | null = null;
  private occupiedPOIs: Set<string> = new Set();
  private unsubscribePOIStatus: (() => void) | null = null;
  private unsubscribePOIGranted: (() => void) | null = null;

  // Callback for POI state changes (for App UI)
  private onPOIStateChange: ((poi: POI | RuntimePOI | null, occupied: boolean, actionText?: string) => void) | null = null;

  // Unsubscribe function for players state listener
  private unsubscribePlayersState: (() => void) | null = null;

  // Track joystick state for sending zero input on release
  private wasJoystickActive: boolean = false;

  // Dig state tracking
  private localPlayerIsDigging: boolean = false;
  private onDigStartCallback: ((data: { tileX: number; tileY: number; durationMs: number }) => void) | null = null;
  private onDigResult: ((result: { tileX: number; tileY: number; success: boolean; reason?: DigFailReason }) => void) | null = null;

  private unsubscribeDigStart: (() => void) | null = null;

  // Pushing state tracking
  private localPlayerIsPushing: boolean = false;
  private boardingHoldTimer: number = 0;
  private hasBoardedWithChest: boolean = false;

  // Unsubscribe function for dig result listener
  private unsubscribeDigResult: (() => void) | null = null;

  // Unsubscribe function for dug spots listener
  private unsubscribeDugSpots: (() => void) | null = null;

  enter(ctx: GameContext, _params?: unknown): void {
    // Create world layer (ocean + terrain)
    this.worldLayer = new Container();
    this.container.addChild(this.worldLayer);

    // Create WaterFieldSystem with terrain sampler
    const sampler = new WorldTerrainSampler(worldTerrain);
    this.waterFieldSystem = new WaterFieldSystem({ sampler, renderer: ctx.app.renderer });
    // Expose for debugging/export from browser console
    (window as unknown as { waterFieldSystem: WaterFieldSystem }).waterFieldSystem = this.waterFieldSystem;

    // Create ocean renderer with WaterFieldSystem
    this.oceanRenderer = new OceanRenderer(this.waterFieldSystem, {
      debugShowMaskBlur: DEBUG_SHOW_MASK_BLUR,
      debugShowWake: DEBUG_SHOW_WAKE,
      debugOverlayAlpha: DEBUG_OVERLAY_ALPHA,
    });
    this.worldLayer.addChild(this.oceanRenderer.container);

    // Load caustic texture and create water shader filter asynchronously
    this.initWaterShaderFilter();

    // Create terrain renderer
    this.terrainRenderer = new WorldTerrainRenderer(worldTerrain);
    this.worldLayer.addChild(this.terrainRenderer.container);

    // Create terrain mask filter to smooth island edges using the water mask
    this.terrainMaskFilter = new TerrainMaskFilter();
    this.terrainRenderer.container.filters = [this.terrainMaskFilter.filter];

    // Create debug treasure renderer (will be populated if debug mode is enabled)
    this.debugTreasureRenderer = new DebugTreasureRenderer();
    this.worldLayer.addChild(this.debugTreasureRenderer.container);

    // Create dug spot renderer (shows where players have dug)
    this.dugSpotRenderer = new DugSpotRenderer();
    this.worldLayer.addChild(this.dugSpotRenderer.container);

    // Create treasure chest renderer
    this.treasureChestRenderer = new TreasureChestRenderer();
    this.worldLayer.addChild(this.treasureChestRenderer.container);

    // Create container for players on ship (rendered in world space)
    this.shipPlayersContainer = new Container();
    this.worldLayer.addChild(this.shipPlayersContainer);

    // Initialize POI proximity detector (no static POIs on land, only runtime)
    this.poiProximity = new POIProximityDetector([]);

    // Initialize POI renderer (for boarding POI) - below players
    this.poiRenderer = new POIRenderer([]);
    this.worldLayer.addChild(this.poiRenderer.getContainer());

    // Initialize POI highlight renderer - below players
    this.poiHighlight = new POIHighlightRenderer();
    this.worldLayer.addChild(this.poiHighlight.getGraphics());

    // Create player layer (on top of POIs)
    this.playerLayer = new Container();
    this.worldLayer.addChild(this.playerLayer);

    // Create local player sprite
    this.localPlayerSprite = new Graphics();
    this.drawPlayerSprite();
    this.playerLayer.addChild(this.localPlayerSprite);

    // Initialize player position (will be set from server state)
    this.localPlayerPosition = { x: 0, y: 0 };

    // Create joystick with activation zone in bottom-left region
    this.setupJoystick(ctx);

    // Create joystick visual graphics
    this.joystickGraphics = new Graphics();
    this.container.addChild(this.joystickGraphics);

    // Add a label to identify the scene
    this.label = new Text({
      text: 'LAND SCENE',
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

    // Set up network state listeners
    this.setupNetworkListeners(ctx);

    // Initial camera update
    this.updateCamera(ctx, 1.0);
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

      console.log('🌊 LandScene: Water shader filter initialized');
    } catch (error) {
      console.error('🌊 LandScene: Failed to initialize water shader filter:', error);
    }
  }

  /**
   * Sets up listeners for network state changes
   */
  private setupNetworkListeners(ctx: GameContext): void {
    if (!ctx.netClient) {
      return;
    }

    // Subscribe to players state updates
    this.unsubscribePlayersState = ctx.netClient.onPlayersState((players) => {
      this.processPlayersFromMessage(ctx, players);
    });

    // Subscribe to ships state updates
    this.unsubscribeShipsState = ctx.netClient.onShipsState((ships) => {
      // Process each ship state
      ships.forEach(shipData => {
        const { shipId, x, y, heading } = shipData;

        // Initialize snapshots array if new
        if (!this.shipSnapshots.has(shipId)) {
          this.shipSnapshots.set(shipId, []);
          // Initialize rendered ship if new
          this.renderedShips.set(shipId, { x, y, heading, teamId: shipData.teamId });
        }

        // Add snapshot
        const snapshots = this.shipSnapshots.get(shipId)!;
        const last = snapshots[snapshots.length - 1];
        if (!last || x !== last.x || y !== last.y || heading !== last.heading) {
          snapshots.push({ x, y, heading, timestamp: Date.now() });
          while (snapshots.length > this.maxSnapshots) {
            snapshots.shift();
          }
        }
      });

    });

    // Set up POI network listeners
    this.setupPOIListeners(ctx);

    // Set up dig start listener
    this.unsubscribeDigStart = ctx.netClient.onDigStart((data) => {
      this.localPlayerIsDigging = true;
      if (this.onDigStartCallback) {
        this.onDigStartCallback(data);
      }
      console.log(`⛏️ Started digging at (${data.tileX}, ${data.tileY}) for ${data.durationMs}ms`);
    });

    // Set up dig result listener
    this.unsubscribeDigResult = ctx.netClient.onDigResult((result) => {
      this.localPlayerIsDigging = false;
      if (this.onDigResult) {
        this.onDigResult(result);
      }
      if (result.success) {
        console.log(`💰 Found treasure at (${result.tileX}, ${result.tileY})!`);
      } else {
        console.log(`🔍 No treasure at (${result.tileX}, ${result.tileY})${result.reason ? `: ${result.reason}` : ''}`);
      }
    });

    // Load debug treasures if available
    this.loadDebugTreasures(ctx);
  }

  /**
   * Loads debug treasure markers if debug mode is enabled
   */
  private loadDebugTreasures(ctx: GameContext): void {
    if (!ctx.netClient) return;

    // Subscribe to debug treasures (uses custom message, not schema)
    ctx.netClient.onDebugTreasures((treasures) => {
      console.log(`🔍 Debug mode: showing ${treasures.length} treasure locations`);
      this.debugTreasureRenderer?.setTreasures(treasures);
    });

    // Also check if we already have them cached
    const cached = ctx.netClient.getDebugTreasures();
    if (cached && cached.length > 0) {
      console.log(`🔍 Debug mode: showing ${cached.length} cached treasure locations`);
      this.debugTreasureRenderer?.setTreasures(cached);
    }

    // Subscribe to dug spots
    this.unsubscribeDugSpots = ctx.netClient.onDugSpot((spot) => {
      this.dugSpotRenderer?.addSpot(spot.tileX, spot.tileY);
    });
  }



  /**
   * Updates ship interpolation from snapshots
   */
  /**
   * Updates ship interpolation from snapshots for all ships
   */
  private updateShipInterpolation(): void {
    this.shipSnapshots.forEach((snapshots, shipId) => {
      if (snapshots.length === 0) return;

      const currentRendered = this.renderedShips.get(shipId);
      if (!currentRendered) return;

      // If not enough history, snap to latest
      if (snapshots.length < 2) {
        const s = snapshots[0];
        currentRendered.x = s.x;
        currentRendered.y = s.y;
        currentRendered.heading = s.heading;
        return;
      }

      const renderTime = Date.now() - INTERP_DELAY_MS;
      let older: ShipSnapshot | null = null;
      let newer: ShipSnapshot | null = null;

      for (let i = 0; i < snapshots.length - 1; i++) {
        if (snapshots[i].timestamp <= renderTime &&
          snapshots[i + 1].timestamp >= renderTime) {
          older = snapshots[i];
          newer = snapshots[i + 1];
          break;
        }
      }

      if (older && newer) {
        const duration = newer.timestamp - older.timestamp;
        const elapsed = renderTime - older.timestamp;
        const t = duration > 0 ? Math.min(1, elapsed / duration) : 1;

        currentRendered.x = older.x + (newer.x - older.x) * t;
        currentRendered.y = older.y + (newer.y - older.y) * t;

        let headingDiff = newer.heading - older.heading;
        if (headingDiff > Math.PI) headingDiff -= Math.PI * 2;
        if (headingDiff < -Math.PI) headingDiff += Math.PI * 2;
        currentRendered.heading = older.heading + headingDiff * t;
      } else {
        // Fallback to latest
        const latest = snapshots[snapshots.length - 1];
        currentRendered.x = latest.x;
        currentRendered.y = latest.y;
        currentRendered.heading = latest.heading;
      }
    });

    // Update or Create Renderers
    this.renderedShips.forEach((pose, shipId) => {
      let renderer = this.shipRenderers.get(shipId);
      if (!renderer && this.worldLayer) { // Ensure worldLayer exists
        renderer = new ShipRenderer();
        this.worldLayer.addChildAt(renderer.displayObject, this.worldLayer.getChildIndex(this.shipPlayersContainer!)); // Insert below players
        this.shipRenderers.set(shipId, renderer);
      }
      if (renderer) {
        renderer.update(pose.x, pose.y, pose.heading);
      }
    });
  }

  /**
  /**
   * Process players from custom message
   */
  private processPlayersFromMessage(
    ctx: GameContext,
    players: Array<{ id: string; shipId: string; deckX: number; deckY: number; worldX: number; worldY: number; heading: number; mode: string; surface: string; isPushing?: boolean }>
  ): void {
    const currentPlayerIds = new Set<string>();

    for (const player of players) {
      currentPlayerIds.add(player.id);

      if (player.id === ctx.localPlayerId) {
        // Update local player position from server (reconciliation)
        // Only update if player is on land
        if (player.surface === 'land') {
          this.handleServerPositionUpdate({ x: player.worldX, y: player.worldY });
          // Update pushing state
          this.localPlayerIsPushing = !!player.isPushing;
        }
      } else {
        // Handle remote players on land
        if (player.surface === 'land') {
          if (!this.remotePlayerSprites.has(player.id)) {
            this.createRemotePlayerSprite(player.id);
            const buffer = new InterpolationBuffer();
            buffer.push(player.worldX, player.worldY, Date.now());
            ctx.interpolationBuffers.set(player.id, buffer);
          } else {
            const buf = ctx.interpolationBuffers.get(player.id);
            if (buf) {
              buf.push(player.worldX, player.worldY, Date.now());
            }
          }

          const sprite = this.remotePlayerSprites.get(player.id);
          if (sprite) {
            sprite.rotation = player.heading;
          }

          // Remove from ship sprites if they switched surfaces
          if (this.shipPlayerSprites.has(player.id)) {
            this.removeShipPlayerSprite(player.id);
          }
        } else if (player.surface === 'ship') {
          // Handle players on ship (render in world space)
          // Store deck coordinates in interpolation buffer, transform to world in update
          if (!this.shipPlayerSprites.has(player.id)) {
            this.createShipPlayerSprite(player.id);
            // Create interpolation buffer for smooth movement (stores deck coords)
            const buffer = new InterpolationBuffer();
            buffer.push(player.deckX, player.deckY, Date.now());
            // Store shipId with the buffer to know which ship to anchor to
            this.shipPlayerBuffers.set(player.id, { buffer, shipId: player.shipId });
          } else {
            // Update interpolation buffer with deck coordinates
            const data = this.shipPlayerBuffers.get(player.id);
            if (data) {
              if (data.shipId !== player.shipId) {
                // Player switched ships? Update shipId
                data.shipId = player.shipId;
              }
              data.buffer.push(player.deckX, player.deckY, Date.now());
            }
          }

          const sprite = this.shipPlayerSprites.get(player.id);
          if (sprite) {
            // Calculate rotation relative to the ship they are on
            let shipHeading = 0;
            if (player.shipId) {
              const shipRenderer = this.renderedShips.get(player.shipId);
              if (shipRenderer) {
                shipHeading = shipRenderer.heading;
              }
            }
            sprite.rotation = player.heading + shipHeading;
          }

          // Remove from land sprites if they switched surfaces
          if (this.remotePlayerSprites.has(player.id)) {
            this.removeRemotePlayerSprite(player.id);
            ctx.interpolationBuffers.delete(player.id);
          }
        }
      }
    }

    // Remove sprites for players no longer in state
    this.remotePlayerSprites.forEach((_, sessionId) => {
      if (!currentPlayerIds.has(sessionId)) {
        this.removeRemotePlayerSprite(sessionId);
        ctx.interpolationBuffers.delete(sessionId);
      }
    });

    this.shipPlayerSprites.forEach((_, sessionId) => {
      if (!currentPlayerIds.has(sessionId)) {
        this.removeShipPlayerSprite(sessionId);
      }
    });
  }

  /**
   * Sets up listeners for POI status changes
   */
  private setupPOIListeners(ctx: GameContext): void {
    if (!ctx.netClient) return;

    this.unsubscribePOIStatus = ctx.netClient.onPOIStatus((status) => {
      if (status.occupied) {
        this.occupiedPOIs.add(status.poiId);
      } else {
        this.occupiedPOIs.delete(status.poiId);
      }
      this.poiProximity?.setOccupiedPOIs(this.occupiedPOIs);

      if (this.currentNearestPOI?.id === status.poiId) {
        this.poiHighlight?.setHighlightedPOI(this.currentNearestPOI, status.occupied);
        this.notifyPOIStateChange();
      }
    });

    // Listen for POI granted (boarding transitions)
    this.unsubscribePOIGranted = ctx.netClient.onPOIGranted((poiId) => {
      // Boarding POI granted - scene switch will happen via state change
      console.log(`⚓ POI granted: ${poiId}`);
    });
  }

  exit(ctx: GameContext): void {
    // Clean up listeners
    this.unsubscribePlayersState?.();
    this.unsubscribePlayersState = null;

    this.unsubscribeShipsState?.();
    this.unsubscribeShipsState = null;

    this.unsubscribePOIStatus?.();
    this.unsubscribePOIGranted?.();
    this.unsubscribePOIStatus = null;
    this.unsubscribePOIGranted = null;

    this.unsubscribeDigResult?.();
    this.unsubscribeDigResult = null;

    this.unsubscribeDigStart?.();
    this.unsubscribeDigStart = null;

    // Reset dig state
    // Reset dig state
    this.localPlayerIsDigging = false;

    // Reset pushing/boarding state
    this.localPlayerIsPushing = false;
    this.boardingHoldTimer = 0;
    this.hasBoardedWithChest = false;

    // Clean up POI systems
    this.poiHighlight?.destroy();
    this.poiHighlight = null;
    this.poiRenderer?.destroy();
    this.poiRenderer = null;
    this.poiProximity = null;
    this.currentNearestPOI = null;
    this.occupiedPOIs.clear();

    // Clean up joystick
    if (this.joystick) {
      this.joystick.destroy();
      this.joystick = null;
    }

    if (this.joystickGraphics) {
      this.joystickGraphics.destroy();
      this.joystickGraphics = null;
    }

    // Clean up player sprite
    if (this.localPlayerSprite) {
      this.localPlayerSprite.destroy();
      this.localPlayerSprite = null;
    }

    // Clean up remote player sprites
    this.remotePlayerSprites.forEach((sprite) => sprite.destroy());
    this.remotePlayerSprites.clear();

    // Clean up ship player sprites
    this.shipPlayerSprites.forEach((sprite) => sprite.destroy());
    this.shipPlayerSprites.clear();
    this.shipPlayerBuffers.clear();

    // Clean up ship renderers
    this.shipRenderers.forEach(renderer => renderer.destroy());
    this.shipRenderers.clear();

    // Clean up ship players container
    if (this.shipPlayersContainer) {
      this.shipPlayersContainer.destroy();
      this.shipPlayersContainer = null;
    }

    // Clean up renderers
    if (this.oceanRenderer) {
      this.oceanRenderer.destroy();
      this.oceanRenderer = null;
    }

    // Clean up water field system
    if (this.waterFieldSystem) {
      this.waterFieldSystem.destroy();
      this.waterFieldSystem = null;
    }

    // Clean up water shader filter
    if (this.waterShaderFilter) {
      this.waterShaderFilter.destroy();
      this.waterShaderFilter = null;
    }

    // Clean up terrain mask filter
    if (this.terrainMaskFilter) {
      this.terrainMaskFilter.destroy();
      this.terrainMaskFilter = null;
    }

    if (this.terrainRenderer) {
      this.terrainRenderer.destroy();
      this.terrainRenderer = null;
    }

    if (this.debugTreasureRenderer) {
      this.debugTreasureRenderer.destroy();
      this.debugTreasureRenderer = null;
    }

    if (this.dugSpotRenderer) {
      this.dugSpotRenderer.destroy();
      this.dugSpotRenderer = null;
    }

    if (this.treasureChestRenderer) {
      this.treasureChestRenderer.destroy();
      this.treasureChestRenderer = null;
    }

    this.unsubscribeDugSpots?.();
    this.unsubscribeDugSpots = null;

    // Clean up layers
    if (this.playerLayer) {
      this.playerLayer.destroy();
      this.playerLayer = null;
    }

    if (this.worldLayer) {
      this.worldLayer.destroy();
      this.worldLayer = null;
    }

    // Clear interpolation buffers
    ctx.interpolationBuffers.clear();

    // Clear ship snapshots
    this.shipSnapshots.clear();
    this.renderedShips.clear();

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

    // Update ship interpolation (for boarding POI and ship rendering)
    this.updateShipInterpolation();

    // Update water field system with player position as focus (no wake on land)
    const focusWorld = { x: this.localPlayerPosition.x, y: this.localPlayerPosition.y };
    this.waterFieldSystem?.update(dt, focusWorld);

    // Update ocean renderer
    this.oceanRenderer?.update(dt);

    // Update water shader filter
    this.elapsedTime += dt;
    if (this.waterShaderFilter && this.waterFieldSystem) {
      this.waterShaderFilter.setTime(this.elapsedTime);
      this.waterShaderFilter.setWindow(
        this.waterFieldSystem.originWorld,
        this.waterFieldSystem.worldSize
      );
      
      // LandScene has north-up camera (no rotation), so heading is 0
      this.waterShaderFilter.setShipPose(
        this.localPlayerPosition.x,
        this.localPlayerPosition.y,
        0 // No rotation in land scene
      );
      
      // Pass screen size and resolution
      this.waterShaderFilter.setScreenSize(
        ctx.app.screen.width,
        ctx.app.screen.height,
        ctx.app.renderer.resolution
      );
      
      // Calculate the world coordinate at screen center from the smoothed panPx
      // Camera transform: worldLayer.position = panPx, so screen center maps to:
      // centerWorld = (screenCenter - panPx) / zoom
      const screenCenterX = ctx.app.screen.width / 2;
      const screenCenterY = ctx.app.screen.height / 2;
      const centerWorldX = (screenCenterX - this.panPx.x) / LAND_ZOOM;
      const centerWorldY = (screenCenterY - this.panPx.y) / LAND_ZOOM;
      this.waterShaderFilter.setCenterWorld(centerWorldX, centerWorldY);
      
      // Pass the zoom level
      this.waterShaderFilter.setZoom(LAND_ZOOM);
      
      // Refresh textures (wake changes each frame)
      this.waterShaderFilter.setTextures(
        this.waterFieldSystem.maskTexture_debug,
        this.waterFieldSystem.maskBlurTexture,
        this.waterFieldSystem.wakeTexture
      );
    }

    // Update terrain mask filter with same uniforms as water shader
    if (this.terrainMaskFilter && this.waterFieldSystem) {
      const screenCenterX = ctx.app.screen.width / 2;
      const screenCenterY = ctx.app.screen.height / 2;
      const centerWorldX = (screenCenterX - this.panPx.x) / LAND_ZOOM;
      const centerWorldY = (screenCenterY - this.panPx.y) / LAND_ZOOM;
      
      this.terrainMaskFilter.setWindow(
        this.waterFieldSystem.originWorld.x,
        this.waterFieldSystem.originWorld.y,
        this.waterFieldSystem.worldSize
      );
      this.terrainMaskFilter.setCenterWorld(centerWorldX, centerWorldY);
      this.terrainMaskFilter.setZoom(LAND_ZOOM);
      this.terrainMaskFilter.setShipHeading(0); // No rotation in land scene
      this.terrainMaskFilter.setScreenSize(
        ctx.app.screen.width,
        ctx.app.screen.height,
        ctx.app.renderer.resolution
      );
      this.terrainMaskFilter.setMaskBlurTexture(this.waterFieldSystem.maskBlurTexture);
      this.terrainMaskFilter.setTime(this.elapsedTime);
    }

    // Update boarding POI
    this.updateBoardingPOI();

    // Update boarding hold logic
    this.updateBoardingLogic(ctx, dt);

    // Update POI proximity detection
    this.updatePOIProximity();

    // Update POI highlight animation
    this.poiHighlight?.update(dt);

    // Update debug treasure animation
    this.debugTreasureRenderer?.update(dt);

    // Update treasure chests from server state
    this.updateTreasureChests(ctx, dt);

    // Update camera to follow player
    this.updateCamera(ctx, dt);

    // Update joystick activation zone
    this.updateJoystickZone(ctx);

    // Update joystick visual feedback
    this.updateJoystickVisuals();

    // Update network client
    if (ctx.netClient) {
      ctx.netClient.update(dt * 1000);
    }
  }

  /**
  /**
   * Updates the boarding POI based on closest ship position
   */
  private updateBoardingPOI(): void {
    // Find closest valid boarding POI among all ships
    let bestBoardingState: { visible: boolean; poi: RuntimePOI | null; dist: number } = { visible: false, poi: null, dist: Infinity };

    this.renderedShips.forEach((shipPose) => {
      const boardingState = computeBoardingPOI(
        'land',
        shipPose, // Use specific ship pose
        this.localPlayerPosition,
        worldTerrain,
        undefined,
        this.localPlayerIsPushing
      );

      if (boardingState.visible && boardingState.poi) {
        const dx = this.localPlayerPosition.x - boardingState.poi.x;
        const dy = this.localPlayerPosition.y - boardingState.poi.y;
        const d = dx * dx + dy * dy;

        if (d < bestBoardingState.dist) {
          bestBoardingState = { visible: true, poi: boardingState.poi, dist: d };
        }
      }
    });

    if (bestBoardingState.visible && bestBoardingState.poi) {
      this.poiProximity?.setRuntimePOIs([bestBoardingState.poi]);
      this.poiRenderer?.setRuntimePOIs([bestBoardingState.poi]);
    } else {
      this.poiProximity?.setRuntimePOIs([]);
      this.poiRenderer?.setRuntimePOIs([]);
    }
  }



  /**
   * Updates logic for holding to board with chest
   */
  private updateBoardingLogic(ctx: GameContext, dt: number): void {
    if (!this.poiRenderer || !ctx.netClient) return;

    // Reset if we already boarded this session (wait for state change/reset)
    if (this.hasBoardedWithChest) {
      // If we're no longer pushing, reset the flag so we can board again if we find another chest
      if (!this.localPlayerIsPushing) {
        this.hasBoardedWithChest = false;
      }
      return;
    }

    // Check if we are pushing and near the boarding POI
    const isPushing = this.localPlayerIsPushing;
    const isNearBoarding = this.currentNearestPOI?.id === 'boarding';

    if (isPushing && isNearBoarding) {
      // Increase timer
      this.boardingHoldTimer += dt * 1000;
      const progress = this.boardingHoldTimer / BOARDING_HOLD_DURATION_MS;
      this.poiRenderer.setBoardingProgress(progress);

      if (this.boardingHoldTimer >= BOARDING_HOLD_DURATION_MS) {
        // Trigger boarding
        console.log('📦 Auto-boarding with chest!');
        ctx.netClient.boardWithChest();
        this.boardingHoldTimer = 0;
        this.poiRenderer.setBoardingProgress(0);
        this.hasBoardedWithChest = true; // Prevent multiple triggers
      }
    } else {
      // Reset timer if condition lost
      if (this.boardingHoldTimer > 0) {
        this.boardingHoldTimer = 0;
        this.poiRenderer.setBoardingProgress(0);
      }
    }
  }

  /**
   * Updates POI proximity detection and highlight
   */
  private updatePOIProximity(): void {
    if (!this.poiProximity) return;

    const state = this.poiProximity.detect(this.localPlayerPosition);

    if (state.nearestPOI?.id !== this.currentNearestPOI?.id) {
      this.currentNearestPOI = state.nearestPOI;
      const isOccupied = state.nearestPOI ? this.occupiedPOIs.has(state.nearestPOI.id) : false;
      this.poiHighlight?.setHighlightedPOI(state.nearestPOI, isOccupied);
      this.notifyPOIStateChange();
    }
  }

  /**
   * Notifies listeners of POI state changes
   */
  private notifyPOIStateChange(): void {
    if (this.onPOIStateChange) {
      const isOccupied = this.currentNearestPOI ? this.occupiedPOIs.has(this.currentNearestPOI.id) : false;
      const actionText = this.currentNearestPOI && this.poiProximity?.isRuntimePOI(this.currentNearestPOI)
        ? (this.currentNearestPOI as RuntimePOI).actionText
        : undefined;
      this.onPOIStateChange(this.currentNearestPOI, isOccupied, actionText);
    }
  }

  /**
   * Updates local player position based on joystick input
   */
  private updateLocalPlayer(ctx: GameContext, dt: number): void {
    if (!this.joystick || !this.localPlayerSprite) return;

    const state = this.joystick.getState();
    const isJoystickActive = state.active;
    const isMoving = state.active && (state.vec.x !== 0 || state.vec.y !== 0);

    // Send input to server
    if (ctx.netClient) {
      if (isMoving) {
        ctx.netClient.sendMove(state.vec);
      } else if (this.wasJoystickActive && !isJoystickActive) {
        ctx.netClient.sendMove({ x: 0, y: 0 });
      }
    }

    this.wasJoystickActive = isJoystickActive;

    if (isMoving) {
      // Calculate movement delta (client-side prediction)
      const moveX = state.vec.x * PLAYER_SPEED * dt;
      const moveY = state.vec.y * PLAYER_SPEED * dt;

      // Apply movement (no client-side collision - server is authoritative)
      this.localPlayerPosition.x += moveX;
      this.localPlayerPosition.y += moveY;

      // Update sprite position
      this.localPlayerSprite.x = this.localPlayerPosition.x;
      this.localPlayerSprite.y = this.localPlayerPosition.y;

      // Update sprite rotation
      this.localPlayerSprite.rotation = Math.atan2(state.vec.y, state.vec.x) + Math.PI / 2;
    }
  }

  /**
   * Handles server position update for reconciliation
   */
  private handleServerPositionUpdate(serverPos: Vec2): void {
    const dx = serverPos.x - this.localPlayerPosition.x;
    const dy = serverPos.y - this.localPlayerPosition.y;
    const errorDistance = Math.sqrt(dx * dx + dy * dy);

    if (errorDistance > SNAP_THRESHOLD) {
      this.localPlayerPosition = { ...serverPos };
      if (this.localPlayerSprite) {
        this.localPlayerSprite.x = serverPos.x;
        this.localPlayerSprite.y = serverPos.y;
      }
      this.serverPositionTarget = null;
    } else if (errorDistance > 1) {
      this.serverPositionTarget = { ...serverPos };
    }
  }

  /**
   * Applies smooth reconciliation toward server position
   */
  private reconcileWithServer(dt: number): void {
    if (!this.serverPositionTarget || !this.localPlayerSprite) return;

    const lerpFactor = Math.min(1, RECONCILE_LERP_SPEED * dt);

    this.localPlayerPosition.x += (this.serverPositionTarget.x - this.localPlayerPosition.x) * lerpFactor;
    this.localPlayerPosition.y += (this.serverPositionTarget.y - this.localPlayerPosition.y) * lerpFactor;

    this.localPlayerSprite.x = this.localPlayerPosition.x;
    this.localPlayerSprite.y = this.localPlayerPosition.y;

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

    // Update ship players - interpolate deck coords then transform to world
    this.shipPlayerBuffers.forEach((data, playerId) => {
      const sprite = this.shipPlayerSprites.get(playerId);
      if (!sprite) return;

      const deckPos = data.buffer.getInterpolatedPosition(renderTime);
      if (deckPos && data.shipId) {
        const shipPose = this.renderedShips.get(data.shipId);
        if (shipPose) {
          // Transform interpolated deck position to world coordinates
          const worldPos = deckToWorld(
            deckPos.x,
            deckPos.y,
            shipPose.x,
            shipPose.y,
            shipPose.heading
          );
          sprite.x = worldPos.x;
          sprite.y = worldPos.y;
        }
      }
    });
  }

  /**
   * Creates a sprite for a remote player
   */
  private createRemotePlayerSprite(playerId: string): void {
    if (this.remotePlayerSprites.has(playerId) || !this.playerLayer) return;

    const sprite = new Graphics();

    sprite.circle(0, 0, PLAYER_RADIUS);
    sprite.fill({ color: 0xFF6600 });
    sprite.stroke({ color: 0xCC4400, width: 2 });

    sprite.poly([
      { x: 0, y: -PLAYER_RADIUS - 4 },
      { x: -4, y: -PLAYER_RADIUS + 2 },
      { x: 4, y: -PLAYER_RADIUS + 2 },
    ]);
    sprite.fill({ color: 0xFF6600 });

    this.playerLayer.addChild(sprite);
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
   * Creates a sprite for a player on the ship (rendered in world space)
   */
  private createShipPlayerSprite(playerId: string): void {
    if (this.shipPlayerSprites.has(playerId) || !this.shipPlayersContainer) return;

    const sprite = new Graphics();

    // Orange for remote players on ship
    sprite.circle(0, 0, PLAYER_RADIUS);
    sprite.fill({ color: 0xFF6600 });
    sprite.stroke({ color: 0xCC4400, width: 2 });

    sprite.poly([
      { x: 0, y: -PLAYER_RADIUS - 4 },
      { x: -4, y: -PLAYER_RADIUS + 2 },
      { x: 4, y: -PLAYER_RADIUS + 2 },
    ]);
    sprite.fill({ color: 0xFF6600 });

    this.shipPlayersContainer.addChild(sprite);
    this.shipPlayerSprites.set(playerId, sprite);
  }

  /**
   * Removes a ship player sprite
   */
  private removeShipPlayerSprite(playerId: string): void {
    const sprite = this.shipPlayerSprites.get(playerId);
    if (sprite) {
      sprite.destroy();
      this.shipPlayerSprites.delete(playerId);
    }
    this.shipPlayerBuffers.delete(playerId);
  }

  /**
   * Updates camera to follow the local player.
   * North-up orientation (no rotation).
   */
  private updateCamera(ctx: GameContext, dt: number): void {
    if (!this.worldLayer) return;

    const screenCenterX = ctx.app.screen.width / 2;
    const screenCenterY = ctx.app.screen.height / 2;

    // Compute desired pan offset to center camera on player
    const desiredPanX = screenCenterX - this.localPlayerPosition.x * LAND_ZOOM;
    const desiredPanY = screenCenterY - this.localPlayerPosition.y * LAND_ZOOM;

    // Smooth pan using exponential interpolation
    const alpha = 1 - Math.exp(-dt * PAN_LERP_RATE);
    this.panPx.x += (desiredPanX - this.panPx.x) * alpha;
    this.panPx.y += (desiredPanY - this.panPx.y) * alpha;

    // Apply transform to world layer (no rotation - north-up)
    this.worldLayer.position.x = this.panPx.x;
    this.worldLayer.position.y = this.panPx.y;
    this.worldLayer.scale.set(LAND_ZOOM);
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

    this.joystickGraphics.circle(center.x, center.y, maxRadius);
    this.joystickGraphics.fill({ color: 0x000000, alpha: 0.3 });
    this.joystickGraphics.stroke({ color: 0xFFFFFF, width: 2, alpha: 0.5 });

    const dx = current.x - center.x;
    const dy = current.y - center.y;
    const dist = Math.sqrt(dx * dx + dy * dy);

    let knobX = current.x;
    let knobY = current.y;

    if (dist > maxRadius) {
      knobX = center.x + (dx / dist) * maxRadius;
      knobY = center.y + (dy / dist) * maxRadius;
    }

    const knobRadius = maxRadius * 0.4;
    this.joystickGraphics.circle(knobX, knobY, knobRadius);
    this.joystickGraphics.fill({ color: 0xFFFFFF, alpha: 0.7 });
  }

  /**
   * Sets up the floating joystick with activation zone
   */
  private setupJoystick(ctx: GameContext): void {
    const zone: ActivationZone = {
      x: 0,
      y: ctx.app.screen.height / 2,
      width: ctx.app.screen.width / 2,
      height: ctx.app.screen.height / 2,
    };

    this.joystick = new FloatingJoystick(
      ctx.app.canvas as HTMLCanvasElement,
      zone,
      50,
      0.1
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
   * Draws the local player sprite as a colored circle
   */
  private drawPlayerSprite(): void {
    if (!this.localPlayerSprite) return;

    this.localPlayerSprite.clear();

    // Draw player circle (cyan for land player to distinguish from deck)
    this.localPlayerSprite.circle(0, 0, PLAYER_RADIUS);
    this.localPlayerSprite.fill({ color: 0x00FFFF });
    this.localPlayerSprite.stroke({ color: 0x008888, width: 2 });

    // Draw direction indicator
    this.localPlayerSprite.poly([
      { x: 0, y: -PLAYER_RADIUS - 4 },
      { x: -4, y: -PLAYER_RADIUS + 2 },
      { x: 4, y: -PLAYER_RADIUS + 2 },
    ]);
    this.localPlayerSprite.fill({ color: 0x00FFFF });
  }

  /**
   * Returns the current nearest POI
   */
  getNearestPOI(): POI | RuntimePOI | null {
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
    // Boarding POI is non-exclusive, so no occupied check needed
    ctx.netClient.sendPOIInteract(this.currentNearestPOI.id);
  }

  /**
   * Sets a callback for POI state changes
   */
  setOnPOIStateChange(callback: ((poi: POI | RuntimePOI | null, occupied: boolean, actionText?: string) => void) | null): void {
    this.onPOIStateChange = callback;
    if (callback) {
      this.notifyPOIStateChange();
    }
  }

  /**
   * Returns the local player position
   */
  getLocalPlayerPosition(): Vec2 {
    return { ...this.localPlayerPosition };
  }

  /**
   * Starts a dig action at the player's current position
   */
  startDig(ctx: GameContext): void {
    if (!ctx.netClient) return;
    ctx.netClient.sendStartDig();
  }

  /**
   * Returns whether the local player is currently digging
   */
  isDigging(): boolean {
    return this.localPlayerIsDigging;
  }

  /**
   * Sets a callback for dig start events
   */
  setOnDigStart(callback: ((data: { tileX: number; tileY: number; durationMs: number }) => void) | null): void {
    this.onDigStartCallback = callback;
  }

  /**
   * Sets a callback for dig result events
   */
  setOnDigResult(callback: ((result: { tileX: number; tileY: number; success: boolean; reason?: DigFailReason }) => void) | null): void {
    this.onDigResult = callback;
  }

  /**
   * Sets the debug treasure locations to render
   */
  setDebugTreasures(treasures: Array<{ islandId: number; tileX: number; tileY: number }>): void {
    this.debugTreasureRenderer?.setTreasures(treasures);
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
}
