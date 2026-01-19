import { Schema, type, MapSchema, ArraySchema } from '@colyseus/schema';
import { PlayerState } from './PlayerState.js';
import { ShipState } from './ShipState.js';
import { POIOccupancy } from './POIOccupancy.js';
import { TreasureChestState } from './TreasureChestState.js';

/**
 * Debug treasure state for revealing treasure locations in debug mode.
 */
export class DebugTreasureState extends Schema {
  @type('number') islandId: number = 0;
  @type('number') tileX: number = 0;
  @type('number') tileY: number = 0;
}

/**
 * Debug state container for development/testing features.
 */
export class DebugState extends Schema {
  @type('boolean') revealTreasure: boolean = false;
  @type([DebugTreasureState]) buriedTreasures = new ArraySchema<DebugTreasureState>();
}

/**
 * RoomState is the root state schema for the ShipRoom.
 * Contains all players and the shared ship state.
 */
export class RoomState extends Schema {
  /** Map of all players, keyed by session ID */
  @type({ map: PlayerState }) players = new MapSchema<PlayerState>();

  /** The shared ship states, keyed by ship ID */
  @type({ map: ShipState }) ships = new MapSchema<ShipState>();

  /** POI occupancy states, keyed by POI ID */
  @type({ map: POIOccupancy }) poiOccupancy = new MapSchema<POIOccupancy>();

  /** World identifier (for future multi-world support) */
  @type('string') worldId: string = 'default';

  /** Debug state for development features */
  @type(DebugState) debug = new DebugState();

  /** Treasure chests, keyed by chest ID (typically island ID) */
  @type({ map: TreasureChestState }) treasureChests = new MapSchema<TreasureChestState>();
}
