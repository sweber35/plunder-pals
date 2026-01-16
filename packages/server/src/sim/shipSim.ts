import type { ShipState } from '../state/ShipState.js';
import {
  THRUST_SCALE,
  TURN_SCALE,
  DRAG,
  MAX_SPEED,
  POWER_DECAY,
} from '@plunder-pals/shared';

/**
 * Rowing power state for the ship
 */
export interface RowingPower {
  left: number;
  right: number;
  leftLastActive: number;  // Timestamp when left oar last had significant power
  rightLastActive: number; // Timestamp when right oar last had significant power
}

// Time window (in ms) within which both oars are considered "rowing together"
const SYNC_WINDOW_MS = 500;
// Minimum power to consider an oar "active"
const ACTIVE_THRESHOLD = 0.1;
// Maximum accumulated power per oar (limits turn rate)
const MAX_POWER = 1.5;
// Maximum turn rate in radians per second (hard cap)
const MAX_TURN_RATE = 0.5;

/**
 * Steps the ship simulation forward by one tick.
 * Each oar stroke contributes both thrust and turning force.
 * When both oars are active within a time window, the turning differential
 * is dampened to make it easier to row straight.
 * 
 * @param ship - The ship state to update
 * @param power - Current rowing power (left and right, can be negative for backward strokes)
 * @param dt - Delta time in seconds
 * @returns Updated rowing power after decay
 */
export function stepShip(
  ship: ShipState,
  power: RowingPower,
  dt: number
): RowingPower {
  // Clamp power to prevent excessive accumulation
  const left = Math.max(-MAX_POWER, Math.min(MAX_POWER, power.left));
  const right = Math.max(-MAX_POWER, Math.min(MAX_POWER, power.right));
  const now = Date.now();
  
  // Track when each oar was last active
  let leftLastActive = power.leftLastActive || 0;
  let rightLastActive = power.rightLastActive || 0;
  
  if (Math.abs(left) > ACTIVE_THRESHOLD) {
    leftLastActive = now;
  }
  if (Math.abs(right) > ACTIVE_THRESHOLD) {
    rightLastActive = now;
  }

  // Total power determines thrust direction and magnitude
  const totalPower = left + right;

  // Calculate steering differential
  let differential = left - right;
  
  // Calculate how "synced" the oars are using smooth interpolation
  const timeSinceLeftActive = now - leftLastActive;
  const timeSinceRightActive = now - rightLastActive;
  
  // Both oars need to have been active recently for sync dampening
  const leftActivity = Math.max(0, 1 - timeSinceLeftActive / SYNC_WINDOW_MS);
  const rightActivity = Math.max(0, 1 - timeSinceRightActive / SYNC_WINDOW_MS);
  
  // Sync factor is high (close to 1) when both oars are active, low when only one
  const syncFactor = leftActivity * rightActivity;
  
  // Dampen differential smoothly: more dampening when synced
  // At full sync: 0.15x, at no sync: 0.6x (smooth transition)
  const dampenFactor = 0.6 - (syncFactor * 0.45);
  differential *= dampenFactor;

  // Calculate raw turn rate
  let turnRate = differential * TURN_SCALE;
  
  // Hard cap on turn rate to prevent sharp turns
  turnRate = Math.max(-MAX_TURN_RATE, Math.min(MAX_TURN_RATE, turnRate));

  // Apply yaw (heading change)
  ship.heading += turnRate * dt;

  // Normalize heading to [0, 2*PI)
  while (ship.heading < 0) ship.heading += Math.PI * 2;
  while (ship.heading >= Math.PI * 2) ship.heading -= Math.PI * 2;

  // Apply thrust in the direction of heading
  const thrustAngle = ship.heading - Math.PI / 2;
  const thrustMagnitude = totalPower * THRUST_SCALE * 0.6 * dt;
  const thrustX = Math.cos(thrustAngle) * thrustMagnitude;
  const thrustY = Math.sin(thrustAngle) * thrustMagnitude;

  // Add thrust to velocity
  ship.vx += thrustX;
  ship.vy += thrustY;

  // Apply drag to velocity
  ship.vx *= DRAG;
  ship.vy *= DRAG;

  // Clamp velocity to max speed
  const speed = Math.sqrt(ship.vx * ship.vx + ship.vy * ship.vy);
  if (speed > MAX_SPEED) {
    const scale = MAX_SPEED / speed;
    ship.vx *= scale;
    ship.vy *= scale;
  }

  // Update position based on velocity
  ship.x += ship.vx * dt;
  ship.y += ship.vy * dt;

  // Apply power decay (decay towards zero, preserving sign)
  return {
    left: left * POWER_DECAY,
    right: right * POWER_DECAY,
    leftLastActive,
    rightLastActive,
  };
}
