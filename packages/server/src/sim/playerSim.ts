import type { PlayerState } from '../state/PlayerState.js';
import type { CollisionSystem } from './collision.js';
import type { LandCollisionSystem } from './landCollision.js';
import type { Vec2 } from '@plunder-pals/shared';
import { PLAYER_SPEED, PLAYER_RADIUS, LAND_PLAYER_SPEED, deckToWorld } from '@plunder-pals/shared';

/**
 * Ship pose for coordinate transformation.
 */
export interface ShipPose {
  x: number;
  y: number;
  heading: number;
}

/**
 * Steps a player's simulation forward by one tick.
 * Handles both ship-surface and land-surface players.
 * 
 * @param player - The player state to update
 * @param input - Normalized movement input vector
 * @param dt - Delta time in seconds
 * @param deckCollision - Collision system for deck movement (used when surface='ship')
 * @param landCollision - Collision system for land movement (used when surface='land')
 * @param shipPose - Current ship pose for coordinate transformation
 */
export function stepPlayer(
  player: PlayerState,
  input: Vec2,
  dt: number,
  deckCollision: CollisionSystem,
  landCollision: LandCollisionSystem | null,
  shipPose?: ShipPose
): void {
  if (player.surface === 'ship' && shipPose) {
    stepPlayerOnShip(player, input, dt, deckCollision, shipPose);
  } else {
    stepPlayerOnLand(player, input, dt, landCollision);
  }
}

/**
 * Steps a player walking on the ship deck.
 */
function stepPlayerOnShip(
  player: PlayerState,
  input: Vec2,
  dt: number,
  collision: CollisionSystem,
  shipPose: ShipPose
): void {
  // Skip if no input
  if (input.x === 0 && input.y === 0) {
    // Still need to update world coordinates based on ship pose
    updateWorldCoordsFromDeck(player, shipPose);
    return;
  }

  // Calculate movement delta in deck space
  const moveX = input.x * PLAYER_SPEED * dt;
  const moveY = input.y * PLAYER_SPEED * dt;

  // Apply movement
  const newX = player.deckX + moveX;
  const newY = player.deckY + moveY;

  // Resolve collision in deck space
  const resolved = collision.resolveCircle(newX, newY, PLAYER_RADIUS);

  // Update player deck position
  player.deckX = resolved.x;
  player.deckY = resolved.y;

  // Update last known deck position
  player.lastDeckX = player.deckX;
  player.lastDeckY = player.deckY;

  // Update world coordinates from deck position
  updateWorldCoordsFromDeck(player, shipPose);

  // Update player heading based on movement direction
  player.heading = Math.atan2(input.y, input.x) + Math.PI / 2;
}

/**
 * Steps a player walking on land.
 */
function stepPlayerOnLand(
  player: PlayerState,
  input: Vec2,
  dt: number,
  collision: LandCollisionSystem | null
): void {
  // Skip if no input
  if (input.x === 0 && input.y === 0) {
    return;
  }

  // Calculate movement delta in world space
  const moveX = input.x * LAND_PLAYER_SPEED * dt;
  const moveY = input.y * LAND_PLAYER_SPEED * dt;

  // Apply movement
  const newX = player.worldX + moveX;
  const newY = player.worldY + moveY;

  // Resolve collision if collision system is available
  if (collision) {
    const resolved = collision.resolveCircle(newX, newY, PLAYER_RADIUS);
    player.worldX = resolved.x;
    player.worldY = resolved.y;
  } else {
    player.worldX = newX;
    player.worldY = newY;
  }

  // Update player heading based on movement direction
  player.heading = Math.atan2(input.y, input.x) + Math.PI / 2;
}

/**
 * Updates player's world coordinates from their deck position and ship pose.
 */
function updateWorldCoordsFromDeck(player: PlayerState, shipPose: ShipPose): void {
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
