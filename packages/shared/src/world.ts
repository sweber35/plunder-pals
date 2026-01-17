// Tilemap data structure
export type TilemapData = {
  width: number;
  height: number;
  terrain: number[];
  collision: number[]; // 0 = empty, 1 = solid
};

// Point of Interest definition
export type POI = {
  id: string;
  kind: 'wheel' | 'cannon' | 'other';
  x: number;
  y: number;
  radius: number;
  interactionRange?: number; // Optional, defaults to radius + 32
};

// POI kind to action text mapping
export const POI_ACTION_TEXT: Record<POI['kind'], string> = {
  wheel: 'Steer Ship',
  cannon: 'Man Cannon',
  other: 'Interact',
};

// Complete world data
export type WorldData = {
  tilemap: TilemapData;
  pois: POI[];
};
