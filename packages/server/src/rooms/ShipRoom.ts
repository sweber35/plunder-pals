import { Room, Client } from '@colyseus/core';
import { RoomState } from '../state/RoomState.js';
import { PlayerState } from '../state/PlayerState.js';
import { POIOccupancy } from '../state/POIOccupancy.js';
import { CollisionSystem } from '../sim/collision.js';
import { LandCollisionSystem } from '../sim/landCollision.js';
import { stepPlayer, type ShipPose } from '../sim/playerSim.js';
import { stepShip, type RowingPower } from '../sim/shipSim.js';
import { resolveShipTerrainCollision } from '../sim/shipTerrainCollision.js';
import { computeDocking } from '../sim/docking.js';
import type { Vec2, TilemapData, WorldTerrainData, PlayerStateData } from '@plunder-pals/shared';
import {
  SERVER_TICK_HZ,
  TILE_SIZE,
  SHIP_COLLISION_CIRCLES,
  WORLD_TILE_SIZE,
  worldTerrain,
  DOCK_MAX_DISTANCE_PX,
  DOCK_INTERACT_RANGE_PX,
  deckToWorld,
  getShipHullPoint,
  vec2Distance,
  SHIP_ORIGIN_X,
  SHIP_ORIGIN_Y,
  PLAYER_RADIUS,
} from '@plunder-pals/shared';

// Hardcoded ship deck tilemap (same as client)
const shipDeckTilemap: TilemapData = {
  width: 10,
  height: 10,
  terrain: [
    0, 0, 0, 0, 1, 1, 0, 0, 0, 0,
    0, 0, 0, 1, 1, 1, 1, 0, 0, 0,
    0, 0, 0, 1, 1, 1, 1, 0, 0, 0,
    0, 0, 1, 1, 1, 1, 1, 1, 0, 0,
    0, 0, 1, 1, 1, 1, 1, 1, 0, 0,
    0, 1, 1, 1, 1, 1, 1, 1, 1, 0,
    0, 1, 1, 1, 1, 1, 1, 1, 1, 0,
    0, 1, 1, 1, 1, 1, 1, 1, 1, 0,
    0, 0, 1, 1, 1, 1, 1, 1, 0, 0,
    0, 0, 0, 1, 1, 1, 1, 0, 0, 0,
  ],
  collision: [
    1, 1, 1, 1, 0, 0, 1, 1, 1, 1,
    1, 1, 1, 0, 0, 0, 0, 1, 1, 1,
    1, 1, 1, 0, 0, 0, 0, 1, 1, 1,
    1, 1, 0, 0, 0, 0, 0, 0, 1, 1,
    1, 1, 0, 0, 0, 0, 0, 0, 1, 1,
    1, 0, 0, 0, 0, 0, 0, 0, 0, 1,
    1, 0, 0, 0, 0, 0, 0, 0, 0, 1,
    1, 0, 0, 0, 0, 0, 0, 0, 0, 1,
    1, 1, 0, 0, 0, 0, 0, 0, 1, 1,
    1, 1, 1, 0, 0, 0, 0, 1, 1, 1,
  ],
};

/**
 * ShipRoom is the main game room where players interact.
 * Handles player lifecycle, input processing, and simulation.
 */
export class ShipRoom extends Room<RoomState> {
  /** Stored movement inputs for each player, keyed by session ID */
  private playerInputs: Map<string, Vec2> = new Map();

  /** Accumulated rowing power from all players */
  private rowingPower: RowingPower = { left: 0, right: 0, leftLastActive: 0, rightLastActive: 0 };

  /** Simulation tick interval handle */
  private tickInterval: ReturnType<typeof setInterval> | null = null;

  /** Collision system for player movement on deck */
  private deckCollisionSystem: CollisionSystem;

  /** Collision system for player movement on land */
  private landCollisionSystem: LandCollisionSystem;

  /** World terrain data for ship collision */
  private worldTerrain: WorldTerrainData;

  /** Default spawn position (center of a 10x10 tilemap) */
  private readonly spawnX = 5 * TILE_SIZE + TILE_SIZE / 2;
  private readonly spawnY = 5 * TILE_SIZE + TILE_SIZE / 2;

  constructor() {
    super();
    this.deckCollisionSystem = new CollisionSystem(shipDeckTilemap);
    this.worldTerrain = worldTerrain;
    this.landCollisionSystem = new LandCollisionSystem(this.worldTerrain);
  }

  onCreate(_options: unknown): void {
    this.setState(new RoomState());

    // Initialize POI occupancy states
    this.initializePOIOccupancy();

    // Register message handlers
    this.onMessage('input/move', (client, message: { seq: number; move: Vec2 }) => {
      this.handleMoveInput(client.sessionId, message.move);
    });

    this.onMessage('input/row', (client, message: { seq: number; left: number; right: number }) => {
      this.handleRowInput(message.left, message.right);
    });

    this.onMessage('input/poi-interact', (client, message: { seq: number; poiId: string }) => {
      this.handlePOIInteract(client, message.poiId);
    });

    this.onMessage('input/poi-release', (client, message: { seq: number; poiId: string }) => {
      this.handlePOIRelease(client, message.poiId);
    });

    // Start the simulation loop
    this.startSimulationLoop();

    console.log(`🚢 ShipRoom created`);
  }

  onJoin(client: Client, _options: unknown): void {
    // Create player state
    const player = new PlayerState();
    player.id = client.sessionId;
    player.surface = 'ship';
    player.mode = 'walk';
    player.deckX = this.spawnX;
    player.deckY = this.spawnY;
    player.lastDeckX = this.spawnX;
    player.lastDeckY = this.spawnY;

    // Compute initial world coordinates from ship pose
    const shipPose = this.getShipPose();
    const worldPos = deckToWorld(player.deckX, player.deckY, shipPose.x, shipPose.y, shipPose.heading);
    player.worldX = worldPos.x;
    player.worldY = worldPos.y;

    // Add to room state
    this.state.players.set(client.sessionId, player);

    // Initialize input storage
    this.playerInputs.set(client.sessionId, { x: 0, y: 0 });

    // Send welcome message
    client.send('server/welcome', {
      serverTime: Date.now(),
      yourId: client.sessionId,
    });

    console.log(`👤 Player ${client.sessionId} joined`);
  }

  onLeave(client: Client, _consented: boolean): void {
    // Release any POIs occupied by this player
    this.releasePlayerPOIs(client.sessionId);

    // Remove player state
    this.state.players.delete(client.sessionId);

    // Clean up input storage
    this.playerInputs.delete(client.sessionId);

    console.log(`👤 Player ${client.sessionId} left`);
  }

  onDispose(): void {
    // Stop simulation loop
    if (this.tickInterval) {
      clearInterval(this.tickInterval);
      this.tickInterval = null;
    }

    console.log(`🚢 ShipRoom disposed`);
  }

  /**
   * Gets the current ship pose for coordinate transformation.
   */
  private getShipPose(): ShipPose {
    return {
      x: this.state.ship.x,
      y: this.state.ship.y,
      heading: this.state.ship.heading,
    };
  }

  /**
   * Handles movement input from a player
   */
  private handleMoveInput(sessionId: string, move: Vec2): void {
    // Validate and clamp input to unit circle
    const length = Math.sqrt(move.x * move.x + move.y * move.y);
    if (length > 1) {
      move = { x: move.x / length, y: move.y / length };
    }

    this.playerInputs.set(sessionId, move);
  }

  /**
   * Handles rowing input from a player
   * Impulses can be negative for backward strokes
   */
  private handleRowInput(left: number, right: number): void {
    // Clamp impulses to [-1, 1]
    left = Math.max(-1, Math.min(1, left));
    right = Math.max(-1, Math.min(1, right));

    // If input direction opposes current power direction, reset that side's power
    // This makes direction changes feel more responsive
    if (left !== 0 && Math.sign(left) !== Math.sign(this.rowingPower.left)) {
      this.rowingPower.left = 0;
    }
    if (right !== 0 && Math.sign(right) !== Math.sign(this.rowingPower.right)) {
      this.rowingPower.right = 0;
    }

    // Accumulate rowing power
    this.rowingPower.left += left;
    this.rowingPower.right += right;
  }

  /**
   * Starts the fixed-rate simulation loop
   */
  private startSimulationLoop(): void {
    const tickMs = 1000 / SERVER_TICK_HZ;
    
    this.tickInterval = setInterval(() => {
      this.simulationTick(tickMs / 1000);
    }, tickMs);
  }

  /**
   * Runs one simulation tick
   * @param dt - Delta time in seconds
   */
  private simulationTick(dt: number): void {
    const shipPose = this.getShipPose();

    // Update all players
    this.state.players.forEach((player, sessionId) => {
      const input = this.playerInputs.get(sessionId) || { x: 0, y: 0 };
      stepPlayer(
        player,
        input,
        dt,
        this.deckCollisionSystem,
        this.landCollisionSystem,
        shipPose
      );
    });

    // Update ship simulation with accumulated rowing power
    this.rowingPower = stepShip(this.state.ship, this.rowingPower, dt);
    
    // Apply terrain collision to ship
    const collisionResult = resolveShipTerrainCollision(
      this.state.ship.x,
      this.state.ship.y,
      this.state.ship.heading,
      this.state.ship.vx,
      this.state.ship.vy,
      SHIP_COLLISION_CIRCLES,
      this.worldTerrain,
      WORLD_TILE_SIZE
    );
    
    // Apply resolved position and velocity
    this.state.ship.x = collisionResult.resolvedX;
    this.state.ship.y = collisionResult.resolvedY;
    this.state.ship.vx = collisionResult.resolvedVx;
    this.state.ship.vy = collisionResult.resolvedVy;
    
    // Broadcast ship state via custom message (workaround for nested schema sync issue)
    this.broadcast('ship/state', {
      x: this.state.ship.x,
      y: this.state.ship.y,
      heading: this.state.ship.heading,
      vx: this.state.ship.vx,
      vy: this.state.ship.vy,
    });
    
    // Broadcast all player positions via custom message (workaround for schema sync issue)
    const playersData: PlayerStateData[] = [];
    this.state.players.forEach((player, sessionId) => {
      playersData.push({
        id: sessionId,
        mode: player.mode,
        surface: player.surface,
        deckX: player.deckX,
        deckY: player.deckY,
        worldX: player.worldX,
        worldY: player.worldY,
        heading: player.heading,
      });
    });
    this.broadcast('players/state', { players: playersData });
  }

  /**
   * Initializes POI occupancy states for all known POIs
   */
  private initializePOIOccupancy(): void {
    const poiIds = ['wheel'];
    for (const poiId of poiIds) {
      const occupancy = new POIOccupancy();
      occupancy.poiId = poiId;
      occupancy.occupied = false;
      occupancy.occupiedBy = '';
      this.state.poiOccupancy.set(poiId, occupancy);
    }
  }

  /**
   * Handles a player requesting to interact with a POI
   */
  private handlePOIInteract(client: Client, poiId: string): void {
    // Handle boarding POI separately (non-exclusive)
    if (poiId === 'boarding') {
      this.handleBoardingInteract(client);
      return;
    }

    // Handle exclusive POIs (like wheel)
    const occupancy = this.state.poiOccupancy.get(poiId);
    if (!occupancy) {
      client.send('server/poi-denied', { poiId, reason: 'unknown_poi' });
      return;
    }

    if (occupancy.occupied) {
      client.send('server/poi-denied', { poiId, reason: 'occupied' });
      return;
    }

    // Grant access
    occupancy.occupied = true;
    occupancy.occupiedBy = client.sessionId;

    // Update player mode if it's the wheel
    const player = this.state.players.get(client.sessionId);
    if (player && poiId === 'wheel') {
      player.mode = 'helm';
    }

    // Notify the requesting client
    client.send('server/poi-granted', { poiId });

    // Broadcast status to all clients
    this.broadcast('server/poi-status', {
      poiId,
      occupied: true,
      occupiedBy: client.sessionId,
    });

    console.log(`🎯 Player ${client.sessionId} occupied POI: ${poiId}`);
  }

  /**
   * Handles boarding POI interaction (non-exclusive, surface transition)
   */
  private handleBoardingInteract(client: Client): void {
    const player = this.state.players.get(client.sessionId);
    if (!player) {
      client.send('server/poi-denied', { poiId: 'boarding', reason: 'invalid_state' });
      return;
    }

    const shipPose = this.getShipPose();

    // Compute docking status
    const docking = computeDocking(
      shipPose.x,
      shipPose.y,
      this.worldTerrain,
      DOCK_MAX_DISTANCE_PX
    );

    if (!docking.dockable) {
      client.send('server/poi-denied', { poiId: 'boarding', reason: 'not_dockable' });
      return;
    }

    // Validate player is within interaction range
    let playerWorldPos: Vec2;
    if (player.surface === 'ship') {
      playerWorldPos = deckToWorld(
        player.deckX,
        player.deckY,
        shipPose.x,
        shipPose.y,
        shipPose.heading
      );
    } else {
      playerWorldPos = { x: player.worldX, y: player.worldY };
    }

    // Compute boarding POI position based on surface
    let poiWorldPos: Vec2;
    if (player.surface === 'ship') {
      // POI is on ship edge facing shoreline - approximate as ship center for range check
      poiWorldPos = { x: shipPose.x, y: shipPose.y };
    } else {
      // POI is at shoreline
      poiWorldPos = { x: docking.shorelineWorldX, y: docking.shorelineWorldY };
    }

    const distance = vec2Distance(playerWorldPos, poiWorldPos);
    if (distance > DOCK_INTERACT_RANGE_PX + 64) { // Add some tolerance
      client.send('server/poi-denied', { poiId: 'boarding', reason: 'out_of_range' });
      return;
    }

    // Toggle surface
    if (player.surface === 'ship') {
      // Disembark: ship -> land
      // Spawn at the shoreline tile (where the boarding POI is displayed)
      // Resolve spawn position to ensure it's on valid land
      const resolvedSpawn = this.landCollisionSystem.resolveCircle(
        docking.shorelineWorldX,
        docking.shorelineWorldY,
        PLAYER_RADIUS
      );

      player.surface = 'land';
      player.worldX = resolvedSpawn.x;
      player.worldY = resolvedSpawn.y;
      // Save current deck position for when they board back
      player.lastDeckX = player.deckX;
      player.lastDeckY = player.deckY;
    } else {
      // Board: land -> ship
      // Compute deck position on ship collision hull facing the shoreline
      const dirX = docking.shorelineWorldX - shipPose.x;
      const dirY = docking.shorelineWorldY - shipPose.y;
      
      // Get hull point in this direction (returns deck coordinates)
      const hullPoint = getShipHullPoint(shipPose.heading, dirX, dirY);
      
      if (hullPoint) {
        player.deckX = hullPoint.x;
        player.deckY = hullPoint.y;
      } else {
        // Fallback to ship center if no hull point found
        player.deckX = SHIP_ORIGIN_X;
        player.deckY = SHIP_ORIGIN_Y;
      }

      player.surface = 'ship';

      // Update last deck position
      player.lastDeckX = player.deckX;
      player.lastDeckY = player.deckY;

      // Update world coordinates
      const worldPos = deckToWorld(
        player.deckX,
        player.deckY,
        shipPose.x,
        shipPose.y,
        shipPose.heading
      );
      player.worldX = worldPos.x;
      player.worldY = worldPos.y;
    }

    // Grant the interaction (no occupancy tracking for boarding)
    client.send('server/poi-granted', { poiId: 'boarding' });

    console.log(`⚓ Player ${client.sessionId} ${player.surface === 'land' ? 'disembarked' : 'boarded'}`);
  }

  /**
   * Handles a player releasing a POI
   */
  private handlePOIRelease(client: Client, poiId: string): void {
    // Boarding POI doesn't need release handling
    if (poiId === 'boarding') return;

    const occupancy = this.state.poiOccupancy.get(poiId);
    if (!occupancy) return;

    // Only the occupying player can release
    if (occupancy.occupiedBy !== client.sessionId) return;

    // Release the POI
    occupancy.occupied = false;
    occupancy.occupiedBy = '';

    // Update player mode if it's the wheel
    const player = this.state.players.get(client.sessionId);
    if (player && poiId === 'wheel') {
      player.mode = 'walk';
    }

    // Broadcast status to all clients
    this.broadcast('server/poi-status', {
      poiId,
      occupied: false,
      occupiedBy: null,
    });

    console.log(`🎯 Player ${client.sessionId} released POI: ${poiId}`);
  }

  /**
   * Releases all POIs occupied by a player (called on disconnect)
   */
  private releasePlayerPOIs(sessionId: string): void {
    this.state.poiOccupancy.forEach((occupancy, poiId) => {
      if (occupancy.occupiedBy === sessionId) {
        occupancy.occupied = false;
        occupancy.occupiedBy = '';

        this.broadcast('server/poi-status', {
          poiId,
          occupied: false,
          occupiedBy: null,
        });

        console.log(`🎯 Auto-released POI ${poiId} from disconnected player ${sessionId}`);
      }
    });
  }
}
