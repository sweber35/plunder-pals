import { Schema, type } from '@colyseus/schema';

/**
 * PlayerState represents a single player's state in the game.
 * This schema is automatically synchronized to all clients via Colyseus.
 */
export class PlayerState extends Schema {
  /** Player's unique session ID */
  @type('string') id: string = '';

  /** Player's X position in world coordinates */
  @type('number') x: number = 0;

  /** Player's Y position in world coordinates */
  @type('number') y: number = 0;

  /** Player's heading/rotation in radians (0 = facing up/north) */
  @type('number') heading: number = 0;

  /** Player's current mode: 'deck' for walking, 'helm' for piloting */
  @type('string') mode: 'deck' | 'helm' = 'deck';
}
