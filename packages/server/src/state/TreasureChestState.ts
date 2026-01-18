import { Schema, type } from '@colyseus/schema';

/**
 * TreasureChestState represents a pushable treasure chest entity.
 * Synced to all clients via Colyseus Schema.
 */
export class TreasureChestState extends Schema {
  /** Unique identifier (typically island ID as string) */
  @type('string') id: string = '';

  /** World X position */
  @type('number') x: number = 0;

  /** World Y position */
  @type('number') y: number = 0;

  /** Whether the chest is active/visible */
  @type('boolean') active: boolean = true;

  /** Session ID of the player pushing this chest (empty if none) */
  @type('string') pushedBy: string = '';
}
