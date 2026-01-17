import type { WorldTerrainData } from './world.js';
import terrainData from './data/worldTerrain.json' with { type: 'json' };

/**
 * World terrain data - shared between client and server.
 * Contains a 50×50 tile grid with islands near the origin.
 */
export const worldTerrain: WorldTerrainData = terrainData as WorldTerrainData;
