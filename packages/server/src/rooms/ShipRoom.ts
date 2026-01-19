import { Room, Client } from '@colyseus/core';
import { RoomState, DebugTreasureState } from '../state/RoomState.js';
import { PlayerState } from '../state/PlayerState.js';
import { ShipState } from '../state/ShipState.js';
import { POIOccupancy } from '../state/POIOccupancy.js';
import { TreasureChestState } from '../state/TreasureChestState.js';
import { CollisionSystem } from '../sim/collision.js';
import { LandCollisionSystem } from '../sim/landCollision.js';
import { stepPlayer, type ShipPose } from '../sim/playerSim.js';
import { stepShip, type RowingPower } from '../sim/shipSim.js';
import { resolveShipTerrainCollision } from '../sim/shipTerrainCollision.js';
import { resolveShipShipCollision } from '../sim/shipShipCollision.js';
import { computeDocking } from '../sim/docking.js';
import { buildIslandIndex, islandIdAt } from '../sim/islandIndex.js';
import { stepChestPush } from '../sim/chestPushSim.js';
import type { Vec2, TilemapData, WorldTerrainData, PlayerStateData, DigFailReason } from '@plunder-pals/shared';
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
  TERRAIN_SAND,
  DIG_DURATION_MS,
  TEAMS,
  DEBUG_SAME_TEAM,
} from '@plunder-pals/shared';

/**
 * Buried treasure data structure (server-only, not synced to clients).
 */
interface BuriedTreasure {
  tileX: number;
  tileY: number;
  revealed: boolean;
  claimed: boolean;
}

/**
 * Active dig state for a player (server-only).
 */
interface DigState {
  tileX: number;
  tileY: number;
  startTime: number;
  endTime: number;
}

/** Enable debug treasure reveal via environment variable */
const DEBUG_REVEAL_TREASURE = true;//process.env.REVEAL_TREASURE_DEBUG === 'true';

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

  /** Accumulated rowing power for each ship, keyed by ship ID */
  private rowingPowers: Map<string, RowingPower> = new Map();

  /** Simulation tick interval handle */
  private tickInterval: ReturnType<typeof setInterval> | null = null;

  /** Collision system for player movement on deck */
  private deckCollisionSystem: CollisionSystem;

  /** Collision system for player movement on land */
  private landCollisionSystem: LandCollisionSystem;

  /** World terrain data for ship collision */
  private worldTerrain: WorldTerrainData;

  /** Island ID grid from buildIslandIndex (server-only) */
  private islandIdGrid: Int32Array = new Int32Array(0);

  /** Buried treasure locations by island ID (server-only) */
  private buriedTreasureByIslandId: Map<number, BuriedTreasure> = new Map();

  /** Active dig states by session ID (server-only) */
  private playerDigStates: Map<string, DigState> = new Map();

  /** Set of dug tile coordinates as "x,y" strings */
  private dugSpots: Set<string> = new Set();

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

    // Initialize Ships
    this.initializeShips();

    // Initialize POI occupancy states
    this.initializePOIOccupancy();

    // Initialize buried treasure system
    this.initializeBuriedTreasure();

    // Register message handlers
    this.onMessage('input/move', (client, message: { seq: number; move: Vec2 }) => {
      this.handleMoveInput(client.sessionId, message.move);
    });

    this.onMessage('input/row', (client, message: { seq: number; left: number; right: number }) => {
      this.handleRowInput(client, message.left, message.right);
    });

    this.onMessage('input/poi-interact', (client, message: { seq: number; poiId: string }) => {
      this.handlePOIInteract(client, message.poiId);
    });

    this.onMessage('input/poi-release', (client, message: { seq: number; poiId: string }) => {
      this.handlePOIRelease(client, message.poiId);
    });

    this.onMessage('treasure/startDig', (client) => {
      this.handleStartDig(client);
    });

    this.onMessage('treasure/boardWithChest', (client) => {
      this.handleBoardWithChest(client);
    });

    // Start the simulation loop
    this.startSimulationLoop();

    console.log(`🚢 ShipRoom created`);
  }

  onJoin(client: Client, _options: unknown): void {
    // Assign team based on DEBUG_SAME_TEAM toggle
    let teamId: string;
    if (DEBUG_SAME_TEAM) {
      // All players on same team for testing
      teamId = TEAMS[0];
    } else {
      // Balance teams: assign to team with fewer players, default to red if equal
      const teamCounts = new Map<string, number>();
      TEAMS.forEach(t => teamCounts.set(t, 0));
      this.state.players.forEach(p => {
        const count = teamCounts.get(p.teamId) ?? 0;
        teamCounts.set(p.teamId, count + 1);
      });
      const redCount = teamCounts.get('red') ?? 0;
      const blueCount = teamCounts.get('blue') ?? 0;
      teamId = blueCount < redCount ? 'blue' : 'red';
      console.log(`⚖️ Balancing teams: Red=${redCount}, Blue=${blueCount} -> Assigning ${teamId}`);
    }

    // Find a ship for this team
    let homeShipId = '';
    this.state.ships.forEach((ship) => {
      if (ship.teamId === teamId) {
        homeShipId = ship.id;
      }
    });

    // Create player state
    const player = new PlayerState();
    player.id = client.sessionId;
    player.teamId = teamId;
    player.homeShipId = homeShipId;
    player.surface = 'ship';
    player.shipId = homeShipId; // Start on home ship
    player.mode = 'walk';

    // Validate home ship exists before spawning
    const homeShip = this.state.ships.get(homeShipId);
    if (!homeShip) {
      console.error(`No home ship found for team ${teamId}!`);
      // Fallback spawn
      player.surface = 'land';
      player.worldX = this.worldTerrain.originX + 100;
      player.worldY = this.worldTerrain.originY + 100;
    } else {
      player.deckX = this.spawnX;
      player.deckY = this.spawnY;
      player.lastDeckX = this.spawnX;
      player.lastDeckY = this.spawnY;

      // Compute initial world coordinates from ship pose
      const shipPose = { x: homeShip.x, y: homeShip.y, heading: homeShip.heading };
      const worldPos = deckToWorld(player.deckX, player.deckY, shipPose.x, shipPose.y, shipPose.heading);
      player.worldX = worldPos.x;
      player.worldY = worldPos.y;
    }

    // Add to room state
    this.state.players.set(client.sessionId, player);

    // Initialize input storage
    this.playerInputs.set(client.sessionId, { x: 0, y: 0 });

    // Send welcome message
    client.send('server/welcome', {
      serverTime: Date.now(),
      yourId: client.sessionId,
    });

    // Send debug treasures if enabled (workaround for schema sync issue)
    if (DEBUG_REVEAL_TREASURE && this.buriedTreasureByIslandId.size > 0) {
      const debugTreasures: Array<{ islandId: number; tileX: number; tileY: number }> = [];
      this.buriedTreasureByIslandId.forEach((treasure, islandId) => {
        debugTreasures.push({
          islandId,
          tileX: treasure.tileX,
          tileY: treasure.tileY,
        });
      });
      client.send('debug/treasures', { treasures: debugTreasures });
    }

    // Send existing dug spots to new player
    if (this.dugSpots.size > 0) {
      const dugSpotsArray = Array.from(this.dugSpots).map(key => {
        const [x, y] = key.split(',').map(Number);
        return { tileX: x, tileY: y };
      });
      client.send('treasure/dugSpots', { spots: dugSpotsArray });
    }

    console.log(`👤 Player ${client.sessionId} joined`);
  }

  onLeave(client: Client, _consented: boolean): void {
    // Release any POIs occupied by this player
    this.releasePlayerPOIs(client.sessionId);

    // Clean up chest pushing state if player was pushing
    this.state.treasureChests.forEach((chest) => {
      if (chest.pushedBy === client.sessionId) {
        chest.pushedBy = '';
      }
    });

    // Remove player state
    this.state.players.delete(client.sessionId);

    // Clean up input storage
    this.playerInputs.delete(client.sessionId);

    // Clean up dig state
    this.playerDigStates.delete(client.sessionId);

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
   * Initializes ships for each team
   */
  private initializeShips(): void {
    // Spawn points for ships (hardcoded for now, could be passed in or calculated)
    const spawnPoints = [
      { x: this.worldTerrain.originX + 300, y: this.worldTerrain.originY + 300 },
      { x: this.worldTerrain.originX + 600, y: this.worldTerrain.originY + 600 }
    ];

    TEAMS.forEach((teamId, index) => {
      const ship = new ShipState();
      ship.id = `ship_${teamId}`;
      ship.teamId = teamId;
      ship.x = spawnPoints[index % spawnPoints.length].x;
      ship.y = spawnPoints[index % spawnPoints.length].y;
      ship.heading = 0;

      this.state.ships.set(ship.id, ship);
      this.rowingPowers.set(ship.id, { left: 0, right: 0, leftLastActive: 0, rightLastActive: 0 });

      console.log(`Spawned ship ${ship.id} for team ${teamId} at (${ship.x}, ${ship.y})`);
    });
  }

  /**
   * Gets the current ship pose for coordinate transformation.
   */
  private getShipPose(shipId: string): ShipPose | null {
    const ship = this.state.ships.get(shipId);
    if (!ship) return null;
    return {
      x: ship.x,
      y: ship.y,
      heading: ship.heading,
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
  private handleRowInput(client: Client, left: number, right: number): void {
    const player = this.state.players.get(client.sessionId);
    if (!player || player.mode !== 'helm') return;

    // Must be on a ship
    if (player.surface !== 'ship' || !player.shipId) return;

    // Must be THEIR team's ship (security check)
    // Actually, helm access is checked at interaction time.
    // If they are in 'helm' mode, they must have successfully occupied it.
    // But we should double check just in case.

    // Get the ship
    const ship = this.state.ships.get(player.shipId);
    if (!ship) return;

    // Verify helm permission (redundant safety check)
    if (player.teamId !== ship.teamId) {
      console.warn(`⚠️ handleRowInput: Security check failed! Player ${player.teamId} on ship ${ship.teamId}. Resetting to walk.`);
      this.handlePOIRelease(client, `${ship.id}:wheel`);
      return;
    }

    // Get rowing power for this ship
    let power = this.rowingPowers.get(ship.id);
    if (!power) {
      power = { left: 0, right: 0, leftLastActive: 0, rightLastActive: 0 };
      this.rowingPowers.set(ship.id, power);
    }

    // Clamp impulses to [-1, 1]
    left = Math.max(-1, Math.min(1, left));
    right = Math.max(-1, Math.min(1, right));

    // If input direction opposes current power direction, reset that side's power
    // This makes direction changes feel more responsive
    if (left !== 0 && Math.sign(left) !== Math.sign(power.left)) {
      power.left = 0;
    }
    if (right !== 0 && Math.sign(right) !== Math.sign(power.right)) {
      power.right = 0;
    }

    // Accumulate rowing power
    power.left += left;
    power.right += right;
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

    const now = Date.now();

    // Check for completed digs
    this.checkCompletedDigs(now);

    // Process chest pushing (before player movement)
    stepChestPush({
      players: this.state.players,
      playerInputs: this.playerInputs,
      treasureChests: this.state.treasureChests,
      landCollision: this.landCollisionSystem,
      dt,
    });

    // Update all players
    this.state.players.forEach((player, sessionId) => {
      // Skip movement if player is digging
      if (this.playerDigStates.has(sessionId)) {
        return;
      }

      // Skip normal movement if player is pushing (handled by stepChestPush)
      if (player.isPushing) {
        return;
      }

      const input = this.playerInputs.get(sessionId) || { x: 0, y: 0 };
      // Determine pose based on player surface/state
      let shipPose: ShipPose | undefined;
      if (player.surface === 'ship' && player.shipId) {
        const ship = this.state.ships.get(player.shipId);
        if (ship) {
          shipPose = { x: ship.x, y: ship.y, heading: ship.heading };
        }
      }

      stepPlayer(
        player,
        input,
        dt,
        this.deckCollisionSystem,
        this.landCollisionSystem,
        shipPose
      );
    });

    // Update all ships
    const shipsData: any[] = [];

    this.state.ships.forEach((ship) => {
      let power = this.rowingPowers.get(ship.id);
      if (!power) {
        power = { left: 0, right: 0, leftLastActive: 0, rightLastActive: 0 };
        this.rowingPowers.set(ship.id, power);
      }

      // Update ship simulation
      const newPower = stepShip(ship, power, dt);
      this.rowingPowers.set(ship.id, newPower);

      // Apply terrain collision
      const collisionResult = resolveShipTerrainCollision(
        ship.x,
        ship.y,
        ship.heading,
        ship.vx,
        ship.vy,
        SHIP_COLLISION_CIRCLES,
        this.worldTerrain,
        WORLD_TILE_SIZE
      );

      ship.x = collisionResult.resolvedX;
      ship.y = collisionResult.resolvedY;
      ship.vx = collisionResult.resolvedVx;
      ship.vy = collisionResult.resolvedVy;
    });

    // Resolve Ship-Ship Collisions
    const shipsArr = Array.from(this.state.ships.values());
    for (let i = 0; i < shipsArr.length; i++) {
      for (let j = i + 1; j < shipsArr.length; j++) {
        resolveShipShipCollision(shipsArr[i], shipsArr[j], dt);
      }
    }

    // Collect data for broadcast
    this.state.ships.forEach((ship) => {
      shipsData.push({
        shipId: ship.id,
        teamId: ship.teamId,
        x: ship.x,
        y: ship.y,
        heading: ship.heading,
        vx: ship.vx,
        vy: ship.vy
      });
    });

    // Broadcast ships state
    this.broadcast('ships/state', { ships: shipsData });

    // Broadcast all player positions via custom message (workaround for schema sync issue)
    const playersData: PlayerStateData[] = [];
    this.state.players.forEach((player, sessionId) => {
      playersData.push({
        id: sessionId,
        mode: player.mode,
        surface: player.surface,
        shipId: player.shipId,
        teamId: player.teamId,
        homeShipId: player.homeShipId,
        deckX: player.deckX,
        deckY: player.deckY,
        worldX: player.worldX,
        worldY: player.worldY,
        heading: player.heading,
        isDigging: this.playerDigStates.has(sessionId),
        isPushing: player.isPushing,
        pushingChestId: player.pushingChestId,
      });
    });
    this.broadcast('players/state', { players: playersData });

    // Broadcast treasure chest state via custom message (workaround for schema sync issue)
    if (this.state.treasureChests.size > 0) {
      const chestsData: Array<{ id: string; x: number; y: number; active: boolean; pushedBy: string }> = [];
      this.state.treasureChests.forEach((chest) => {
        chestsData.push({
          id: chest.id,
          x: chest.x,
          y: chest.y,
          active: chest.active,
          pushedBy: chest.pushedBy,
        });
      });
      this.broadcast('treasure/chestState', { chests: chestsData });
    }
  }

  /**
   * Initializes POI occupancy states for all known POIs
   */
  private initializePOIOccupancy(): void {
    // We don't pre-initialize anymore because POI IDs are combined with Ship IDs
    // e.g. "ship_red:wheel"
    // We'll initialize them lazily in handlePOIInteract or handle ships loop
    // Actually, let's pre-init for known ships if we want broadcast consistancy
    // But since we have dynamic ships map, we can just do it on creation
    this.state.ships.forEach(ship => {
      const poiId = `${ship.id}:wheel`;
      const occupancy = new POIOccupancy();
      occupancy.poiId = poiId;
      occupancy.occupied = false;
      occupancy.occupiedBy = '';
      this.state.poiOccupancy.set(poiId, occupancy);
    });
  }

  /**
   * Handles a player requesting to interact with a POI
   */
  private handlePOIInteract(client: Client, poiId: string): void {
    console.log(`🎯 POI interact request: ${poiId} from ${client.sessionId}`);

    // Handle boarding POI separately (non-exclusive)
    if (poiId === 'boarding') {
      this.handleBoardingInteract(client);
      return;
    }

    // Handle exclusive POIs (like wheel)
    // For ship-specific POIs, the ID is "shipId:poiId"
    // The client sends the full ID if they know it (from the POI list)

    // Check if the POI exists in our occupancy map
    const occupancy = this.state.poiOccupancy.get(poiId);
    if (!occupancy) {
      client.send('server/poi-denied', { poiId, reason: 'unknown_poi' });
      return;
    }

    if (occupancy.occupied) {
      console.log(`🚫 POI ${poiId} is occupied by ${occupancy.occupiedBy}`);
      client.send('server/poi-denied', { poiId, reason: 'occupied' });
      return;
    }

    // Security check: If it's a wheel, is it their team's ship?
    if (poiId.includes('wheel')) {
      const player = this.state.players.get(client.sessionId);
      if (player) {
        // Extract shipId from poiId ("shipId:wheel")
        const parts = poiId.split(':');
        if (parts.length === 2) {
          const shipId = parts[0];
          const ship = this.state.ships.get(shipId);

          if (ship && ship.teamId !== player.teamId) {
            console.log(`🚫 POI Access Denied: Ship Team ${ship.teamId} != Player Team ${player.teamId}`);
            client.send('server/poi-denied', { poiId, reason: 'enemy_no_helm' });
            return;
          }
        }
      }
    }

    // Grant access
    occupancy.occupied = true;
    occupancy.occupiedBy = client.sessionId;

    // Update player mode if it's the wheel
    const player = this.state.players.get(client.sessionId);
    if (player && poiId.includes('wheel')) {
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

    // Identify target ship
    // If player is on a ship, target is that ship.
    // If player is on land, target is the closest docked ship.
    let targetShipId: string | null = null;
    let closestDist = Infinity;

    // We also need the docking result for the target ship
    let targetDocking: any = null;
    let targetShipPose: ShipPose | null = null;

    if (player.surface === 'ship') {
      if (!player.shipId) {
        client.send('server/poi-denied', { poiId: 'boarding', reason: 'invalid_state' });
        return;
      }
      targetShipId = player.shipId;
      targetShipPose = this.getShipPose(targetShipId);
    } else {
      // On land, find closest docked ship
      this.state.ships.forEach(ship => {
        const shipPose = { x: ship.x, y: ship.y, heading: ship.heading };
        const docking = computeDocking(ship.x, ship.y, this.worldTerrain, DOCK_MAX_DISTANCE_PX);

        if (docking.dockable) {
          const dist = vec2Distance({ x: player.worldX, y: player.worldY }, { x: docking.shorelineWorldX, y: docking.shorelineWorldY });
          if (dist < closestDist) {
            closestDist = dist;
            targetShipId = ship.id;
            targetDocking = docking;
            targetShipPose = shipPose;
          }
        }
      });
    }

    if (!targetShipId || !targetShipPose) {
      client.send('server/poi-denied', { poiId: 'boarding', reason: 'no_ship_nearby' });
      return;
    }

    // Re-compute docking if we didn't store it (case: on ship, or paranoid)
    if (!targetDocking) {
      targetDocking = computeDocking(
        targetShipPose.x,
        targetShipPose.y,
        this.worldTerrain,
        DOCK_MAX_DISTANCE_PX
      );
    }

    if (!targetDocking.dockable) {
      client.send('server/poi-denied', { poiId: 'boarding', reason: 'not_dockable' });
      return;
    }

    // Validate player is within interaction range
    let playerWorldPos: Vec2;
    if (player.surface === 'ship') {
      playerWorldPos = deckToWorld(
        player.deckX,
        player.deckY,
        targetShipPose.x,
        targetShipPose.y,
        targetShipPose.heading
      );
    } else {
      playerWorldPos = { x: player.worldX, y: player.worldY };
    }

    // Compute boarding POI position
    // Whether boarding or disembarking, the interaction point is the shoreline (where the plank lands)
    let poiWorldPos: Vec2 = { x: targetDocking.shorelineWorldX, y: targetDocking.shorelineWorldY };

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
        targetDocking.shorelineWorldX,
        targetDocking.shorelineWorldY,
        PLAYER_RADIUS
      );

      player.surface = 'land';
      player.shipId = ''; // Clear ship ID
      player.worldX = resolvedSpawn.x;
      player.worldY = resolvedSpawn.y;
      // Save current deck position for when they board back (to this specific ship?)
      // Actually, player.lastDeckX/Y is generic.
      player.lastDeckX = player.deckX;
      player.lastDeckY = player.deckY;
    } else {
      // Board: land -> ship
      // Compute deck position on ship collision hull facing the shoreline
      const dirX = targetDocking.shorelineWorldX - targetShipPose.x;
      const dirY = targetDocking.shorelineWorldY - targetShipPose.y;

      // Get hull point in this direction (returns deck coordinates)
      const hullPoint = getShipHullPoint(targetShipPose.heading, dirX, dirY);

      if (hullPoint) {
        player.deckX = hullPoint.x;
        player.deckY = hullPoint.y;
      } else {
        // Fallback to ship center if no hull point found
        player.deckX = SHIP_ORIGIN_X;
        player.deckY = SHIP_ORIGIN_Y;
      }

      player.surface = 'ship';
      player.shipId = targetShipId; // Set ship ID

      // Update last deck position
      player.lastDeckX = player.deckX;
      player.lastDeckY = player.deckY;

      // Update world coordinates
      const worldPos = deckToWorld(
        player.deckX,
        player.deckY,
        targetShipPose.x,
        targetShipPose.y,
        targetShipPose.heading
      );
      player.worldX = worldPos.x;
      player.worldY = worldPos.y;
    }

    // Grant the interaction (no occupancy tracking for boarding)
    client.send('server/poi-granted', { poiId: 'boarding' });

    console.log(`⚓ Player ${client.sessionId} ${player.surface === 'land' ? 'disembarked' : 'boarded'} ship ${targetShipId}`);
  }

  /**
   * Handles a player releasing a POI
   */
  private handlePOIRelease(client: Client, poiId: string): void {
    console.log(`🔓 POI release request: ${poiId} from ${client.sessionId}`);

    // Boarding POI doesn't need release handling
    if (poiId === 'boarding') return;

    const occupancy = this.state.poiOccupancy.get(poiId);
    if (!occupancy) {
      console.log(`🔓 POI ${poiId} not found in occupancy map`);
      return;
    }

    // Only the occupying player can release
    if (occupancy.occupiedBy !== client.sessionId) {
      console.log(`🔓 POI ${poiId} occupied by ${occupancy.occupiedBy}, not ${client.sessionId}`);
      return;
    }

    // Release the POI
    occupancy.occupied = false;
    occupancy.occupiedBy = '';
    console.log(`🔓 POI ${poiId} released`);

    // Update player mode if it's a wheel (ship-scoped: "shipId:wheel")
    const player = this.state.players.get(client.sessionId);
    if (player && poiId.endsWith(':wheel')) {
      player.mode = 'walk';
      console.log(`🔓 Player ${client.sessionId} mode changed to walk`);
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

  /**
   * Initializes the buried treasure system.
   * Builds island index and places one treasure per island.
   */
  private initializeBuriedTreasure(): void {
    // Build island index from world terrain
    const indexResult = buildIslandIndex(this.worldTerrain);
    this.islandIdGrid = indexResult.islandIdGrid;

    // Place one treasure per island
    for (let islandId = 0; islandId < indexResult.islandCount; islandId++) {
      const tiles = indexResult.islandTiles[islandId];
      if (tiles.length === 0) continue;

      // Select random tile from this island
      const randomIndex = Math.floor(Math.random() * tiles.length);
      const treasureTile = tiles[randomIndex];

      this.buriedTreasureByIslandId.set(islandId, {
        tileX: treasureTile.x,
        tileY: treasureTile.y,
        revealed: false,
        claimed: false,
      });
    }

    console.log(`💎 Placed ${this.buriedTreasureByIslandId.size} buried treasures on ${indexResult.islandCount} islands`);

    // Populate debug state if enabled
    if (DEBUG_REVEAL_TREASURE) {
      this.state.debug.revealTreasure = true;
      this.buriedTreasureByIslandId.forEach((treasure, islandId) => {
        const debugTreasure = new DebugTreasureState();
        debugTreasure.islandId = islandId;
        debugTreasure.tileX = treasure.tileX;
        debugTreasure.tileY = treasure.tileY;
        this.state.debug.buriedTreasures.push(debugTreasure);
      });
      console.log(`🔍 Debug mode: treasure locations revealed`);
    }
  }

  /**
   * Checks for completed digs and processes results.
   */
  private checkCompletedDigs(now: number): void {
    const completedDigs: string[] = [];

    this.playerDigStates.forEach((digState, sessionId) => {
      if (now >= digState.endTime) {
        completedDigs.push(sessionId);
      }
    });

    for (const sessionId of completedDigs) {
      const digState = this.playerDigStates.get(sessionId);
      if (!digState) continue;

      this.playerDigStates.delete(sessionId);

      // Find the client
      const client = this.clients.find(c => c.sessionId === sessionId);
      if (!client) continue;

      // Process the dig result
      this.processDig(client, digState.tileX, digState.tileY);
    }
  }

  /**
   * Handles a player starting a dig action.
   */
  private handleStartDig(client: Client): void {
    const player = this.state.players.get(client.sessionId);
    if (!player) return;

    // Must be on land
    if (player.surface !== 'land') {
      client.send('treasure/digResult', {
        tileX: 0,
        tileY: 0,
        success: false,
        reason: 'not_on_land' as DigFailReason,
      });
      return;
    }

    // Can't dig if already digging
    if (this.playerDigStates.has(client.sessionId)) {
      client.send('treasure/digResult', {
        tileX: 0,
        tileY: 0,
        success: false,
        reason: 'already_digging' as DigFailReason,
      });
      return;
    }

    // Calculate tile from player position
    const tileX = Math.floor((player.worldX - this.worldTerrain.originX) / WORLD_TILE_SIZE);
    const tileY = Math.floor((player.worldY - this.worldTerrain.originY) / WORLD_TILE_SIZE);

    // Validate tile bounds
    const { width, height, tiles } = this.worldTerrain;
    if (tileX < 0 || tileX >= width || tileY < 0 || tileY >= height) {
      client.send('treasure/digResult', {
        tileX,
        tileY,
        success: false,
        reason: 'invalid_tile' as DigFailReason,
      });
      return;
    }

    const idx = tileY * width + tileX;

    // Validate tile is sand (land)
    if (tiles[idx] !== TERRAIN_SAND) {
      client.send('treasure/digResult', {
        tileX,
        tileY,
        success: false,
        reason: 'not_on_land' as DigFailReason,
      });
      return;
    }

    // Start the dig
    const now = Date.now();
    this.playerDigStates.set(client.sessionId, {
      tileX,
      tileY,
      startTime: now,
      endTime: now + DIG_DURATION_MS,
    });

    // Notify client that dig has started
    client.send('treasure/digStart', {
      tileX,
      tileY,
      durationMs: DIG_DURATION_MS,
    });

    console.log(`⛏️ Player ${client.sessionId} started digging at (${tileX}, ${tileY})`);
  }



  /**
   * Handles a player requesting to board with a chest (auto-boarding)
   */
  private handleBoardWithChest(client: Client): void {
    const player = this.state.players.get(client.sessionId);
    if (!player) return;

    // Must be pushing a chest
    if (!player.isPushing || !player.pushingChestId) {
      console.warn(`Player ${client.sessionId} tried to board with chest but is not pushing`);
      return;
    }

    // Must be on land
    if (player.surface !== 'land') {
      console.warn(`Player ${client.sessionId} tried to board with chest but is not on land`);
      return;
    }

    // Identify target ship (closest docked ship)
    let targetShipId: string | null = null;
    let closestDist = Infinity;
    let targetShipPose: ShipPose | null = null;
    let targetDocking: any = null; // using any to avoid import madness or complex type matching locally

    this.state.ships.forEach(ship => {
      const docking = computeDocking(ship.x, ship.y, this.worldTerrain, DOCK_MAX_DISTANCE_PX);
      if (docking.dockable) {
        const dist = vec2Distance({ x: player.worldX, y: player.worldY }, { x: docking.shorelineWorldX, y: docking.shorelineWorldY });
        if (dist < closestDist) {
          closestDist = dist;
          targetShipId = ship.id;
          targetShipPose = { x: ship.x, y: ship.y, heading: ship.heading };
          targetDocking = docking;
        }
      }
    });

    if (!targetShipId || !targetShipPose || !targetDocking) {
      console.warn(`Player ${client.sessionId} tried to board with chest but no ship nearby`);
      return;
    }

    // Check if player is close enough to the boarding point (shoreline)
    const dist = vec2Distance({ x: player.worldX, y: player.worldY }, { x: targetDocking.shorelineWorldX, y: targetDocking.shorelineWorldY });
    // Use the extended range constant if available, otherwise hardcode
    if (dist > DOCK_INTERACT_RANGE_PX + 32 + 32) {
      console.warn(`Player ${client.sessionId} too far to board with chest`);
      return;
    }

    // Valid boarding!
    if (!targetShipPose) return;

    // 1. Move player to ship
    player.surface = 'ship';
    player.shipId = targetShipId;

    // Explicitly cast to satisfy TS flow analysis
    const safeShipPose = targetShipPose as ShipPose;

    // Determine loading spot (hull point toward shore)
    const dirX = targetDocking.shorelineWorldX - safeShipPose.x;
    const dirY = targetDocking.shorelineWorldY - safeShipPose.y;
    const hullPoint = getShipHullPoint(safeShipPose.heading, dirX, dirY);

    if (hullPoint) {
      player.deckX = hullPoint.x;
      player.deckY = hullPoint.y;
    } else {
      player.deckX = SHIP_ORIGIN_X;
      player.deckY = SHIP_ORIGIN_Y;
    }

    player.lastDeckX = player.deckX;
    player.lastDeckY = player.deckY;

    const worldPos = deckToWorld(
      player.deckX,
      player.deckY,
      safeShipPose.x,
      safeShipPose.y,
      safeShipPose.heading
    );
    player.worldX = worldPos.x;
    player.worldY = worldPos.y;

    // 2. Handle the chest
    const chestId = player.pushingChestId;
    const chest = this.state.treasureChests.get(chestId);

    // Clear pushing state
    player.isPushing = false;
    player.pushingChestId = '';

    if (chest) {
      chest.pushedBy = '';
      chest.active = false; // "Bank" the chest (hide it)
      // TODO: Increment score or add to ship cargo list
      console.log(`📦 Chest ${chestId} loaded onto ship by ${client.sessionId} `);
    }
  }

  /**
   * Processes a completed dig action.
   */
  private processDig(client: Client, tileX: number, tileY: number): void {
    // Get island ID for this tile
    const islandId = islandIdAt(tileX, tileY, this.worldTerrain, this.islandIdGrid);
    if (islandId < 0) {
      client.send('treasure/digResult', {
        tileX,
        tileY,
        success: false,
        reason: 'invalid_tile' as DigFailReason,
      });
      return;
    }

    // Get treasure for this island
    const treasure = this.buriedTreasureByIslandId.get(islandId);
    if (!treasure) {
      client.send('treasure/digResult', {
        tileX,
        tileY,
        success: false,
        reason: 'invalid_tile' as DigFailReason,
      });
      return;
    }

    // Check if already revealed - still allow digging, just no treasure
    const alreadyRevealed = treasure.revealed;

    // Check if this is the treasure tile
    if (!alreadyRevealed && tileX === treasure.tileX && tileY === treasure.tileY) {
      // Found the treasure!
      treasure.revealed = true;

      // Spawn the treasure chest at this location
      this.spawnTreasureChest(islandId, tileX, tileY);

      client.send('treasure/digResult', {
        tileX,
        tileY,
        success: true,
      });
      console.log(`💰 Player ${client.sessionId} found treasure on island ${islandId} at(${tileX}, ${tileY})`);
    } else {
      // Wrong tile, no treasure here
      client.send('treasure/digResult', {
        tileX,
        tileY,
        success: false,
      });
      console.log(`⛏️ Player ${client.sessionId} finished digging at(${tileX}, ${tileY}) - no treasure`);
    }

    // Track this spot as dug and broadcast to all clients
    const spotKey = `${tileX},${tileY} `;
    if (!this.dugSpots.has(spotKey)) {
      this.dugSpots.add(spotKey);
      this.broadcast('treasure/newDugSpot', { tileX, tileY });
    }
  }

  /**
   * Spawns a treasure chest at the given tile location.
   * Only spawns if no chest already exists for this island.
   */
  private spawnTreasureChest(islandId: number, tileX: number, tileY: number): void {
    const chestId = String(islandId);

    // Don't spawn duplicate chests for the same island
    if (this.state.treasureChests.has(chestId)) {
      console.log(`📦 Chest already exists for island ${islandId}, skipping spawn`);
      return;
    }

    // Compute world position at tile center
    const worldX = this.worldTerrain.originX + (tileX + 0.5) * WORLD_TILE_SIZE;
    const worldY = this.worldTerrain.originY + (tileY + 0.5) * WORLD_TILE_SIZE;

    // Create and add chest state
    const chest = new TreasureChestState();
    chest.id = chestId;
    chest.x = worldX;
    chest.y = worldY;
    chest.active = true;
    chest.pushedBy = '';

    this.state.treasureChests.set(chestId, chest);

    console.log(`Spawned treasure chest for island ${islandId} at world(${worldX.toFixed(1)}, ${worldY.toFixed(1)})`);
  }
}
