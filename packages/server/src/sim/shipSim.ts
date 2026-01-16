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
}

/**
 * Steps the ship simulation forward by one tick.
 * Each oar stroke contributes both forward thrust and turning force.
 * Single-side strokes still move forward while turning.
 * 
 * @param ship - The ship state to update
 * @param power - Current rowing power (left and right)
 * @param dt - Delta time in seconds
 * @returns Updated rowing power after decay
 */
export function stepShip(
  ship: ShipState,
  power: RowingPower,
  dt: number
): RowingPower {
  const { left, right } = power;

  // Total power from both oars - each stroke contributes forward thrust
  const totalPower = left + right;

  // Calculate steering differential
  // Left > Right = turn right (positive heading change)
  // Right > Left = turn left (negative heading change)
  // Scale down the turn effect so it's easier to go straight
  const differential = (left - right) * 0.7;

  // Apply yaw (heading change) based on differential
  const yawChange = differential * TURN_SCALE * dt;
  ship.heading += yawChange;

  // Normalize heading to [0, 2*PI)
  while (ship.heading < 0) ship.heading += Math.PI * 2;
  while (ship.heading >= Math.PI * 2) ship.heading -= Math.PI * 2;

  // Apply thrust in the direction of heading
  // Note: heading 0 = ship pointing up (negative Y), so we offset by -PI/2
  // Each oar contributes forward thrust, so single-side strokes still move forward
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

  // Apply power decay and return updated power
  return {
    left: left * POWER_DECAY,
    right: right * POWER_DECAY,
  };
}
