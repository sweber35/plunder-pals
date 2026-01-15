import { Container, Graphics, Text } from 'pixi.js';
import type { IScene } from '../game/SceneManager';
import type { GameContext } from '../game/GameContext';

/**
 * HelmScene - The scene where players pilot the ship using rowing gestures.
 * This is a placeholder implementation with a colored rectangle representing the ocean.
 */
export class HelmScene implements IScene {
  readonly name = 'helm';
  readonly container = new Container();

  private background: Graphics | null = null;
  private label: Text | null = null;
  private shipPlaceholder: Graphics | null = null;

  enter(ctx: GameContext, _params?: unknown): void {
    // Create an ocean blue background
    this.background = new Graphics();
    this.background.rect(0, 0, ctx.app.screen.width, ctx.app.screen.height);
    this.background.fill({ color: 0x1E90FF }); // Dodger blue - ocean color
    this.container.addChild(this.background);

    // Add wave pattern
    this.drawWaves(ctx);

    // Add a placeholder ship in the center
    this.shipPlaceholder = new Graphics();
    this.shipPlaceholder.poly([
      { x: 0, y: -40 },   // Bow (front)
      { x: 25, y: 30 },   // Starboard stern
      { x: -25, y: 30 },  // Port stern
    ]);
    this.shipPlaceholder.fill({ color: 0x8B4513 });
    this.shipPlaceholder.stroke({ color: 0x654321, width: 3 });
    this.shipPlaceholder.x = ctx.app.screen.width / 2;
    this.shipPlaceholder.y = ctx.app.screen.height / 2;
    this.container.addChild(this.shipPlaceholder);

    // Add a label to identify the scene
    this.label = new Text({
      text: 'HELM SCENE',
      style: {
        fontFamily: 'Arial',
        fontSize: 32,
        fill: 0xFFFFFF,
        fontWeight: 'bold',
      },
    });
    this.label.anchor.set(0.5);
    this.label.x = ctx.app.screen.width / 2;
    this.label.y = 60;
    this.container.addChild(this.label);
  }

  exit(_ctx: GameContext): void {
    // Clean up all children
    this.container.removeChildren();
    this.background = null;
    this.label = null;
    this.shipPlaceholder = null;
  }

  update(ctx: GameContext, _dt: number): void {
    // Update background size if window resized
    if (this.background) {
      this.background.clear();
      this.background.rect(0, 0, ctx.app.screen.width, ctx.app.screen.height);
      this.background.fill({ color: 0x1E90FF });
      this.drawWaves(ctx);
    }

    // Keep ship centered
    if (this.shipPlaceholder) {
      this.shipPlaceholder.x = ctx.app.screen.width / 2;
      this.shipPlaceholder.y = ctx.app.screen.height / 2;
    }

    // Keep label at top center
    if (this.label) {
      this.label.x = ctx.app.screen.width / 2;
    }
  }

  private drawWaves(ctx: GameContext): void {
    if (!this.background) return;

    // Draw subtle wave lines
    this.background.stroke({ color: 0x4169E1, width: 2, alpha: 0.3 });
    const waveSpacing = 60;
    for (let y = waveSpacing; y < ctx.app.screen.height; y += waveSpacing) {
      this.background.moveTo(0, y);
      // Draw wavy line
      for (let x = 0; x < ctx.app.screen.width; x += 20) {
        const waveY = y + Math.sin(x * 0.05) * 5;
        this.background.lineTo(x, waveY);
      }
    }
    this.background.stroke();
  }
}
