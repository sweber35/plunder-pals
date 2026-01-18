import { Container, Graphics } from 'pixi.js';
import { CHEST_RADIUS_PX, INTERP_DELAY_MS } from '@plunder-pals/shared';

/**
 * Treasure chest state data from server
 */
export interface TreasureChestData {
  id: string;
  x: number;
  y: number;
  active: boolean;
  pushedBy: string;
}

/**
 * Snapshot for chest position interpolation
 */
interface ChestSnapshot {
  x: number;
  y: number;
  timestamp: number;
}

/**
 * Renders treasure chests on the land scene.
 * Chests are synced from server state with interpolation for smooth movement.
 */
export class TreasureChestRenderer {
  readonly container: Container;
  private chestSprites: Map<string, Graphics> = new Map();
  private chestSnapshots: Map<string, ChestSnapshot[]> = new Map();
  private chestPushedBy: Map<string, string> = new Map();
  private readonly maxSnapshots = 3;

  constructor() {
    this.container = new Container();
  }

  /**
   * Updates chest states from server data (pushes new snapshots)
   */
  updateChests(chests: TreasureChestData[]): void {
    const currentIds = new Set<string>();
    const now = Date.now();

    for (const chest of chests) {
      if (!chest.active) continue;
      
      currentIds.add(chest.id);

      // Create sprite if needed
      let sprite = this.chestSprites.get(chest.id);
      if (!sprite) {
        sprite = this.createChestSprite();
        this.container.addChild(sprite);
        this.chestSprites.set(chest.id, sprite);
      }

      // Push position snapshot for interpolation
      let snapshots = this.chestSnapshots.get(chest.id);
      if (!snapshots) {
        snapshots = [];
        this.chestSnapshots.set(chest.id, snapshots);
      }

      // Only push if position changed or first snapshot
      const lastSnapshot = snapshots[snapshots.length - 1];
      if (!lastSnapshot || lastSnapshot.x !== chest.x || lastSnapshot.y !== chest.y) {
        snapshots.push({ x: chest.x, y: chest.y, timestamp: now });
        while (snapshots.length > this.maxSnapshots) {
          snapshots.shift();
        }
      }

      // Track pushed state for visual feedback
      this.chestPushedBy.set(chest.id, chest.pushedBy);
    }

    // Remove sprites for chests no longer present
    this.chestSprites.forEach((sprite, id) => {
      if (!currentIds.has(id)) {
        sprite.destroy();
        this.chestSprites.delete(id);
        this.chestSnapshots.delete(id);
        this.chestPushedBy.delete(id);
      }
    });
  }

  /**
   * Updates chest rendering with interpolation (call every frame)
   */
  update(_dt: number): void {
    const renderTime = Date.now() - INTERP_DELAY_MS;

    this.chestSprites.forEach((sprite, id) => {
      const snapshots = this.chestSnapshots.get(id);
      if (!snapshots || snapshots.length === 0) return;

      // Get interpolated position
      const pos = this.getInterpolatedPosition(snapshots, renderTime);
      if (pos) {
        sprite.x = pos.x;
        sprite.y = pos.y;
      }

      // Visual feedback for being pushed
      const pushedBy = this.chestPushedBy.get(id);
      if (pushedBy) {
        sprite.alpha = 0.9;
        sprite.scale.set(1.05);
      } else {
        sprite.alpha = 1.0;
        sprite.scale.set(1.0);
      }
    });
  }

  /**
   * Gets interpolated position from snapshots
   */
  private getInterpolatedPosition(snapshots: ChestSnapshot[], renderTime: number): { x: number; y: number } | null {
    if (snapshots.length === 0) return null;

    if (snapshots.length === 1) {
      return { x: snapshots[0].x, y: snapshots[0].y };
    }

    // Find bracketing snapshots
    let older: ChestSnapshot | null = null;
    let newer: ChestSnapshot | null = null;

    for (let i = 0; i < snapshots.length - 1; i++) {
      if (snapshots[i].timestamp <= renderTime && snapshots[i + 1].timestamp >= renderTime) {
        older = snapshots[i];
        newer = snapshots[i + 1];
        break;
      }
    }

    // Before all snapshots - use oldest
    if (!older && !newer && renderTime < snapshots[0].timestamp) {
      return { x: snapshots[0].x, y: snapshots[0].y };
    }

    // After all snapshots - use newest
    if (!older && !newer) {
      const latest = snapshots[snapshots.length - 1];
      return { x: latest.x, y: latest.y };
    }

    // Interpolate
    if (older && newer) {
      const timeDiff = newer.timestamp - older.timestamp;
      if (timeDiff <= 0) {
        return { x: newer.x, y: newer.y };
      }

      const t = Math.max(0, Math.min(1, (renderTime - older.timestamp) / timeDiff));
      return {
        x: older.x + (newer.x - older.x) * t,
        y: older.y + (newer.y - older.y) * t,
      };
    }

    return null;
  }

  /**
   * Creates a chest sprite (simple box representation)
   */
  private createChestSprite(): Graphics {
    const g = new Graphics();
    const size = CHEST_RADIUS_PX * 2;
    const halfSize = size / 2;

    // Draw chest body (brown box)
    g.roundRect(-halfSize, -halfSize, size, size, 4);
    g.fill({ color: 0x8B4513 }); // Saddle brown
    g.stroke({ color: 0x5D3A1A, width: 2 });

    // Draw chest lid highlight
    g.roundRect(-halfSize + 2, -halfSize + 2, size - 4, size * 0.4, 2);
    g.fill({ color: 0xA0522D }); // Sienna

    // Draw metal bands
    g.rect(-halfSize, -2, size, 4);
    g.fill({ color: 0xFFD700 }); // Gold
    g.stroke({ color: 0xB8860B, width: 1 });

    // Draw lock/clasp
    g.circle(0, 4, 4);
    g.fill({ color: 0xFFD700 });
    g.stroke({ color: 0xB8860B, width: 1 });

    return g;
  }

  /**
   * Clears all chest sprites
   */
  clear(): void {
    this.chestSprites.forEach(sprite => sprite.destroy());
    this.chestSprites.clear();
    this.chestSnapshots.clear();
    this.chestPushedBy.clear();
  }

  /**
   * Destroys the renderer
   */
  destroy(): void {
    this.clear();
    this.container.destroy();
  }
}
