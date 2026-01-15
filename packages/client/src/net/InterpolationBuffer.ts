import type { Vec2 } from '@plunder-pals/shared';
import { INTERP_DELAY_MS } from '@plunder-pals/shared';

/**
 * Snapshot of a position at a specific time.
 */
export interface Snapshot {
  x: number;
  y: number;
  timestamp: number;
}

/**
 * InterpolationBuffer stores position snapshots and provides
 * interpolated positions for smooth remote player rendering.
 * 
 * Remote players are rendered at a delayed time (now - INTERP_DELAY_MS)
 * to allow for smooth interpolation between received snapshots.
 */
export class InterpolationBuffer {
  private snapshots: Snapshot[] = [];
  private readonly maxSnapshots: number = 3;

  /**
   * Adds a new position snapshot.
   * @param x - X position
   * @param y - Y position
   * @param timestamp - Server timestamp or local receive time
   */
  push(x: number, y: number, timestamp: number): void {
    this.snapshots.push({ x, y, timestamp });

    // Keep only the most recent snapshots
    while (this.snapshots.length > this.maxSnapshots) {
      this.snapshots.shift();
    }
  }

  /**
   * Gets an interpolated position for the given render time.
   * Returns null if there aren't enough snapshots for interpolation.
   * 
   * @param renderTime - The time to interpolate for (typically now - INTERP_DELAY_MS)
   * @returns Interpolated position or null if not enough data
   */
  getInterpolatedPosition(renderTime: number): Vec2 | null {
    if (this.snapshots.length < 2) {
      // Not enough snapshots for interpolation
      // Return the latest position if available
      if (this.snapshots.length === 1) {
        return { x: this.snapshots[0].x, y: this.snapshots[0].y };
      }
      return null;
    }

    // Find the two snapshots that bracket the render time
    let older: Snapshot | null = null;
    let newer: Snapshot | null = null;

    for (let i = 0; i < this.snapshots.length - 1; i++) {
      if (this.snapshots[i].timestamp <= renderTime && 
          this.snapshots[i + 1].timestamp >= renderTime) {
        older = this.snapshots[i];
        newer = this.snapshots[i + 1];
        break;
      }
    }

    // If render time is before all snapshots, use the oldest
    if (!older && !newer && renderTime < this.snapshots[0].timestamp) {
      return { x: this.snapshots[0].x, y: this.snapshots[0].y };
    }

    // If render time is after all snapshots, use the newest
    if (!older && !newer) {
      const latest = this.snapshots[this.snapshots.length - 1];
      return { x: latest.x, y: latest.y };
    }

    // Interpolate between the two snapshots
    if (older && newer) {
      const timeDiff = newer.timestamp - older.timestamp;
      if (timeDiff <= 0) {
        return { x: newer.x, y: newer.y };
      }

      const t = (renderTime - older.timestamp) / timeDiff;
      const clampedT = Math.max(0, Math.min(1, t));

      return {
        x: older.x + (newer.x - older.x) * clampedT,
        y: older.y + (newer.y - older.y) * clampedT,
      };
    }

    return null;
  }

  /**
   * Gets the delayed render time for interpolation.
   * @param currentTime - Current time (typically Date.now())
   * @returns The render time to use for interpolation
   */
  static getRenderTime(currentTime: number): number {
    return currentTime - INTERP_DELAY_MS;
  }

  /**
   * Clears all snapshots.
   */
  clear(): void {
    this.snapshots = [];
  }

  /**
   * Gets the number of stored snapshots.
   */
  getSnapshotCount(): number {
    return this.snapshots.length;
  }

  /**
   * Gets the latest snapshot if available.
   */
  getLatestSnapshot(): Snapshot | null {
    if (this.snapshots.length === 0) return null;
    return this.snapshots[this.snapshots.length - 1];
  }
}
