import type { POI, Vec2 } from '@plunder-pals/shared';

const DEFAULT_INTERACTION_RANGE_OFFSET = 32;

export interface POIProximityState {
  nearestPOI: POI | null;
  distance: number;
  inRange: boolean;
}

/**
 * POIProximityDetector detects when a player is within interaction range of POIs.
 * Returns the nearest interactable POI and tracks occupied states.
 */
export class POIProximityDetector {
  private pois: POI[];
  private occupiedPOIs: Set<string> = new Set();

  constructor(pois: POI[]) {
    this.pois = pois;
  }

  /**
   * Updates which POIs are currently occupied
   */
  setOccupiedPOIs(occupiedIds: Set<string>): void {
    this.occupiedPOIs = occupiedIds;
  }

  /**
   * Gets the interaction range for a POI
   */
  getInteractionRange(poi: POI): number {
    return poi.interactionRange ?? (poi.radius + DEFAULT_INTERACTION_RANGE_OFFSET);
  }

  /**
   * Detects the nearest interactable POI to the player
   */
  detect(playerPos: Vec2): POIProximityState {
    let nearestPOI: POI | null = null;
    let nearestDistance = Infinity;

    for (const poi of this.pois) {
      const dx = playerPos.x - poi.x;
      const dy = playerPos.y - poi.y;
      const distance = Math.sqrt(dx * dx + dy * dy);
      const range = this.getInteractionRange(poi);

      if (distance <= range && distance < nearestDistance) {
        nearestPOI = poi;
        nearestDistance = distance;
      }
    }

    return {
      nearestPOI,
      distance: nearestDistance,
      inRange: nearestPOI !== null,
    };
  }

  /**
   * Checks if a POI is currently occupied
   */
  isOccupied(poiId: string): boolean {
    return this.occupiedPOIs.has(poiId);
  }
}
