import type { PlayerState } from '../state/PlayerState.js';
import type { CollisionSystem } from './collision.js';
import type { Vec2 } from '@plunder-pals/shared';
import { PLAYER_SPEED, PLAYER_RADIUS } from '@plunder-pals/shared';

/**
 * Steps a player's simulation forward by one tick.
 * Applies movement input and resolves collisions.
 * 
 * @param player - The player state to update
 * @param input - Normalized movement input vector
 * @param dt - Delta time in seconds
 * @param collision - Collision system for resolving movement
 */
export function stepPlayer(
  player: PlayerState,
  input: Vec2,
  dt: number,
  collision: CollisionSystem
): void {
  // Skip if no input
  if (input.x === 0 && input.y === 0) {
    return;
  }

  // Calculate movement delta
  const moveX = input.x * PLAYER_SPEED * dt;
  const moveY = input.y * PLAYER_SPEED * dt;

  // Apply movement
  const newX = player.x + moveX;
  const newY = player.y + moveY;

  // Resolve collision
  const resolved = collision.resolveCircle(newX, newY, PLAYER_RADIUS);

  // Update player position
  player.x = resolved.x;
  player.y = resolved.y;

  // Update player heading based on movement direction
  // atan2 gives angle from positive X axis, add PI/2 to make 0 = facing up
  player.heading = Math.atan2(input.y, input.x) + Math.PI / 2;
}
