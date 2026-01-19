import { Client, Room } from 'colyseus.js';
import type { Vec2, DigFailReason } from '@plunder-pals/shared';
import { CLIENT_SEND_HZ } from '@plunder-pals/shared';

/**
 * PlayerStateData type matching the server's Colyseus schema.
 * This is a simplified interface for client-side use.
 */
export interface PlayerStateData {
  id: string;
  x: number;
  y: number;
  mode: 'deck' | 'helm';
  isPushing?: boolean;
  onChange?: (callback: () => void) => void;
}

export interface ShipStateData {
  id: string;
  teamId: string;
  x: number;
  y: number;
  heading: number;
  vx: number;
  vy: number;
  onChange?: (callback: () => void) => void;
}

/**
 * Colyseus MapSchema interface for players
 */
export interface PlayersMap {
  get(key: string): PlayerStateData | undefined;
  forEach(callback: (player: PlayerStateData, key: string) => void): void;
  onAdd(callback: (player: PlayerStateData, key: string) => void): void;
  onRemove(callback: (player: PlayerStateData, key: string) => void): void;
}

export interface RoomStateData {
  players: PlayersMap;
  ship: ShipStateData;
  worldId: string;
  debug?: {
    revealTreasure: boolean;
    buriedTreasures: Array<{ islandId: number; tileX: number; tileY: number }>;
  };
  treasureChests?: {
    forEach(callback: (chest: { id: string; x: number; y: number; active: boolean; pushedBy: string }, key: string) => void): void;
    onAdd?(callback: (chest: { id: string; x: number; y: number; active: boolean; pushedBy: string }, key: string) => void): void;
    onRemove?(callback: (chest: { id: string; x: number; y: number; active: boolean; pushedBy: string }, key: string) => void): void;
  };
}

/**
 * NetworkClient handles Colyseus connection and message sending.
 * Provides methods for connecting to the server and sending game inputs.
 */
export class NetworkClient {
  private client: Client | null = null;
  private room: Room<RoomStateData> | null = null;
  private seq: number = 0;
  private localPlayerId: string | null = null;

  // Rate limiting for input sending
  private sendAccumulator: number = 0;
  private readonly sendInterval: number = 1000 / CLIENT_SEND_HZ;
  private pendingMove: Vec2 | null = null;
  private pendingRow: { left: number; right: number } | null = null;

  // Ships state from custom messages (workaround for nested schema sync)
  private shipsState: Array<{ shipId: string; teamId: string; x: number; y: number; heading: number; vx: number; vy: number }> = [];
  private shipsStateListeners: Array<(state: typeof this.shipsState) => void> = [];

  // POI message listeners
  private poiStatusListeners: Array<(status: { poiId: string; occupied: boolean; occupiedBy: string | null }) => void> = [];
  private poiGrantedListeners: Array<(poiId: string) => void> = [];
  private poiDeniedListeners: Array<(poiId: string, reason: string) => void> = [];

  // Players state listeners (custom message workaround for schema sync)
  private playersStateListeners: Array<(players: Array<{ id: string; teamId: string; homeShipId: string; shipId: string; deckX: number; deckY: number; worldX: number; worldY: number; heading: number; mode: string; surface: string; isDigging?: boolean; isPushing?: boolean; pushingChestId?: string }>) => void> = [];

  // Treasure dig result listeners
  private digResultListeners: Array<(result: { tileX: number; tileY: number; success: boolean; reason?: DigFailReason }) => void> = [];

  // Dig start listeners
  private digStartListeners: Array<(data: { tileX: number; tileY: number; durationMs: number }) => void> = [];

  // Debug treasures (received via custom message)
  private debugTreasures: Array<{ islandId: number; tileX: number; tileY: number }> | null = null;
  private debugTreasureListeners: Array<(treasures: Array<{ islandId: number; tileX: number; tileY: number }>) => void> = [];

  // Dug spots tracking
  private dugSpots: Set<string> = new Set();
  private dugSpotListeners: Array<(spot: { tileX: number; tileY: number }) => void> = [];

  // Treasure chest state (from custom message workaround)
  private treasureChests: Array<{ id: string; x: number; y: number; active: boolean; pushedBy: string }> = [];
  private treasureChestListeners: Array<(chests: Array<{ id: string; x: number; y: number; active: boolean; pushedBy: string }>) => void> = [];

  /**
   * Connects to the Colyseus server.
   * Uses same-origin /colyseus path for tunnel/proxy compatibility.
   * Falls back to direct connection for local development.
   */
  async connect(serverUrl?: string): Promise<void> {
    let url: string;

    if (serverUrl) {
      // Explicit URL provided
      url = serverUrl;
    } else {
      // Use same-origin WebSocket path (works with Vite proxy and cloudflared tunnel)
      const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      url = `${protocol}//${window.location.host}/colyseus`;
    }

    this.client = new Client(url);
    console.log(`🔌 Connecting to ${url}...`);
  }

  /**
   * Joins a room by name.
   * @param roomName - The name of the room to join (default: 'ship')
   * @returns The joined room instance
   */
  async joinRoom(roomName: string = 'ship'): Promise<Room<RoomStateData>> {
    if (!this.client) {
      throw new Error('Not connected. Call connect() first.');
    }

    this.room = await this.client.joinOrCreate<RoomStateData>(roomName);

    // Listen for welcome message
    this.room.onMessage('server/welcome', (message: { serverTime: number; yourId: string }) => {
      this.localPlayerId = message.yourId;
      console.log(`👋 Welcome! Your ID: ${message.yourId}, Server time: ${message.serverTime}`);
    });

    // Listen for ships state updates (workaround for nested schema sync issue)
    this.room.onMessage('ships/state', (data: { ships: Array<{ shipId: string; teamId: string; x: number; y: number; heading: number; vx: number; vy: number }> }) => {
      this.shipsState = data.ships;
      // Notify all listeners
      for (const listener of this.shipsStateListeners) {
        listener(data.ships);
      }
    });

    // Listen for POI status updates
    this.room.onMessage('server/poi-status', (data: { poiId: string; occupied: boolean; occupiedBy: string | null }) => {
      for (const listener of this.poiStatusListeners) {
        listener(data);
      }
    });

    // Listen for POI granted
    this.room.onMessage('server/poi-granted', (data: { poiId: string }) => {
      for (const listener of this.poiGrantedListeners) {
        listener(data.poiId);
      }
    });

    // Listen for POI denied
    this.room.onMessage('server/poi-denied', (data: { poiId: string; reason: string }) => {
      for (const listener of this.poiDeniedListeners) {
        listener(data.poiId, data.reason);
      }
    });

    // Listen for players state updates (workaround for schema sync issue)
    this.room.onMessage('players/state', (data: { players: Array<{ id: string; teamId: string; homeShipId: string; shipId: string; deckX: number; deckY: number; worldX: number; worldY: number; heading: number; mode: string; surface: string; isDigging?: boolean; isPushing?: boolean; pushingChestId?: string }> }) => {
      for (const listener of this.playersStateListeners) {
        listener(data.players);
      }
    });

    // Listen for treasure dig start
    this.room.onMessage('treasure/digStart', (data: { tileX: number; tileY: number; durationMs: number }) => {
      for (const listener of this.digStartListeners) {
        listener(data);
      }
    });

    // Listen for treasure dig results
    this.room.onMessage('treasure/digResult', (data: { tileX: number; tileY: number; success: boolean; reason?: DigFailReason }) => {
      for (const listener of this.digResultListeners) {
        listener(data);
      }
    });

    // Listen for debug treasures (workaround for schema sync issue)
    this.room.onMessage('debug/treasures', (data: { treasures: Array<{ islandId: number; tileX: number; tileY: number }> }) => {
      console.log(`🔍 Received ${data.treasures.length} debug treasures`);
      this.debugTreasures = data.treasures;
      for (const listener of this.debugTreasureListeners) {
        listener(data.treasures);
      }
    });

    // Listen for initial dug spots (sent on join)
    this.room.onMessage('treasure/dugSpots', (data: { spots: Array<{ tileX: number; tileY: number }> }) => {
      console.log(`🕳️ Received ${data.spots.length} existing dug spots`);
      for (const spot of data.spots) {
        const key = `${spot.tileX},${spot.tileY}`;
        this.dugSpots.add(key);
        for (const listener of this.dugSpotListeners) {
          listener(spot);
        }
      }
    });

    // Listen for new dug spots (broadcast when someone digs)
    this.room.onMessage('treasure/newDugSpot', (data: { tileX: number; tileY: number }) => {
      const key = `${data.tileX},${data.tileY}`;
      if (!this.dugSpots.has(key)) {
        this.dugSpots.add(key);
        for (const listener of this.dugSpotListeners) {
          listener(data);
        }
      }
    });

    // Listen for treasure chest state updates (workaround for schema sync issue)
    this.room.onMessage('treasure/chestState', (data: { chests: Array<{ id: string; x: number; y: number; active: boolean; pushedBy: string }> }) => {
      this.treasureChests = data.chests;
      for (const listener of this.treasureChestListeners) {
        listener(data.chests);
      }
    });

    console.log(`🚢 Joined room: ${roomName}`);
    return this.room;
  }

  /**
   * Sends a movement input to the server.
   * Inputs are rate-limited to CLIENT_SEND_HZ.
   * @param move - Normalized movement vector
   */
  sendMove(move: Vec2): void {
    if (!this.room) return;

    this.pendingMove = move;
  }

  /**
   * Sends a rowing input to the server.
   * Inputs are rate-limited to CLIENT_SEND_HZ.
   * @param left - Left impulse (0-1)
   * @param right - Right impulse (0-1)
   */
  sendRow(left: number, right: number): void {
    if (!this.room) return;

    this.pendingRow = { left, right };
  }

  /**
   * Checks if the room connection is open and ready to send messages.
   */
  private isConnectionOpen(): boolean {
    if (!this.room) return false;
    // Check if the underlying WebSocket connection is open
    const connection = (this.room as unknown as { connection?: { isOpen?: boolean } }).connection;
    return connection?.isOpen !== false;
  }

  /**
   * Updates the network client. Should be called every frame.
   * Handles rate-limited sending of inputs.
   * @param dt - Delta time in milliseconds
   */
  update(dt: number): void {
    if (!this.room || !this.isConnectionOpen()) return;

    this.sendAccumulator += dt;

    if (this.sendAccumulator >= this.sendInterval) {
      this.sendAccumulator -= this.sendInterval;

      // Send pending move input
      if (this.pendingMove) {
        this.seq++;
        this.room.send('input/move', {
          seq: this.seq,
          move: this.pendingMove,
        });
        this.pendingMove = null;
      }

      // Send pending row input
      if (this.pendingRow) {
        this.seq++;
        this.room.send('input/row', {
          seq: this.seq,
          left: this.pendingRow.left,
          right: this.pendingRow.right,
        });
        this.pendingRow = null;
      }
    }
  }

  /**
   * Gets the current room instance.
   */
  getRoom(): Room<RoomStateData> | null {
    return this.room;
  }

  /**
   * Gets the local player's session ID.
   */
  getLocalPlayerId(): string | null {
    return this.localPlayerId;
  }

  /**
   * Checks if connected to a room.
   */
  isConnected(): boolean {
    return this.room !== null;
  }

  /**
   * Disconnects from the current room.
   */
  async disconnect(): Promise<void> {
    if (this.room) {
      await this.room.leave();
      this.room = null;
    }
    this.localPlayerId = null;
    this.seq = 0;
  }

  /**
   * Gets the current sequence number.
   */
  getSeq(): number {
    return this.seq;
  }

  /**
   * Gets the current ships state.
   */
  getShipsState(): Array<{ shipId: string; teamId: string; x: number; y: number; heading: number; vx: number; vy: number }> {
    return this.shipsState;
  }

  /**
   * Subscribes to ships state updates.
   * @param listener - Callback function called when ships state changes
   * @returns Unsubscribe function
   */
  onShipsState(listener: (state: Array<{ shipId: string; teamId: string; x: number; y: number; heading: number; vx: number; vy: number }>) => void): () => void {
    this.shipsStateListeners.push(listener);
    return () => {
      const index = this.shipsStateListeners.indexOf(listener);
      if (index !== -1) {
        this.shipsStateListeners.splice(index, 1);
      }
    };
  }

  /**
   * Requests to interact with a POI
   */
  sendPOIInteract(poiId: string): void {
    if (!this.room || !this.isConnectionOpen()) return;
    this.seq++;
    this.room.send('input/poi-interact', { seq: this.seq, poiId });
  }

  /**
   * Releases a POI interaction
   */
  sendPOIRelease(poiId: string): void {
    if (!this.room || !this.isConnectionOpen()) return;
    this.seq++;
    this.room.send('input/poi-release', { seq: this.seq, poiId });
  }

  /**
   * Subscribe to POI status updates
   */
  onPOIStatus(listener: (status: { poiId: string; occupied: boolean; occupiedBy: string | null }) => void): () => void {
    this.poiStatusListeners.push(listener);
    return () => {
      const index = this.poiStatusListeners.indexOf(listener);
      if (index !== -1) this.poiStatusListeners.splice(index, 1);
    };
  }

  /**
   * Subscribe to POI granted events
   */
  onPOIGranted(listener: (poiId: string) => void): () => void {
    this.poiGrantedListeners.push(listener);
    return () => {
      const index = this.poiGrantedListeners.indexOf(listener);
      if (index !== -1) this.poiGrantedListeners.splice(index, 1);
    };
  }

  /**
   * Subscribe to POI denied events
   */
  onPOIDenied(listener: (poiId: string, reason: string) => void): () => void {
    this.poiDeniedListeners.push(listener);
    return () => {
      const index = this.poiDeniedListeners.indexOf(listener);
      if (index !== -1) this.poiDeniedListeners.splice(index, 1);
    };
  }

  /**
   * Subscribe to players state updates (custom message workaround for schema sync)
   */
  onPlayersState(listener: (players: Array<{ id: string; teamId: string; homeShipId: string; shipId: string; deckX: number; deckY: number; worldX: number; worldY: number; heading: number; mode: string; surface: string; isDigging?: boolean; isPushing?: boolean; pushingChestId?: string }>) => void): () => void {
    this.playersStateListeners.push(listener);
    return () => {
      const index = this.playersStateListeners.indexOf(listener);
      if (index !== -1) this.playersStateListeners.splice(index, 1);
    };
  }

  /**
   * Requests to board ship with treasure chest
   */
  boardWithChest(): void {
    if (!this.room || !this.isConnectionOpen()) return;
    this.room.send('treasure/boardWithChest', {});
  }

  /**
   * Sends a start dig request to the server
   */
  sendStartDig(): void {
    if (!this.room || !this.isConnectionOpen()) return;
    this.room.send('treasure/startDig', {});
  }

  /**
   * Subscribe to dig start events
   */
  onDigStart(listener: (data: { tileX: number; tileY: number; durationMs: number }) => void): () => void {
    this.digStartListeners.push(listener);
    return () => {
      const index = this.digStartListeners.indexOf(listener);
      if (index !== -1) this.digStartListeners.splice(index, 1);
    };
  }

  /**
   * Subscribe to treasure dig result events
   */
  onDigResult(listener: (result: { tileX: number; tileY: number; success: boolean; reason?: DigFailReason }) => void): () => void {
    this.digResultListeners.push(listener);
    return () => {
      const index = this.digResultListeners.indexOf(listener);
      if (index !== -1) this.digResultListeners.splice(index, 1);
    };
  }

  /**
   * Gets the debug treasures (received via custom message)
   */
  getDebugTreasures(): Array<{ islandId: number; tileX: number; tileY: number }> | null {
    return this.debugTreasures;
  }

  /**
   * Subscribe to debug treasure updates
   */
  onDebugTreasures(listener: (treasures: Array<{ islandId: number; tileX: number; tileY: number }>) => void): () => void {
    this.debugTreasureListeners.push(listener);
    // If we already have treasures, notify immediately
    if (this.debugTreasures) {
      listener(this.debugTreasures);
    }
    return () => {
      const index = this.debugTreasureListeners.indexOf(listener);
      if (index !== -1) this.debugTreasureListeners.splice(index, 1);
    };
  }

  /**
   * Gets all dug spots as an array
   */
  getDugSpots(): Array<{ tileX: number; tileY: number }> {
    return Array.from(this.dugSpots).map(key => {
      const [x, y] = key.split(',').map(Number);
      return { tileX: x, tileY: y };
    });
  }

  /**
   * Subscribe to new dug spot events
   */
  onDugSpot(listener: (spot: { tileX: number; tileY: number }) => void): () => void {
    this.dugSpotListeners.push(listener);
    // Notify immediately for existing spots
    for (const key of this.dugSpots) {
      const [x, y] = key.split(',').map(Number);
      listener({ tileX: x, tileY: y });
    }
    return () => {
      const index = this.dugSpotListeners.indexOf(listener);
      if (index !== -1) this.dugSpotListeners.splice(index, 1);
    };
  }

  /**
   * Gets all treasure chests from cached message state
   */
  getTreasureChests(): Array<{ id: string; x: number; y: number; active: boolean; pushedBy: string }> {
    return this.treasureChests;
  }

  /**
   * Subscribe to treasure chest state updates
   */
  onTreasureChests(listener: (chests: Array<{ id: string; x: number; y: number; active: boolean; pushedBy: string }>) => void): () => void {
    this.treasureChestListeners.push(listener);
    // Notify immediately if we have cached data
    if (this.treasureChests.length > 0) {
      listener(this.treasureChests);
    }
    return () => {
      const index = this.treasureChestListeners.indexOf(listener);
      if (index !== -1) this.treasureChestListeners.splice(index, 1);
    };
  }
}
