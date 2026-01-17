import { Container } from 'pixi.js';
import type { GameContext } from './GameContext';

/**
 * Interface for game scenes.
 * Each scene has its own container and lifecycle methods.
 */
export interface IScene {
  /** Unique name identifier for the scene */
  readonly name: string;
  
  /** Root Pixi container for this scene's display objects */
  readonly container: Container;
  
  /**
   * Called when the scene becomes active.
   * Initialize display objects and start any scene-specific logic.
   */
  enter(ctx: GameContext, params?: unknown): void;
  
  /**
   * Called when the scene is being deactivated.
   * Clean up resources and stop any scene-specific logic.
   */
  exit(ctx: GameContext): void;
  
  /**
   * Called every frame while the scene is active.
   * @param ctx - The game context
   * @param dt - Delta time in seconds since last frame
   */
  update(ctx: GameContext, dt: number): void;
}

/**
 * SceneManager handles registration and switching between game scenes.
 * It ensures proper lifecycle management (exit/enter) and update delegation.
 */
export class SceneManager {
  private scenes: Map<string, IScene> = new Map();
  private currentScene: IScene | null = null;
  private gameContext: GameContext | null = null;
  private rootContainer: Container;
  private sceneChangeListeners: Array<(sceneName: string) => void> = [];

  constructor(rootContainer: Container) {
    this.rootContainer = rootContainer;
  }

  /**
   * Set the game context reference.
   * Must be called before any scene operations.
   */
  setGameContext(ctx: GameContext): void {
    this.gameContext = ctx;
  }

  /**
   * Register a scene with the manager.
   * The scene's container is NOT added to stage until the scene is active.
   */
  register(scene: IScene): void {
    if (this.scenes.has(scene.name)) {
      console.warn(`Scene "${scene.name}" is already registered. Overwriting.`);
    }
    this.scenes.set(scene.name, scene);
  }

  /**
   * Switch to a different scene.
   * Calls exit() on current scene, then enter() on new scene.
   * @param name - The name of the scene to switch to
   * @param params - Optional parameters to pass to the scene's enter method
   */
  setScene(name: string, params?: unknown): void {
    const newScene = this.scenes.get(name);
    if (!newScene) {
      console.error(`Scene "${name}" not found. Available scenes: ${Array.from(this.scenes.keys()).join(', ')}`);
      return;
    }

    if (!this.gameContext) {
      console.error('GameContext not set. Call setGameContext() before switching scenes.');
      return;
    }

    // Exit current scene
    if (this.currentScene) {
      this.currentScene.exit(this.gameContext);
      this.rootContainer.removeChild(this.currentScene.container);
    }

    // Enter new scene
    this.currentScene = newScene;
    this.rootContainer.addChild(newScene.container);
    newScene.enter(this.gameContext, params);

    // Notify listeners
    for (const listener of this.sceneChangeListeners) {
      listener(name);
    }
  }

  /**
   * Update the current active scene.
   * Called every frame from the Pixi ticker.
   * @param dt - Delta time in seconds
   */
  update(dt: number): void {
    if (this.currentScene && this.gameContext) {
      this.currentScene.update(this.gameContext, dt);
    }
  }

  /**
   * Get the currently active scene.
   */
  getCurrentScene(): IScene | null {
    return this.currentScene;
  }

  /**
   * Get a registered scene by name.
   */
  getScene(name: string): IScene | undefined {
    return this.scenes.get(name);
  }

  /**
   * Check if a scene is registered.
   */
  hasScene(name: string): boolean {
    return this.scenes.has(name);
  }

  /**
   * Get all registered scene names.
   */
  getSceneNames(): string[] {
    return Array.from(this.scenes.keys());
  }

  /**
   * Subscribe to scene change events.
   * @param listener - Callback called when scene changes
   * @returns Unsubscribe function
   */
  onSceneChange(listener: (sceneName: string) => void): () => void {
    this.sceneChangeListeners.push(listener);
    return () => {
      const index = this.sceneChangeListeners.indexOf(listener);
      if (index !== -1) {
        this.sceneChangeListeners.splice(index, 1);
      }
    };
  }
}
