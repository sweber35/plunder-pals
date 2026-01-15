import type { Application } from 'pixi.js';
import type { SceneManager } from './SceneManager';
import type { WorldData } from '@plunder-pals/shared';
import type { NetworkClient } from '../net/NetworkClient';
import type { InterpolationBuffer } from '../net/InterpolationBuffer';

/**
 * GameContext holds all shared game state and systems.
 * This is passed to scenes and other game components.
 */
export interface GameContext {
  /** The Pixi Application instance */
  app: Application;
  
  /** Scene manager for switching between DeckScene and HelmScene */
  sceneManager: SceneManager;
  
  /** Network client for Colyseus communication (null until connected) */
  netClient: NetworkClient | null;
  
  /** Local player's session ID (null until joined room) */
  localPlayerId: string | null;
  
  /** World data containing tilemap and POIs */
  worldData: WorldData | null;
  
  /** Interpolation buffers for remote players, keyed by player ID */
  interpolationBuffers: Map<string, InterpolationBuffer>;
}

/**
 * Creates a default/empty GameContext structure.
 * Used during initialization before all systems are ready.
 */
export function createEmptyGameContext(app: Application, sceneManager: SceneManager): GameContext {
  return {
    app,
    sceneManager,
    netClient: null,
    localPlayerId: null,
    worldData: null,
    interpolationBuffers: new Map(),
  };
}
