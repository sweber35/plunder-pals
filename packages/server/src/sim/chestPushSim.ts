import type { Vec2 } from '@plunder-pals/shared';
import type { MapSchema } from '@colyseus/schema';
import type { TreasureChestState } from '../state/TreasureChestState.js';
import type { PlayerState } from '../state/PlayerState.js';
import type { LandCollisionSystem } from './landCollision.js';
import {
  PLAYER_RADIUS,
  CHEST_RADIUS_PX,
  CHEST_PUSH_SPEED_PX_S,
  CHEST_ATTACH_EPSILON_PX,
  CHEST_DETACH_DISTANCE_PX,
  CHEST_INPUT_DEADZONE,
  CHEST_ATTACH_DOT_THRESHOLD,
} from '@plunder-pals/shared';

export interface ChestPushContext {
  players: MapSchema<PlayerState>;
  playerInputs: Map<string, Vec2>;
  treasureChests: MapSchema<TreasureChestState>;
  landCollision: LandCollisionSystem;
  dt: number;
}

export interface AttachEligibility {
  eligible: boolean;
  dot: number;
  distance: number;
}

/**
 * Computes the magnitude of a 2D vector.
 */
function magnitude(x: number, y: number): number {
  return Math.sqrt(x * x + y * y);
}

/**
 * Normalizes a 2D vector. Returns zero vector if magnitude is too small.
 */
function normalize(x: number, y: number): Vec2 {
  const mag = magnitude(x, y);
  if (mag < 0.0001) {
    return { x: 0, y: 0 };
  }
  return { x: x / mag, y: y / mag };
}

/**
 * Computes the dot product of two 2D vectors.
 */
function dot(ax: number, ay: number, bx: number, by: number): number {
  return ax * bx + ay * by;
}

/**
 * Checks if a player is eligible to attach to a chest.
 */
export function canAttachToChest(
  playerX: number,
  playerY: number,
  playerRadius: number,
  chestX: number,
  chestY: number,
  chestRadius: number,
  inputX: number,
  inputY: number
): AttachEligibility {
  // Calculate distance between player and chest centers
  const dx = chestX - playerX;
  const dy = chestY - playerY;
  const distance = magnitude(dx, dy);
  
  // Check distance eligibility
  const maxAttachDistance = playerRadius + chestRadius + CHEST_ATTACH_EPSILON_PX;
  if (distance > maxAttachDistance) {
    return { eligible: false, dot: 0, distance };
  }
  
  // Check input magnitude (must have non-zero input)
  const inputMag = magnitude(inputX, inputY);
  if (inputMag < CHEST_INPUT_DEADZONE) {
    return { eligible: false, dot: 0, distance };
  }
  
  // Normalize input and direction to chest
  const inputNorm = normalize(inputX, inputY);
  const toChestNorm = normalize(dx, dy);
  
  // Calculate dot product (how much input points toward chest)
  const dotProduct = dot(inputNorm.x, inputNorm.y, toChestNorm.x, toChestNorm.y);
  
  // Check if input is pointing toward chest
  if (dotProduct < CHEST_ATTACH_DOT_THRESHOLD) {
    return { eligible: false, dot: dotProduct, distance };
  }
  
  return { eligible: true, dot: dotProduct, distance };
}

/**
 * Checks if a pushing player should detach from a chest.
 */
export function shouldDetach(
  playerX: number,
  playerY: number,
  chestX: number,
  chestY: number,
  inputX: number,
  inputY: number,
  inputMagnitude: number
): boolean {
  // Detach if input magnitude is below deadzone
  if (inputMagnitude < CHEST_INPUT_DEADZONE) {
    return true;
  }
  
  // Calculate direction from player to chest
  const dx = chestX - playerX;
  const dy = chestY - playerY;
  const distance = magnitude(dx, dy);
  
  // Detach if too far from chest
  if (distance > CHEST_DETACH_DISTANCE_PX) {
    return true;
  }
  
  // Normalize input and direction to chest
  const inputNorm = normalize(inputX, inputY);
  const toChestNorm = normalize(dx, dy);
  
  // Detach if input points away from chest (dot < 0)
  const dotProduct = dot(inputNorm.x, inputNorm.y, toChestNorm.x, toChestNorm.y);
  if (dotProduct < 0) {
    return true;
  }
  
  return false;
}


/**
 * Processes chest pushing for all chests and players.
 * Handles attachment, movement, terrain collision, and detachment.
 */
export function stepChestPush(ctx: ChestPushContext): void {
  const { players, playerInputs, treasureChests, landCollision, dt } = ctx;
  
  // Process each chest
  treasureChests.forEach((chest) => {
    if (!chest.active) return;
    
    // If chest has a pusher, validate they're still eligible
    if (chest.pushedBy) {
      const pusher = players.get(chest.pushedBy);
      const input = playerInputs.get(chest.pushedBy) || { x: 0, y: 0 };
      const inputMag = magnitude(input.x, input.y);
      
      // Check if pusher should detach
      if (!pusher || pusher.surface !== 'land' || 
          shouldDetach(pusher.worldX, pusher.worldY, chest.x, chest.y, input.x, input.y, inputMag)) {
        // Detach the pusher
        if (pusher) {
          pusher.isPushing = false;
          pusher.pushingChestId = '';
        }
        chest.pushedBy = '';
      }
    }
    
    // If no pusher, find best candidate
    if (!chest.pushedBy) {
      let bestSessionId: string | null = null;
      let bestDot = -Infinity;
      let bestDistance = Infinity;
      
      players.forEach((player, sessionId) => {
        // Only land players can push
        if (player.surface !== 'land') return;
        
        // Skip players already pushing another chest
        if (player.isPushing && player.pushingChestId !== chest.id) return;
        
        const input = playerInputs.get(sessionId) || { x: 0, y: 0 };
        const eligibility = canAttachToChest(
          player.worldX, player.worldY, PLAYER_RADIUS,
          chest.x, chest.y, CHEST_RADIUS_PX,
          input.x, input.y
        );
        
        if (eligibility.eligible) {
          // Select best candidate by highest dot, then closest distance
          if (eligibility.dot > bestDot ||
              (eligibility.dot === bestDot && eligibility.distance < bestDistance)) {
            bestSessionId = sessionId;
            bestDot = eligibility.dot;
            bestDistance = eligibility.distance;
          }
        }
      });
      
      // Attach best candidate
      if (bestSessionId) {
        const player = players.get(bestSessionId);
        if (player) {
          chest.pushedBy = bestSessionId;
          player.isPushing = true;
          player.pushingChestId = chest.id;
        }
      }
    }
    
    // If chest has a pusher, move the chest
    if (chest.pushedBy) {
      const pusher = players.get(chest.pushedBy);
      const input = playerInputs.get(chest.pushedBy) || { x: 0, y: 0 };
      
      if (pusher) {
        // Normalize input to get push direction
        const pushDir = normalize(input.x, input.y);
        
        if (pushDir.x !== 0 || pushDir.y !== 0) {
          // Propose new chest position
          const proposedX = chest.x + pushDir.x * CHEST_PUSH_SPEED_PX_S * dt;
          const proposedY = chest.y + pushDir.y * CHEST_PUSH_SPEED_PX_S * dt;
          
          // Resolve terrain collision for chest
          const resolvedChest = landCollision.resolveCircle(proposedX, proposedY, CHEST_RADIUS_PX);
          chest.x = resolvedChest.x;
          chest.y = resolvedChest.y;
          
          // Position player behind chest along negative push direction
          const playerOffsetDist = PLAYER_RADIUS + CHEST_RADIUS_PX + 1;
          const proposedPlayerX = chest.x - pushDir.x * playerOffsetDist;
          const proposedPlayerY = chest.y - pushDir.y * playerOffsetDist;
          
          // Resolve terrain collision for player
          const resolvedPlayer = landCollision.resolveCircle(proposedPlayerX, proposedPlayerY, PLAYER_RADIUS);
          pusher.worldX = resolvedPlayer.x;
          pusher.worldY = resolvedPlayer.y;
          
          // Update player heading to face push direction
          pusher.heading = Math.atan2(pushDir.y, pushDir.x);
        }
      }
    }
  });
}
