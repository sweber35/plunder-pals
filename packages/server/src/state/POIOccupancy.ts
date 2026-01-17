import { Schema, type } from '@colyseus/schema';

/**
 * POIOccupancy tracks the occupancy state of a Point of Interest.
 * Used to enforce single-player access to POIs like the ship's wheel.
 */
export class POIOccupancy extends Schema {
  /** The POI identifier */
  @type('string') poiId: string = '';

  /** Whether the POI is currently occupied */
  @type('boolean') occupied: boolean = false;

  /** Session ID of the player occupying this POI (empty if unoccupied) */
  @type('string') occupiedBy: string = '';
}
