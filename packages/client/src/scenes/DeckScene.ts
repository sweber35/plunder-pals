import { Container, Text, Graphics, Sprite, Assets } from 'pixi.js';
import type { IScene } from '../game/SceneManager';
import type { GameContext } from '../game/GameContext';
import { TilemapRenderer } from '../world/TilemapRenderer';
import { POIRenderer } from '../world/POIRenderer';
import { POIHighlightRenderer } from '../world/POIHighlightRenderer';
import { CollisionSystem } from '../world/CollisionSystem';
import { FloatingJoystick, type ActivationZone } from '../input/FloatingJoystick';
import { POIProximityDetector, type RuntimePOI } from '../input/POIProximityDetector';
import { InterpolationBuffer } from '../net/InterpolationBuffer';
import type { WorldData, Vec2, POI } from '@plunder-pals/shared';
import { PLAYER_SPEED, PLAYER_RADIUS, TILE_SIZE, SNAP_THRESHOLD, INTERP_DELAY_MS, worldTerrain, deckToWorld, DEBUG_SHOW_MASK_BLUR, DEBUG_SHOW_WAKE, DEBUG_OVERLAY_ALPHA, DEBUG_WATER_SHADER_ENABLED, DEBUG_WATER_SHADER_MODE } from '@plunder-pals/shared';
import { OceanRenderer } from '../world/OceanRenderer';
import { WorldTerrainRenderer } from '../world/WorldTerrainRenderer';
import { TreasureChestRenderer } from '../world/TreasureChestRenderer';
import { ShipRenderer } from '../world/ShipRenderer';
import { applyWorldCamera, type ShipPose } from '../world/ShipCamera';
import { computeBoardingPOI } from '../world/BoardingPOI';
import { WorldTerrainSampler } from '../world/terrain/TerrainSampler';
import { WaterFieldSystem } from '../world/water/WaterFieldSystem';
import { WaterShaderFilter } from '../world/water/WaterShaderFilter';
import { TerrainMaskFilter } from '../world/terrain/TerrainMaskFilter';

// Import the hardcoded ship deck data
import shipDeckData from '../assets/shipDeck.json';

// Lerp factor for smooth reconciliation (per second)
const RECONCILE_LERP_SPEED = 10;

// Deck-local ship origin (center of 320x320 deck)
const SHIP_ORIGIN_X = 160;
const SHIP_ORIGIN_Y = 160;

// Camera pan smoothing rate (higher = faster response)
const PAN_LERP_RATE = 12;

// Deck zoom level (1.0 = normal)
const DECK_ZOOM = 1.0;

/**
 * Rotate a 2D vector by an angle (radians)
 */
function rotate(v: { x: number; y: number }, ang: number): { x: number; y: number } {
  const c = Math.cos(ang);
  const s = Math.sin(ang);
  return { x: v.x * c - v.y * s, y: v.x * s + v.y * c };
}

/**
 * Compute the world coordinate that is currently at screen center.
 * This accounts for camera pan when the player walks on deck.
 * 
 * The camera transform is: screen = screenCenter + panPx + rotate(-heading) * (world - shipPos) * zoom
 * Solving for the world point at screenCenter gives us:
 * centerWorld = shipPos - rotate(+heading) * (panPx / zoom)
 */
function computeCenterWorld(
  ship: { x: number; y: number; heading: number },
  panPx: { x: number; y: number },
  zoom: number
): { x: number; y: number } {
  const panWorld = { x: panPx.x / zoom, y: panPx.y / zoom };
  const r = rotate(panWorld, ship.heading);
  return { x: ship.x - r.x, y: ship.y - r.y };
}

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

  // Two-layer rendering: worldLayer (behind) and deckLayer (front)
  private worldLayer: Container | null = null;
  private deckLayer: Container | null = null;
  private oceanRenderer: OceanRenderer | null = null;
  private waterFieldSystem: WaterFieldSystem | null = null;
  private waterShaderFilter: WaterShaderFilter | null = null;
  private terrainMaskFilter: TerrainMaskFilter | null = null;
  private elapsedTime: number = 0;
  private terrainRenderer: WorldTerrainRenderer | null = null;
  private treasureChestRenderer: TreasureChestRenderer | null = null;

  // Wake trail buffer - stores recent ship positions for procedural wake rendering
  private wakeTrail: Array<{ x: number; y: number; heading: number }> = [];
  private readonly maxWakeTrailPoints = 32;
  private wakeTrailAccumulator = 0;  // Time accumulator for spacing trail points
  private readonly wakeTrailInterval = 0.05;  // Seconds between trail points (20 per second)
  private wakeDecayTimer = 0;  // Timer for gradual wake decay when stationary
  private lastShipPose = { x: 0, y: 0, heading: 0 };  // Track last ship pose for movement/rotation detection

  // Camera pan offset (smoothed)
  private panPx: Vec2 = { x: 0, y: 0 };

  // Ship interpolation (for world layer transform)
  private shipSnapshots: ShipSnapshot[] = [];
  private readonly maxSnapshots = 10;
  private renderedShip: ShipPose = { x: 0, y: 0, heading: 0 };
  private currentShipId: string | null = null;
  private unsubscribeShipState: (() => void) | null = null;

  // Player movement
  private localPlayerSprite: Graphics | null = null;
  private localPlayerPosition: Vec2 = { x: 0, y: 0 };
  private collisionSystem: CollisionSystem | null = null;
  private joystick: FloatingJoystick | null = null;

  // Joystick visual feedback
  private joystickGraphics: Graphics | null = null;

  // Debug zone overlay
  private debugZoneOverlay: Graphics | null = null;

  // Remote players on same ship (deck coords)
  private remotePlayerSprites: Map<string, Graphics> = new Map();
  // Players on land (world coords)
  private landPlayerSprites: Map<string, Graphics> = new Map();
  private landPlayerBuffers: Map<string, InterpolationBuffer> = new Map();
  // Players on OTHER ships (deck coords, transformed to world using their ship's pose)
  private otherShipPlayerSprites: Map<string, Graphics> = new Map();
  private otherShipPlayerBuffers: Map<string, { buffer: InterpolationBuffer; shipId: string; latestHeading: number }> = new Map();
  // All ship poses (for cross-ship rendering)
  private allShipPoses: Map<string, ShipPose> = new Map();
  // Ship renderers for OTHER ships (rendered in world layer)
  private otherShipRenderers: Map<string, ShipRenderer> = new Map();
  // Snapshots for OTHER ships (for interpolation)
  private otherShipSnapshots: Map<string, ShipSnapshot[]> = new Map();
  private playersContainer: Container | null = null;

  // Server reconciliation
  private serverPositionTarget: Vec2 | null = null;

  // POI interaction system
  private poiProximity: POIProximityDetector | null = null;
  private poiHighlight: POIHighlightRenderer | null = null;
  private currentNearestPOI: POI | RuntimePOI | null = null;
  private occupiedPOIs: Set<string> = new Set();
  private unsubscribePOIStatus: (() => void) | null = null;
  private unsubscribePOIGranted: (() => void) | null = null;

  // Callback for POI state changes (for App UI)
  private onPOIStateChange: ((poi: POI | RuntimePOI | null, occupied: boolean, actionText?: string) => void) | null = null;

  // Store position when leaving scene (for restoration when returning)
  private static savedPlayerPosition: Vec2 | null = null;

  // Unsubscribe function for players state listener
  private unsubscribePlayersState: (() => void) | null = null;

  // Track joystick state for sending zero input on release
  private wasJoystickActive: boolean = false;

  // Debug mask preview sprite (shows mask texture in corner of screen)
  private debugMaskPreview: Sprite | null = null;

  enter(ctx: GameContext, _params?: unknown): void {
    // Enable sortable children for zIndex to work
    this.container.sortableChildren = true;

    // Load world data from hardcoded JSON
    const worldData: WorldData = shipDeckData as WorldData;

    // Store world data in context for other systems to use
    ctx.worldData = worldData;

    // Create world layer (behind) - shows ocean/grid, rotates with ship heading
    this.worldLayer = new Container();
    this.worldLayer.sortableChildren = true; // Enable zIndex sorting
    this.container.addChild(this.worldLayer);

    // Create ocean renderer and add to world layer
    // Size ocean to match terrain dimensions (with some padding)
    const sampler = new WorldTerrainSampler(worldTerrain);
    this.waterFieldSystem = new WaterFieldSystem({ sampler, renderer: ctx.app.renderer });
    // Expose for debugging/export from browser console
    (window as unknown as { waterFieldSystem: WaterFieldSystem }).waterFieldSystem = this.waterFieldSystem;
    this.oceanRenderer = new OceanRenderer(this.waterFieldSystem, {
      // Temporarily disable debug overlays until shader is working
      debugShowMaskBlur: false,
      debugShowWake: false,
      debugOverlayAlpha: DEBUG_OVERLAY_ALPHA,
    });
    // Expose ocean renderer for debugging
    (window as unknown as { oceanRenderer: OceanRenderer }).oceanRenderer = this.oceanRenderer;
    this.worldLayer.addChild(this.oceanRenderer.container);

    // Load caustic texture and create water shader filter asynchronously
    this.initWaterShaderFilter();

    // Create terrain renderer (islands/landmasses) - added after ocean so terrain renders on top
    this.terrainRenderer = new WorldTerrainRenderer(worldTerrain);
    this.worldLayer.addChild(this.terrainRenderer.container);

    // Terrain mask filter disabled for now - shoreline smoothing needs more work
    // this.terrainMaskFilter = new TerrainMaskFilter();
    // this.terrainRenderer.container.filters = [this.terrainMaskFilter.filter];

    // Create treasure chest renderer (renders chests on land in world coordinates)
    this.treasureChestRenderer = new TreasureChestRenderer();
    this.worldLayer.addChild(this.treasureChestRenderer.container);

    // Create deck layer (front) - shows tilemap, players, POIs
    // Does NOT rotate (player rotates with ship)
    this.deckLayer = new Container();
    this.container.addChild(this.deckLayer);

    // Create tilemap renderer
    this.tilemapRenderer = new TilemapRenderer(worldData.tilemap);
    this.deckLayer.addChild(this.tilemapRenderer.getContainer());

    // Create POI renderer (below players)
    this.poiRenderer = new POIRenderer(worldData.pois);
    this.deckLayer.addChild(this.poiRenderer.getContainer());

    // Create collision system
    this.collisionSystem = new CollisionSystem(worldData.tilemap);

    // Initialize POI proximity detector
    this.poiProximity = new POIProximityDetector(worldData.pois);

    // Initialize POI highlight renderer (below players)
    this.poiHighlight = new POIHighlightRenderer();
    this.deckLayer.addChild(this.poiHighlight.getGraphics());

    // Create players container (for remote players) - above POIs
    this.playersContainer = new Container();
    this.deckLayer.addChild(this.playersContainer);

    // Create local player sprite (colored circle) - above remote players
    this.localPlayerSprite = new Graphics();
    this.drawPlayerSprite();
    this.deckLayer.addChild(this.localPlayerSprite);

    // Initialize player position - use server position if player already exists, otherwise center
    this.initializePlayerPosition(ctx, worldData);

    // Create joystick with activation zone in bottom-left region
    this.setupJoystick(ctx);

    // Create joystick visual graphics (added to main container, not deck layer)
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

    // Debug mask preview removed - was for debugging mask texture generation

    // Initial camera update (use large dt for instant positioning)
    this.updateCamera(ctx, 1.0);

    // Set up network state listeners if connected
    this.setupNetworkListeners(ctx);
  }

  /**
   * Sets up listeners for network state changes
   */
  private setupNetworkListeners(ctx: GameContext): void {
    if (!ctx.netClient) {
      console.log(`📍 setupNetworkListeners: No netClient available`);
      // Initialize with default ship pose
      this.renderedShip = { x: 0, y: 0, heading: 0 };
      this.pushShipSnapshot(0, 0, 0);
      return;
    }

    console.log(`📍 setupNetworkListeners: Setting up players state listener`);

    // Use custom message for player state updates (workaround for schema sync issue)
    this.unsubscribePlayersState = ctx.netClient.onPlayersState((players) => {
      this.processPlayersFromMessage(ctx, players);
    });

    // Subscribe to ships state updates for world layer transform
    this.renderedShip = { x: 0, y: 0, heading: 0 };
    this.pushShipSnapshot(0, 0, 0);

    this.unsubscribeShipState = ctx.netClient.onShipsState((ships) => {
      // Track which ships we see this update
      const seenShipIds = new Set<string>();

      // Cache all ship poses for cross-ship rendering
      ships.forEach(s => {
        this.allShipPoses.set(s.shipId, { x: s.x, y: s.y, heading: s.heading });
        seenShipIds.add(s.shipId);

        // Handle other ships (not our current ship)
        if (s.shipId !== this.currentShipId && this.worldLayer) {
          // Create renderer if it doesn't exist
          if (!this.otherShipRenderers.has(s.shipId)) {
            const shipRenderer = new ShipRenderer();
            this.worldLayer.addChild(shipRenderer.displayObject);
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

      // Find our current ship for camera
      if (!this.currentShipId) return;

      const ship = ships.find(s => s.shipId === this.currentShipId);
      if (!ship) return;

      const { x, y, heading } = ship;

      // Only push if values are valid and changed
      if (!isNaN(x) && !isNaN(y) && !isNaN(heading)) {
        const last = this.shipSnapshots[this.shipSnapshots.length - 1];
        if (!last || x !== last.x || y !== last.y || heading !== last.heading) {
          this.pushShipSnapshot(x, y, heading);
        }
      }
    });

    // Set up POI network listeners
    this.setupPOIListeners(ctx);
  }

  /**
   * Initializes the water shader filter asynchronously.
   * Loads the caustic texture and creates the filter, then applies it to the ocean renderer.
   */
  private async initWaterShaderFilter(): Promise<void> {
    if (!this.oceanRenderer || !this.waterFieldSystem || !this.worldLayer) return;

    console.log('🌊 DeckScene.initWaterShaderFilter: DEBUG_WATER_SHADER_ENABLED =', DEBUG_WATER_SHADER_ENABLED);
    
    try {
      // Load caustic textures
      const [causticTexture, causticContractTexture] = await Promise.all([
        Assets.load('/src/assets/caustic2.png'),
        Assets.load('/src/assets/caustic-contract.png').catch(() => null), // Optional, fallback to main
      ]);
      
      // Set wrap mode to repeat for seamless tiling
      if (causticTexture.source) {
        causticTexture.source.addressMode = 'repeat';
      }
      if (causticContractTexture?.source) {
        causticContractTexture.source.addressMode = 'repeat';
      }
      
      console.log('🌊 DeckScene: Loaded caustic texture:', causticTexture);
      console.log('🌊 DeckScene: Loaded caustic contract texture:', causticContractTexture ?? '(using main)');
      
      // Create the water shader filter
      this.waterShaderFilter = new WaterShaderFilter({
        causticTexture,
        causticContractTexture: causticContractTexture ?? undefined,
        debugMode: DEBUG_WATER_SHADER_MODE, // Use constant from shared
      });
      
      // Set initial window parameters
      this.waterShaderFilter.setWindow(
        this.waterFieldSystem.originWorld,
        this.waterFieldSystem.worldSize
      );
      
      // Apply filter to ocean renderer if enabled
      if (DEBUG_WATER_SHADER_ENABLED) {
        this.oceanRenderer.setOceanFilter(this.waterShaderFilter.filter);
      }
      
      console.log('🌊 DeckScene: Water shader filter applied successfully');
    } catch (error) {
      console.error('🌊 DeckScene: Failed to initialize water shader filter:', error);
    }
  }

  /**
   * Pushes a ship state snapshot for interpolation
   */
  private pushShipSnapshot(x: number, y: number, heading: number): void {
    this.shipSnapshots.push({ x, y, heading, timestamp: Date.now() });
    while (this.shipSnapshots.length > this.maxSnapshots) {
      this.shipSnapshots.shift();
    }
  }

  /**
   * Updates ship interpolation from snapshots
   */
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
      const len = this.shipSnapshots.length;
      const latest = this.shipSnapshots[len - 1];
      const prev = this.shipSnapshots[len - 2];

      // Calculate velocity from the last two snapshots
      const dt = (latest.timestamp - prev.timestamp) / 1000;
      if (dt > 0 && dt < 0.5) {
        const vx = (latest.x - prev.x) / dt;
        const vy = (latest.y - prev.y) / dt;

        // Heading velocity with angle wrapping
        let headingDiff = latest.heading - prev.heading;
        if (headingDiff > Math.PI) headingDiff -= Math.PI * 2;
        if (headingDiff < -Math.PI) headingDiff += Math.PI * 2;
        const vHeading = headingDiff / dt;

        // Extrapolate from latest snapshot to renderTime
        const extrapolateTime = (renderTime - latest.timestamp) / 1000;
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

  /**
   * Process players from custom message
   */
  private processPlayersFromMessage(ctx: GameContext, players: Array<{ id: string; deckX: number; deckY: number; worldX: number; worldY: number; heading: number; mode: string; surface: string; shipId?: string }>): void {
    const currentPlayerIds = new Set<string>();

    // First pass: find local player to determine current ship
    const localPlayer = players.find(p => p.id === ctx.localPlayerId);
    if (localPlayer && localPlayer.shipId) {
      if (this.currentShipId !== localPlayer.shipId) {
        console.log(`📍 DeckScene: Anchoring to ship ${localPlayer.shipId}`);
        this.currentShipId = localPlayer.shipId;
        this.shipSnapshots = [];
      }
    }

    for (const player of players) {
      // If player is on THIS ship:
      if (player.surface === 'ship' && player.shipId === this.currentShipId) {
        currentPlayerIds.add(player.id);

        if (player.id === ctx.localPlayerId) {
          // Update local player position from server (reconciliation)
          if (this.localPlayerSprite) {
            this.handleServerPositionUpdate({ x: player.deckX, y: player.deckY });
          }
        } else {
          // Handle remote players on same ship
          if (!this.remotePlayerSprites.has(player.id)) {
            this.createRemotePlayerSprite(player.id);
            const buffer = new InterpolationBuffer();
            buffer.push(player.deckX, player.deckY, Date.now());
            ctx.interpolationBuffers.set(player.id, buffer);
          } else {
            const buf = ctx.interpolationBuffers.get(player.id);
            if (buf) {
              buf.push(player.deckX, player.deckY, Date.now());
            }
          }

          const sprite = this.remotePlayerSprites.get(player.id);
          if (sprite) {
            sprite.rotation = player.heading;
          }

          // Cleanup: Remove from land and other-ship sprites if they switched
          if (this.landPlayerSprites.has(player.id)) {
            this.removeLandPlayerSprite(player.id);
          }
          if (this.otherShipPlayerSprites.has(player.id)) {
            this.removeOtherShipPlayerSprite(player.id);
          }
        }
      } else if (player.surface === 'land' && this.currentShipId) {

        currentPlayerIds.add(player.id);

        if (!this.landPlayerSprites.has(player.id)) {
          this.createLandPlayerSprite(player.id);
          const buffer = new InterpolationBuffer();
          buffer.push(player.worldX, player.worldY, Date.now());
          this.landPlayerBuffers.set(player.id, buffer);
        } else {
          const buf = this.landPlayerBuffers.get(player.id);
          if (buf) {
            buf.push(player.worldX, player.worldY, Date.now());
          }
        }

        const sprite = this.landPlayerSprites.get(player.id);
        if (sprite) {
          sprite.rotation = player.heading;
        }

        // Cleanup: Remove from same-ship and other-ship sprites if they switched
        if (this.remotePlayerSprites.has(player.id)) {
          this.removeRemotePlayerSprite(player.id);
          ctx.interpolationBuffers.delete(player.id);
        }
        if (this.otherShipPlayerSprites.has(player.id)) {
          this.removeOtherShipPlayerSprite(player.id);
        }
      } else if (player.surface === 'ship' && player.shipId && player.shipId !== this.currentShipId) {
        // Players on OTHER ships - render in world layer
        currentPlayerIds.add(player.id);

        if (!this.otherShipPlayerSprites.has(player.id)) {
          this.createOtherShipPlayerSprite(player.id);
          const buffer = new InterpolationBuffer();
          buffer.push(player.deckX, player.deckY, Date.now());
          this.otherShipPlayerBuffers.set(player.id, { buffer, shipId: player.shipId, latestHeading: player.heading });
        } else {
          const data = this.otherShipPlayerBuffers.get(player.id);
          if (data) {
            data.buffer.push(player.deckX, player.deckY, Date.now());
            data.shipId = player.shipId; // Update in case they switched ships
            data.latestHeading = player.heading;
          }
        }

        const sprite = this.otherShipPlayerSprites.get(player.id);
        if (sprite) {
          sprite.rotation = player.heading;
        }

        // Cleanup: Remove from same-ship and land sprites if they switched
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
        console.log(`📍 processPlayersFromMessage: Removing sprite for player ${sessionId}`);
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
      if (poiId.endsWith(':wheel') || poiId === 'wheel') {
        ctx.sceneManager.setScene('helm');
      }
    });
  }

  exit(ctx: GameContext): void {
    // Save player position before exiting (for restoration when returning)
    DeckScene.savedPlayerPosition = { ...this.localPlayerPosition };
    console.log(`📍 exit: Saved player position: (${this.localPlayerPosition.x}, ${this.localPlayerPosition.y})`);

    // Clean up players state listener
    this.unsubscribePlayersState?.();
    this.unsubscribePlayersState = null;

    // Clean up ship state listener
    this.unsubscribeShipState?.();
    this.unsubscribeShipState = null;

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

    // Clean up land player sprites
    this.landPlayerSprites.forEach((sprite) => sprite.destroy());
    this.landPlayerSprites.clear();
    this.landPlayerBuffers.clear();

    // Clean up other-ship player sprites
    this.otherShipPlayerSprites.forEach((sprite) => sprite.destroy());
    this.otherShipPlayerSprites.clear();
    this.otherShipPlayerBuffers.clear();
    this.allShipPoses.clear();

    // Clean up other ship renderers
    this.otherShipRenderers.forEach((renderer) => renderer.destroy());
    this.otherShipRenderers.clear();
    this.otherShipSnapshots.clear();

    // Clean up players container
    if (this.playersContainer) {
      this.playersContainer.destroy();
      this.playersContainer = null;
    }

    // Clear interpolation buffers
    ctx.interpolationBuffers.clear();

    // Clear world data from context
    ctx.worldData = null;

    // Clean up ocean renderer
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
    this.waterShaderFilter?.destroy();
    this.waterShaderFilter = null;

    // Clean up terrain mask filter
    this.terrainMaskFilter?.destroy();
    this.terrainMaskFilter = null;

    // Clean up terrain renderer
    if (this.terrainRenderer) {
      this.terrainRenderer.destroy();
      this.terrainRenderer = null;
    }

    // Clean up treasure chest renderer
    if (this.treasureChestRenderer) {
      this.treasureChestRenderer.destroy();
      this.treasureChestRenderer = null;
    }

    // Clean up deck layer
    if (this.deckLayer) {
      this.deckLayer.destroy();
      this.deckLayer = null;
    }

    // Clean up world layer
    if (this.worldLayer) {
      this.worldLayer.destroy();
      this.worldLayer = null;
    }

    // Clear ship snapshots
    this.shipSnapshots = [];

    // Clean up all children
    this.container.removeChildren();
    this.label = null;
    this.debugMaskPreview = null;
  }

  update(ctx: GameContext, dt: number): void {
    // Update local player movement
    this.updateLocalPlayer(ctx, dt);

    // Apply server reconciliation
    this.reconcileWithServer(dt);

    // Update remote players
    this.updateRemotePlayers(ctx);

    // Update treasure chests from server state
    this.updateTreasureChests(ctx, dt);

    // Update ship interpolation for world layer
    this.updateShipInterpolation();

    // Update other ships interpolation
    this.updateOtherShipsInterpolation();

    // Update water field system with ship position and velocity
    if (this.waterFieldSystem) {
      // Use ship position as focus for the water field system
      // This keeps the wake texture centered on the ship, not the camera
      // The shader will handle the camera offset separately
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
      
      // Pass camera pan offset
      // panPx is in screen pixels, and with DECK_ZOOM=1.0, 1 screen pixel = 1 world unit
      // The shader needs this offset to compensate for the camera pan
      // We DON'T normalize by windowSize here - the shader will use it directly
      this.waterShaderFilter.setCameraOffset(
        this.panPx.x,
        this.panPx.y,
        this.waterFieldSystem.worldSize
      );
      
      // Pass screen size and resolution for pixel-to-world ratio calculation
      // The shader needs this to convert camera pan (in pixels) to UV space
      this.waterShaderFilter.setScreenSize(
        ctx.app.screen.width,
        ctx.app.screen.height,
        ctx.app.renderer.resolution
      );
      
      // Pass the world coordinate at screen center (updated every frame for smooth tracking)
      // This is computed from ship pose and camera pan
      const centerWorld = computeCenterWorld(this.renderedShip, this.panPx, DECK_ZOOM);
      this.waterShaderFilter.setCenterWorld(centerWorld.x, centerWorld.y);
      
      // Pass the zoom level
      this.waterShaderFilter.setZoom(DECK_ZOOM);
      
      // Refresh textures (wake changes each frame)
      this.waterShaderFilter.setTextures(
        this.waterFieldSystem.maskTexture_debug,
        this.waterFieldSystem.maskBlurTexture,
        this.waterFieldSystem.wakeTexture
      );
    }

    // Update terrain mask filter with same uniforms as water shader
    if (this.terrainMaskFilter && this.waterFieldSystem) {
      const centerWorld = computeCenterWorld(this.renderedShip, this.panPx, DECK_ZOOM);
      
      this.terrainMaskFilter.setWindow(
        this.waterFieldSystem.originWorld.x,
        this.waterFieldSystem.originWorld.y,
        this.waterFieldSystem.worldSize
      );
      this.terrainMaskFilter.setCenterWorld(centerWorld.x, centerWorld.y);
      this.terrainMaskFilter.setZoom(DECK_ZOOM);
      this.terrainMaskFilter.setShipHeading(this.renderedShip.heading);
      this.terrainMaskFilter.setScreenSize(
        ctx.app.screen.width,
        ctx.app.screen.height,
        ctx.app.renderer.resolution
      );
      this.terrainMaskFilter.setMaskBlurTexture(this.waterFieldSystem.maskBlurTexture);
      this.terrainMaskFilter.setTime(this.elapsedTime);
    }

    // Update debug mask preview removed

    // Update boarding POI
    this.updateBoardingPOI();

    // Update POI proximity detection
    this.updatePOIProximity(ctx);

    // Update POI highlight animation
    this.poiHighlight?.update(dt);

    // Update camera to follow player (applies to both layers)
    this.updateCamera(ctx, dt);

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
   * Updates the boarding POI based on ship position
   */
  private updateBoardingPOI(): void {
    const boardingState = computeBoardingPOI(
      'ship',
      this.renderedShip,
      this.localPlayerPosition,
      worldTerrain
    );

    if (boardingState.visible && boardingState.poi) {
      this.poiProximity?.setRuntimePOIs([boardingState.poi]);
      this.poiRenderer?.setRuntimePOIs([boardingState.poi]);
    } else {
      this.poiProximity?.setRuntimePOIs([]);
      this.poiRenderer?.setRuntimePOIs([]);
    }
  }

  /**
   * Updates POI proximity detection and highlight
   */
  private updatePOIProximity(_ctx: GameContext): void {
    if (!this.poiProximity) {
      console.warn('🚨 POI proximity detector is null!');
      return;
    }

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
      const actionText = this.currentNearestPOI && this.poiProximity?.isRuntimePOI(this.currentNearestPOI)
        ? (this.currentNearestPOI as RuntimePOI).actionText
        : undefined;
      console.log(`🎯 Notifying POI state: ${this.currentNearestPOI?.id ?? 'none'}, occupied: ${isOccupied}`);
      this.onPOIStateChange(this.currentNearestPOI, isOccupied, actionText);
    }
  }

  /**
   * Updates local player position based on joystick input
   */
  private updateLocalPlayer(ctx: GameContext, dt: number): void {
    if (!this.joystick || !this.collisionSystem || !this.localPlayerSprite) return;

    const state = this.joystick.getState();
    const isJoystickActive = state.active;
    const isMoving = state.active && (state.vec.x !== 0 || state.vec.y !== 0);

    // Send input to server only when:
    // 1. Player is actively moving, OR
    // 2. Joystick was just released (send one zero input to stop)
    if (ctx.netClient) {
      if (isMoving) {
        ctx.netClient.sendMove(state.vec);
      } else if (this.wasJoystickActive && !isJoystickActive) {
        // Joystick was just released - send zero to stop movement
        ctx.netClient.sendMove({ x: 0, y: 0 });
      }
    }

    // Track joystick active state (not just moving) for next frame
    this.wasJoystickActive = isJoystickActive;

    if (isMoving) {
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

    // Update other-ship players - interpolate deck coords then transform to world
    this.otherShipPlayerBuffers.forEach((data, playerId) => {
      const sprite = this.otherShipPlayerSprites.get(playerId);
      if (!sprite) return;

      const deckPos = data.buffer.getInterpolatedPosition(renderTime);
      if (deckPos && data.shipId) {
        const shipPose = this.allShipPoses.get(data.shipId);
        if (shipPose) {
          const worldPos = deckToWorld(
            deckPos.x,
            deckPos.y,
            shipPose.x,
            shipPose.y,
            shipPose.heading
          );
          sprite.x = worldPos.x;
          sprite.y = worldPos.y;
          // Apply rotation: player heading (deck relative) + ship heading (world relative)
          sprite.rotation = data.latestHeading + shipPose.heading;
        }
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
   * Creates a sprite for a player on land (rendered in deck-relative coordinates)
   */
  private createLandPlayerSprite(playerId: string): void {
    if (this.landPlayerSprites.has(playerId) || !this.worldLayer) return;

    const sprite = new Graphics();

    // Cyan for land players (same as local land player color)
    sprite.circle(0, 0, PLAYER_RADIUS);
    sprite.fill({ color: 0x00FFFF });
    sprite.stroke({ color: 0x008888, width: 2 });

    sprite.poly([
      { x: 0, y: -PLAYER_RADIUS - 4 },
      { x: -4, y: -PLAYER_RADIUS + 2 },
      { x: 4, y: -PLAYER_RADIUS + 2 },
    ]);
    sprite.fill({ color: 0x00FFFF });

    this.worldLayer.addChild(sprite);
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
   * Creates a sprite for a player on another ship (rendered in world layer)
   */
  private createOtherShipPlayerSprite(playerId: string): void {
    if (this.otherShipPlayerSprites.has(playerId) || !this.worldLayer) return;

    const sprite = new Graphics();

    // Purple for players on other ships
    sprite.circle(0, 0, PLAYER_RADIUS);
    sprite.fill({ color: 0x9900FF });
    sprite.stroke({ color: 0x6600AA, width: 2 });

    sprite.poly([
      { x: 0, y: -PLAYER_RADIUS - 4 },
      { x: -4, y: -PLAYER_RADIUS + 2 },
      { x: 4, y: -PLAYER_RADIUS + 2 },
    ]);
    sprite.fill({ color: 0x9900FF });

    this.worldLayer.addChild(sprite);
    this.otherShipPlayerSprites.set(playerId, sprite);
  }

  /**
   * Removes an other-ship player sprite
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
   * Updates camera to follow the local player.
   * Applies transforms to both worldLayer and deckLayer.
   */
  private updateCamera(ctx: GameContext, dt: number): void {
    if (!this.worldLayer || !this.deckLayer) return;

    const screenCenterX = ctx.app.screen.width / 2;
    const screenCenterY = ctx.app.screen.height / 2;
    const screenCenter = { x: screenCenterX, y: screenCenterY };

    // Compute desired pan offset: (shipOrigin - playerPos) * zoom
    // This centers the camera on the player
    const desiredPanX = (SHIP_ORIGIN_X - this.localPlayerPosition.x) * DECK_ZOOM;
    const desiredPanY = (SHIP_ORIGIN_Y - this.localPlayerPosition.y) * DECK_ZOOM;

    // Smooth pan using exponential interpolation
    const alpha = 1 - Math.exp(-dt * PAN_LERP_RATE);
    this.panPx.x += (desiredPanX - this.panPx.x) * alpha;
    this.panPx.y += (desiredPanY - this.panPx.y) * alpha;

    // Apply ship-centric camera transform to world layer
    // World layer rotates with ship heading AND pans with player
    applyWorldCamera(
      this.worldLayer,
      this.renderedShip,
      screenCenter,
      DECK_ZOOM,
      this.panPx
    );

    // Apply transform to deck layer
    // Deck layer does NOT rotate (player rotates with ship)
    // Pivot at ship origin (160, 160)
    this.deckLayer.pivot.x = SHIP_ORIGIN_X;
    this.deckLayer.pivot.y = SHIP_ORIGIN_Y;
    this.deckLayer.position.x = screenCenterX + this.panPx.x;
    this.deckLayer.position.y = screenCenterY + this.panPx.y;
    this.deckLayer.scale.set(DECK_ZOOM);
    // No rotation for deck layer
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

    let poiId = this.currentNearestPOI.id;
    console.log(`🎯 Interacting with POI: ${poiId}, currentShipId: ${this.currentShipId}`);

    // For ship-scoped POIs (like wheel), prefix with current ship ID
    if (poiId === 'wheel' && this.currentShipId) {
      poiId = `${this.currentShipId}:${poiId}`;
    }

    console.log(`🎯 Sending POI interact: ${poiId}`);
    ctx.netClient.sendPOIInteract(poiId);
  }

  /**
   * Sets a callback for POI state changes (for App UI updates)
   */
  setOnPOIStateChange(callback: ((poi: POI | RuntimePOI | null, occupied: boolean, actionText?: string) => void) | null): void {
    this.onPOIStateChange = callback;
    // Immediately notify with current state when callback is set
    if (callback) {
      this.notifyPOIStateChange();
    }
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
