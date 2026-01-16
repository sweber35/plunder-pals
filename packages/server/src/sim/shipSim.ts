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
 * Each oar stroke contributes both thrust and turning force.
 * Positive impulse = forward stroke, Negative impulse = backward stroke.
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
  const { left, right } = power;

  // Total power determines thrust direction and magnitude
  // Positive = forward, Negative = backward
  const totalPower = left + right;

  // Calculate steering differential
  // For forward strokes: Left > Right = turn right
  // For backward strokes: Left back > Right back = turn LEFT (opposite!)
  // This is because pushing water backward on the left side pushes the stern right
  const differential = (left - right) * 0.7;

  // Apply yaw (heading change) based on differential
  const yawChange = differential * TURN_SCALE * dt;
  ship.heading += yawChange;

  // Normalize heading to [0, 2*PI)
  while (ship.heading < 0) ship.heading += Math.PI * 2;
  while (ship.heading >= Math.PI * 2) ship.heading -= Math.PI * 2;

  // Apply thrust in the direction of heading (or opposite for backward)
  // Note: heading 0 = ship pointing up (negative Y), so we offset by -PI/2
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
  };
}
