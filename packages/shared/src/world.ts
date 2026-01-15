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
};

// Complete world data
export type WorldData = {
  tilemap: TilemapData;
  pois: POI[];
};
