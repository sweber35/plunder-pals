import type { POI, Vec2 } from '@plunder-pals/shared';

const DEFAULT_INTERACTION_RANGE_OFFSET = 32;

/**
 * RuntimePOI extends POI with dynamic properties for runtime-generated POIs.
 */
export interface RuntimePOI extends POI {
  /** Marks this as a dynamic/runtime POI */
  dynamic: true;
  /** Custom action text for this POI */
  actionText: string;
}

export interface POIProximityState {
  nearestPOI: POI | RuntimePOI | null;
  distance: number;
  inRange: boolean;
}

/**
 * POIProximityDetector detects when a player is within interaction range of POIs.
 * Returns the nearest interactable POI and tracks occupied states.
 * Supports both static POIs and runtime/dynamic POIs.
 */
export class POIProximityDetector {
  private staticPOIs: POI[];
  private runtimePOIs: RuntimePOI[] = [];
  private occupiedPOIs: Set<string> = new Set();

  constructor(pois: POI[]) {
    this.staticPOIs = pois;
  }

  /**
   * Sets runtime/dynamic POIs (e.g., boarding POI)
   */
  setRuntimePOIs(pois: RuntimePOI[]): void {
    this.runtimePOIs = pois;
  }

  /**
   * Gets all POIs (static + runtime)
   */
  getAllPOIs(): (POI | RuntimePOI)[] {
    return [...this.staticPOIs, ...this.runtimePOIs];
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
  getInteractionRange(poi: POI | RuntimePOI): number {
    return poi.interactionRange ?? (poi.radius + DEFAULT_INTERACTION_RANGE_OFFSET);
  }

  /**
   * Detects the nearest interactable POI to the player
   */
  detect(playerPos: Vec2): POIProximityState {
    let nearestPOI: POI | RuntimePOI | null = null;
    let nearestDistance = Infinity;

    // Check static POIs
    for (const poi of this.staticPOIs) {
      const dx = playerPos.x - poi.x;
      const dy = playerPos.y - poi.y;
      const distance = Math.sqrt(dx * dx + dy * dy);
      const range = this.getInteractionRange(poi);

      if (distance <= range && distance < nearestDistance) {
        nearestPOI = poi;
        nearestDistance = distance;
      }
    }

    // Check runtime POIs
    for (const poi of this.runtimePOIs) {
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

  /**
   * Checks if a POI is a runtime/dynamic POI
   */
  isRuntimePOI(poi: POI | RuntimePOI): poi is RuntimePOI {
    return 'dynamic' in poi && poi.dynamic === true;
  }
}
