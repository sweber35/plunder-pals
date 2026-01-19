import type { ShipState } from '../state/ShipState.js';
import type { CollisionCircle } from '@plunder-pals/shared';
import { SHIP_COLLISION_CIRCLES } from '@plunder-pals/shared';

/**
 * Transforms a collision circle to world coordinates based on a ship's pose
 */
function getCircleWorldPos(
    circle: CollisionCircle,
    shipX: number,
    shipY: number,
    shipHeading: number
): { x: number; y: number; radius: number } {
    const cos = Math.cos(shipHeading);
    const sin = Math.sin(shipHeading);

    // Rotate offset
    const worldOffsetX = circle.offsetX * cos - circle.offsetY * sin;
    const worldOffsetY = circle.offsetX * sin + circle.offsetY * cos;

    return {
        x: shipX + worldOffsetX,
        y: shipY + worldOffsetY,
        radius: circle.radius,
    };
}

/**
 * Resolves collision between two ships by pushing them apart and transfering velocity.
 * @returns boolean True if collision occurred
 */
export function resolveShipShipCollision(
    shipA: ShipState,
    shipB: ShipState,
    dt: number
): boolean {
    let maxPenetration = 0;
    let bestNormalX = 0;
    let bestNormalY = 0;

    // Find deepest penetration among all collision circle pairs
    for (const circleA of SHIP_COLLISION_CIRCLES) {
        const worldA = getCircleWorldPos(circleA, shipA.x, shipA.y, shipA.heading);

        for (const circleB of SHIP_COLLISION_CIRCLES) {
            const worldB = getCircleWorldPos(circleB, shipB.x, shipB.y, shipB.heading);

            const dx = worldA.x - worldB.x; // Vector from B to A
            const dy = worldA.y - worldB.y;
            const distSq = dx * dx + dy * dy;
            const radiusSum = worldA.radius + worldB.radius;

            if (distSq < radiusSum * radiusSum && distSq > 0.0001) {
                const dist = Math.sqrt(distSq);
                const penetration = radiusSum - dist;

                if (penetration > maxPenetration) {
                    maxPenetration = penetration;
                    bestNormalX = dx / dist;
                    bestNormalY = dy / dist;
                }
            }
        }
    }

    if (maxPenetration > 0) {
        // Resolve overlap (push apart equally)
        const pushDist = maxPenetration * 0.5;

        shipA.x += bestNormalX * pushDist;
        shipA.y += bestNormalY * pushDist;

        shipB.x -= bestNormalX * pushDist;
        shipB.y -= bestNormalY * pushDist;

        // Apply impulse (elastic collision)
        const rvx = shipA.vx - shipB.vx;
        const rvy = shipA.vy - shipB.vy;

        const velAlongNormal = rvx * bestNormalX + rvy * bestNormalY;

        // Do not resolve if separating
        if (velAlongNormal > 0) return true;

        const e = 0.2; // Restitution
        const j = -(1 + e) * velAlongNormal / 2;

        const impulseX = j * bestNormalX;
        const impulseY = j * bestNormalY;

        shipA.vx += impulseX;
        shipA.vy += impulseY;
        shipB.vx -= impulseX;
        shipB.vy -= impulseY;

        return true;
    }

    return false;
}
