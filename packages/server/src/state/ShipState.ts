import { Schema, type } from '@colyseus/schema';

/**
 * ShipState represents the shared ship's state.
 * This schema is automatically synchronized to all clients via Colyseus.
 */
export class ShipState extends Schema {
  /** Unique identifier for the ship */
  @type('string') id: string = '';

  /** Team ID ('red' or 'blue') */
  @type('string') teamId: string = '';

  /** Ship's X position in world coordinates */
  @type('number') x: number = 0;

  /** Ship's Y position in world coordinates */
  @type('number') y: number = 0;

  /** Ship's heading in radians (0 = facing right, PI/2 = facing down) */
  @type('number') heading: number = 0;

  /** Ship's X velocity */
  @type('number') vx: number = 0;

  /** Ship's Y velocity */
  @type('number') vy: number = 0;
}
