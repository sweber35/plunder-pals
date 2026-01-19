import { Schema, type } from '@colyseus/schema';

/**
 * PlayerState represents a single player's state in the game.
 * This schema is automatically synchronized to all clients via Colyseus.
 */
export class PlayerState extends Schema {
  /** Player's unique session ID */
  @type('string') id: string = '';
  /** Player's team ID ('red' or 'blue') */
  @type('string') teamId: string = '';

  /** ID of the player's home ship */
  @type('string') homeShipId: string = '';

  /** ID of the current ship the player is on (if surface is 'ship') */
  @type('string') shipId: string = '';

  /** Player's current surface: 'ship' for on deck, 'land' for on island */
  /** Player's current surface: 'ship' for on deck, 'land' for on island */
  @type('string') surface: 'ship' | 'land' = 'ship';

  /** Player's current mode: 'walk' for walking, 'helm' for piloting */
  @type('string') mode: 'walk' | 'helm' = 'walk';

  /** Player's X position in deck-local coordinates (valid when surface='ship') */
  @type('number') deckX: number = 0;

  /** Player's Y position in deck-local coordinates (valid when surface='ship') */
  @type('number') deckY: number = 0;

  /** Player's X position in world coordinates (always valid) */
  @type('number') worldX: number = 0;

  /** Player's Y position in world coordinates (always valid) */
  @type('number') worldY: number = 0;

  /** Player's last known deck X position (for boarding back to ship) */
  @type('number') lastDeckX: number = 0;

  /** Player's last known deck Y position (for boarding back to ship) */
  @type('number') lastDeckY: number = 0;

  /** Player's heading/rotation in radians (0 = facing up/north) */
  @type('number') heading: number = 0;

  /** Whether the player is currently pushing a chest */
  @type('boolean') isPushing: boolean = false;

  /** ID of the chest being pushed (empty if not pushing) */
  @type('string') pushingChestId: string = '';
}
