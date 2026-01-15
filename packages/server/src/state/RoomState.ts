import { Schema, type, MapSchema } from '@colyseus/schema';
import { PlayerState } from './PlayerState.js';
import { ShipState } from './ShipState.js';

/**
 * RoomState is the root state schema for the ShipRoom.
 * Contains all players and the shared ship state.
 */
export class RoomState extends Schema {
  /** Map of all players, keyed by session ID */
  @type({ map: PlayerState }) players = new MapSchema<PlayerState>();

  /** The shared ship state */
  @type(ShipState) ship = new ShipState();

  /** World identifier (for future multi-world support) */
  @type('string') worldId: string = 'default';
}
