import { Application } from 'pixi.js';
import { SceneManager } from './SceneManager';
import { GameContext, createEmptyGameContext } from './GameContext';
import { DeckScene } from '../scenes/DeckScene';
import { HelmScene } from '../scenes/HelmScene';

/**
 * Creates and initializes the Pixi Application and game systems.
 * @param container - The HTML element to attach the canvas to
 * @returns The initialized GameContext
 */
export async function createGame(container: HTMLElement): Promise<GameContext> {
  // Create Pixi Application with mobile-friendly settings
  const app = new Application();
  
  await app.init({
    background: '#1a1a2e',
    resizeTo: container,
    antialias: true,
    resolution: window.devicePixelRatio || 1,
    autoDensity: true,
  });

  // Append canvas to container
  container.appendChild(app.canvas);

  // Create scene manager with the app's stage as root
  const sceneManager = new SceneManager(app.stage);

  // Create game context
  const ctx = createEmptyGameContext(app, sceneManager);
  
  // Set context reference in scene manager
  sceneManager.setGameContext(ctx);

  // Register scenes
  const deckScene = new DeckScene();
  const helmScene = new HelmScene();
  
  sceneManager.register(deckScene);
  sceneManager.register(helmScene);

  // Start with deck scene
  sceneManager.setScene('deck');

  // Set up game loop - Pixi ticker provides delta in frames, convert to seconds
  app.ticker.add((ticker) => {
    const dt = ticker.deltaTime / 60; // Convert to seconds (60fps)
    sceneManager.update(dt);
  });

  return ctx;
}

/**
 * Cleans up and destroys the game instance.
 * @param ctx - The GameContext to destroy
 */
export function destroyGame(ctx: GameContext): void {
  // Stop the ticker
  ctx.app.ticker.stop();
  
  // Destroy the Pixi application
  ctx.app.destroy(true, { children: true, texture: true });
}
