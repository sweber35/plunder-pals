import { Container, Graphics, Text } from 'pixi.js';
import type { IScene } from '../game/SceneManager';
import type { GameContext } from '../game/GameContext';

/**
 * DeckScene - The scene where players walk around the ship deck.
 * This is a placeholder implementation with a colored rectangle.
 */
export class DeckScene implements IScene {
  readonly name = 'deck';
  readonly container = new Container();

  private background: Graphics | null = null;
  private label: Text | null = null;

  enter(ctx: GameContext, _params?: unknown): void {
    // Create a wooden deck colored background
    this.background = new Graphics();
    this.background.rect(0, 0, ctx.app.screen.width, ctx.app.screen.height);
    this.background.fill({ color: 0x8B4513 }); // Saddle brown - wood color
    this.container.addChild(this.background);

    // Add a label to identify the scene
    this.label = new Text({
      text: 'DECK SCENE',
      style: {
        fontFamily: 'Arial',
        fontSize: 32,
        fill: 0xFFFFFF,
        fontWeight: 'bold',
      },
    });
    this.label.anchor.set(0.5);
    this.label.x = ctx.app.screen.width / 2;
    this.label.y = ctx.app.screen.height / 2;
    this.container.addChild(this.label);

    // Add some visual elements to make it look like a deck
    this.drawDeckPlanks(ctx);
  }

  exit(_ctx: GameContext): void {
    // Clean up all children
    this.container.removeChildren();
    this.background = null;
    this.label = null;
  }

  update(ctx: GameContext, _dt: number): void {
    // Update background size if window resized
    if (this.background) {
      this.background.clear();
      this.background.rect(0, 0, ctx.app.screen.width, ctx.app.screen.height);
      this.background.fill({ color: 0x8B4513 });
      this.drawDeckPlanks(ctx);
    }

    // Keep label centered
    if (this.label) {
      this.label.x = ctx.app.screen.width / 2;
      this.label.y = ctx.app.screen.height / 2;
    }
  }

  private drawDeckPlanks(ctx: GameContext): void {
    if (!this.background) return;

    // Draw horizontal plank lines
    this.background.stroke({ color: 0x654321, width: 2 });
    const plankHeight = 40;
    for (let y = plankHeight; y < ctx.app.screen.height; y += plankHeight) {
      this.background.moveTo(0, y);
      this.background.lineTo(ctx.app.screen.width, y);
    }
    this.background.stroke();
  }
}
