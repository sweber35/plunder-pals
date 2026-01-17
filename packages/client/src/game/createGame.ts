import { Application } from 'pixi.js';
import { SceneManager } from './SceneManager';
import { GameContext, createEmptyGameContext } from './GameContext';
import { DeckScene } from '../scenes/DeckScene';
import { HelmScene } from '../scenes/HelmScene';
import { LandScene } from '../scenes/LandScene';
import { NetworkClient } from '../net/NetworkClient';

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
  const landScene = new LandScene();
  
  sceneManager.register(deckScene);
  sceneManager.register(helmScene);
  sceneManager.register(landScene);

  // Initialize network connection
  await initializeNetwork(ctx);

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
 * Initializes the network connection and joins the game room.
 * The connection is stored in GameContext and preserved across scene switches.
 */
async function initializeNetwork(ctx: GameContext): Promise<void> {
  try {
    const netClient = new NetworkClient();
    await netClient.connect();
    
    await netClient.joinRoom('ship');
    
    // Store network client in context
    ctx.netClient = netClient;
    
    // Wait for welcome message to get local player ID
    // The NetworkClient handles this internally
    // Poll for the local player ID (set by welcome message handler)
    let attempts = 0;
    while (!netClient.getLocalPlayerId() && attempts < 50) {
      await new Promise(resolve => setTimeout(resolve, 100));
      attempts++;
    }
    
    ctx.localPlayerId = netClient.getLocalPlayerId();
    
    console.log(`🎮 Connected to game server, player ID: ${ctx.localPlayerId}`);
  } catch (error) {
    console.error('Failed to connect to game server:', error);
    // Game can still run in offline mode
  }
}

/**
 * Cleans up and destroys the game instance.
 * @param ctx - The GameContext to destroy
 */
export async function destroyGame(ctx: GameContext): Promise<void> {
  // Disconnect from network
  if (ctx.netClient) {
    await ctx.netClient.disconnect();
    ctx.netClient = null;
  }
  
  // Stop the ticker
  ctx.app.ticker.stop();
  
  // Destroy the Pixi application
  ctx.app.destroy(true, { children: true, texture: true });
}
