import { Container, Graphics, Text } from 'pixi.js';
import type { IScene } from '../game/SceneManager';
import type { GameContext } from '../game/GameContext';
import { RowingGesture } from '../input/RowingGesture';
import { INTERP_DELAY_MS } from '@plunder-pals/shared';

/**
 * Ship state snapshot for interpolation
 */
interface ShipSnapshot {
  x: number;
  y: number;
  heading: number;
  timestamp: number;
}

/**
 * HelmScene - The scene where players pilot the ship using rowing gestures.
 * Shows a zoomed-out view of the ship on the ocean.
 */
export class HelmScene implements IScene {
  readonly name = 'helm';
  readonly container = new Container();

  // Rendering
  private oceanBackground: Graphics | null = null;
  private shipSprite: Graphics | null = null;
  private label: Text | null = null;
  private coordsLabel: Text | null = null;
  private rowingLabel: Text | null = null;
  private worldContainer: Container | null = null;

  // Input
  private rowingGesture: RowingGesture | null = null;

  // Ship interpolation
  private shipSnapshots: ShipSnapshot[] = [];
  private readonly maxSnapshots = 3;

  // Interpolated ship state for rendering
  private renderedShip = { x: 0, y: 0, heading: 0 };

  enter(ctx: GameContext, _params?: unknown): void {
    // Create world container for camera transformations
    this.worldContainer = new Container();
    this.container.addChild(this.worldContainer);

    // Create ocean background with grid
    this.createOceanWithGrid();

    // Create ship sprite (added to worldContainer)
    this.createShipSprite();

    // Add UI elements (added to main container, not affected by camera)
    this.label = new Text({
      text: 'HELM SCENE',
      style: {
        fontFamily: 'Arial',
        fontSize: 24,
        fill: 0xFFFFFF,
        fontWeight: 'bold',
        dropShadow: { color: 0x000000, blur: 2, distance: 1 },
      },
    });
    this.label.x = 8;
    this.label.y = 8;
    this.container.addChild(this.label);

    // Add coordinates display
    this.coordsLabel = new Text({
      text: 'Ship: (0, 0) H: 0°',
      style: {
        fontFamily: 'Arial',
        fontSize: 18,
        fill: 0xFFFFFF,
        dropShadow: { color: 0x000000, blur: 2, distance: 1 },
      },
    });
    this.coordsLabel.x = 8;
    this.coordsLabel.y = 40;
    this.container.addChild(this.coordsLabel);

    // Add rowing debug display
    this.rowingLabel = new Text({
      text: 'Rowing: L=0.00 R=0.00 | Vel: (0, 0)',
      style: {
        fontFamily: 'Arial',
        fontSize: 18,
        fill: 0xFFFF00,
        dropShadow: { color: 0x000000, blur: 2, distance: 1 },
      },
    });
    this.rowingLabel.x = 8;
    this.rowingLabel.y = 65;
    this.container.addChild(this.rowingLabel);

    // Create rowing gesture input
    this.rowingGesture = new RowingGesture(
      ctx.app.canvas as HTMLCanvasElement,
      100,
      800
    );
    console.log('HelmScene: Created RowingGesture, stored reference:', this.rowingGesture);

    // Set up network state listeners
    this.setupNetworkListeners(ctx);

    // Initial camera update
    this.updateCamera(ctx);
  }

  /**
   * Creates ocean background with a grid pattern for visual reference
   */
  private createOceanWithGrid(): void {
    if (!this.worldContainer) return;

    this.oceanBackground = new Graphics();
    
    // Draw ocean
    const oceanSize = 4000;
    const half = oceanSize / 2;
    this.oceanBackground.rect(-half, -half, oceanSize, oceanSize);
    this.oceanBackground.fill({ color: 0x1E90FF });

    // Draw grid lines for visual reference
    const gridSpacing = 200;
    for (let x = -half; x <= half; x += gridSpacing) {
      this.oceanBackground.moveTo(x, -half);
      this.oceanBackground.lineTo(x, half);
    }
    for (let y = -half; y <= half; y += gridSpacing) {
      this.oceanBackground.moveTo(-half, y);
      this.oceanBackground.lineTo(half, y);
    }
    this.oceanBackground.stroke({ color: 0x4169E1, width: 2, alpha: 0.5 });

    // Draw origin marker (big red X at 0,0)
    this.oceanBackground.moveTo(-50, -50);
    this.oceanBackground.lineTo(50, 50);
    this.oceanBackground.moveTo(50, -50);
    this.oceanBackground.lineTo(-50, 50);
    this.oceanBackground.stroke({ color: 0xFF0000, width: 4 });

    this.worldContainer.addChild(this.oceanBackground);
  }

  /**
   * Creates the ship sprite
   */
  private createShipSprite(): void {
    if (!this.worldContainer) return;

    this.shipSprite = new Graphics();
    
    // Draw hull - brown triangle pointing up
    this.shipSprite.poly([
      { x: 0, y: -60 },
      { x: 35, y: 50 },
      { x: -35, y: 50 },
    ]);
    this.shipSprite.fill({ color: 0x8B4513 });
    
    // Draw deck - tan rectangle
    this.shipSprite.rect(-15, -25, 30, 55);
    this.shipSprite.fill({ color: 0xDEB887 });
    
    // Draw mast - dark brown rectangle
    this.shipSprite.rect(-3, -45, 6, 75);
    this.shipSprite.fill({ color: 0x4A3520 });
    
    // Draw sail - white triangle
    this.shipSprite.poly([
      { x: 5, y: -40 },
      { x: 30, y: 0 },
      { x: 5, y: 20 },
    ]);
    this.shipSprite.fill({ color: 0xFFFFFF });

    this.worldContainer.addChild(this.shipSprite);
  }

  exit(_ctx: GameContext): void {
    if (this.rowingGesture) {
      this.rowingGesture.destroy();
      this.rowingGesture = null;
    }
    if (this.oceanBackground) {
      this.oceanBackground.destroy();
      this.oceanBackground = null;
    }
    if (this.shipSprite) {
      this.shipSprite.destroy();
      this.shipSprite = null;
    }
    if (this.worldContainer) {
      this.worldContainer.destroy();
      this.worldContainer = null;
    }
    this.container.removeChildren();
    this.label = null;
    this.coordsLabel = null;
    this.rowingLabel = null;
    this.shipSnapshots = [];
  }

  update(ctx: GameContext, dt: number): void {
    // Process rowing input and send to server
    this.processRowingInput(ctx);

    // Update ship interpolation from network
    this.updateShipInterpolation();

    // Update ship sprite position
    if (this.shipSprite) {
      this.shipSprite.x = this.renderedShip.x;
      this.shipSprite.y = this.renderedShip.y;
      this.shipSprite.rotation = this.renderedShip.heading;
    }

    // Update camera to follow ship
    this.updateCamera(ctx);

    // Update coordinates display
    if (this.coordsLabel) {
      const heading = Math.round(this.renderedShip.heading * 180 / Math.PI);
      this.coordsLabel.text = `Ship: (${Math.round(this.renderedShip.x)}, ${Math.round(this.renderedShip.y)}) H: ${heading}°`;
    }

    // Update network client
    if (ctx.netClient) {
      ctx.netClient.update(dt * 1000);
    }
  }

  /**
   * Updates camera to follow ship
   */
  private updateCamera(ctx: GameContext): void {
    if (!this.worldContainer) return;

    const screenCenterX = ctx.app.screen.width / 2;
    const screenCenterY = ctx.app.screen.height / 2;

    // Position world so ship appears at screen center
    this.worldContainer.x = screenCenterX - this.renderedShip.x;
    this.worldContainer.y = screenCenterY - this.renderedShip.y;
  }

  private setupNetworkListeners(ctx: GameContext): void {
    const room = ctx.netClient?.getRoom();
    console.log('HelmScene: Setting up network listeners, room:', room ? 'connected' : 'not connected');
    
    if (!room) {
      this.renderedShip = { x: 0, y: 0, heading: 0 };
      console.log('HelmScene: No room connection, using default position');
      return;
    }

    // Initialize with default position
    this.renderedShip = { x: 0, y: 0, heading: 0 };
    this.pushShipSnapshot(0, 0, 0);
    
    // Listen for ship state via custom message (workaround for nested schema sync issue)
    room.onMessage('ship/state', (data: { x: number; y: number; heading: number; vx: number; vy: number }) => {
      const { x, y, heading } = data;
      
      // Only push if values are valid and changed
      if (!isNaN(x) && !isNaN(y) && !isNaN(heading)) {
        const last = this.shipSnapshots[this.shipSnapshots.length - 1];
        if (!last || x !== last.x || y !== last.y || heading !== last.heading) {
          this.pushShipSnapshot(x, y, heading);
        }
      }
    });
    
    console.log('HelmScene: ship/state message listener attached');
  }

  private pushShipSnapshot(x: number, y: number, heading: number): void {
    this.shipSnapshots.push({ x, y, heading, timestamp: Date.now() });
    while (this.shipSnapshots.length > this.maxSnapshots) {
      this.shipSnapshots.shift();
    }
  }

  private updateShipInterpolation(): void {
    // If no snapshots, use default position
    if (this.shipSnapshots.length === 0) {
      this.renderedShip = { x: 0, y: 0, heading: 0 };
      return;
    }

    if (this.shipSnapshots.length < 2) {
      const s = this.shipSnapshots[0];
      this.renderedShip = { x: s.x, y: s.y, heading: s.heading };
      return;
    }

    const renderTime = Date.now() - INTERP_DELAY_MS;
    let older: ShipSnapshot | null = null;
    let newer: ShipSnapshot | null = null;

    for (let i = 0; i < this.shipSnapshots.length - 1; i++) {
      if (this.shipSnapshots[i].timestamp <= renderTime &&
          this.shipSnapshots[i + 1].timestamp >= renderTime) {
        older = this.shipSnapshots[i];
        newer = this.shipSnapshots[i + 1];
        break;
      }
    }

    if (older && newer) {
      const duration = newer.timestamp - older.timestamp;
      const elapsed = renderTime - older.timestamp;
      const t = duration > 0 ? Math.min(1, elapsed / duration) : 1;

      this.renderedShip.x = older.x + (newer.x - older.x) * t;
      this.renderedShip.y = older.y + (newer.y - older.y) * t;
      
      let headingDiff = newer.heading - older.heading;
      if (headingDiff > Math.PI) headingDiff -= Math.PI * 2;
      if (headingDiff < -Math.PI) headingDiff += Math.PI * 2;
      this.renderedShip.heading = older.heading + headingDiff * t;
    } else if (this.shipSnapshots.length > 0) {
      const latest = this.shipSnapshots[this.shipSnapshots.length - 1];
      this.renderedShip = { x: latest.x, y: latest.y, heading: latest.heading };
    }
  }

  private processRowingInput(ctx: GameContext): void {
    if (!this.rowingGesture) return;

    const state = this.rowingGesture.getState();
    
    // Debug: log every frame to see what values we're getting
    if (state.leftImpulse > 0 || state.rightImpulse > 0) {
      console.log(`HelmScene processRowingInput: L=${state.leftImpulse.toFixed(2)} R=${state.rightImpulse.toFixed(2)}`);
    }
    
    // Update debug display (show impulses before reset)
    if (this.rowingLabel) {
      this.rowingLabel.text = `Rowing: L=${state.leftImpulse.toFixed(2)} R=${state.rightImpulse.toFixed(2)} | Pos: (${this.renderedShip.x.toFixed(0)}, ${this.renderedShip.y.toFixed(0)})`;
    }
    
    // Only send to server if there's actual input
    if (ctx.netClient && (state.leftImpulse > 0 || state.rightImpulse > 0)) {
      console.log(`HelmScene: Sending rowing input L=${state.leftImpulse.toFixed(2)} R=${state.rightImpulse.toFixed(2)}`);
      ctx.netClient.sendRow(state.leftImpulse, state.rightImpulse);
      // Reset after sending so next stroke can accumulate
      this.rowingGesture.reset();
    }
  }

  getRowingGesture(): RowingGesture | null {
    return this.rowingGesture;
  }
}
