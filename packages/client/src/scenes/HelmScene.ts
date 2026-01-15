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
  private worldContainer: Container | null = null;

  // Input
  private rowingGesture: RowingGesture | null = null;

  // Camera
  private camera = { x: 0, y: 0, zoom: 0.5 };

  // Ship interpolation
  private shipSnapshots: ShipSnapshot[] = [];
  private readonly maxSnapshots = 3;

  // Interpolated ship state for rendering
  private renderedShip = { x: 0, y: 0, heading: 0 };

  enter(ctx: GameContext, _params?: unknown): void {
    // Create world container for camera transformations
    this.worldContainer = new Container();
    this.container.addChild(this.worldContainer);

    // Create ocean background
    this.createOceanBackground(ctx);

    // Create ship sprite
    this.createShipSprite();

    // Add a label to identify the scene
    this.label = new Text({
      text: 'HELM SCENE',
      style: {
        fontFamily: 'Arial',
        fontSize: 24,
        fill: 0xFFFFFF,
        fontWeight: 'bold',
        dropShadow: {
          color: 0x000000,
          blur: 2,
          distance: 1,
        },
      },
    });
    this.label.x = 8;
    this.label.y = 8;
    this.container.addChild(this.label);

    // Create rowing gesture input
    this.rowingGesture = new RowingGesture(
      ctx.app.canvas as HTMLCanvasElement,
      100,  // velocityThreshold
      800   // maxVelocity
    );

    // Set up network state listeners
    this.setupNetworkListeners(ctx);

    // Initialize camera position
    this.updateCamera(ctx);
  }

  exit(_ctx: GameContext): void {
    // Clean up rowing gesture
    if (this.rowingGesture) {
      this.rowingGesture.destroy();
      this.rowingGesture = null;
    }

    // Clean up graphics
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

    // Clean up all children
    this.container.removeChildren();
    this.label = null;

    // Clear snapshots and context
    this.shipSnapshots = [];
    this.gameContext = null;
  }

  update(ctx: GameContext, dt: number): void {
    // Process rowing input and send to server
    this.processRowingInput(ctx);

    // Update ship interpolation
    this.updateShipInterpolation();

    // Update ship sprite rendering
    this.updateShipRender();

    // Update camera to follow ship
    this.updateCamera(ctx);

    // Update ocean background position
    this.updateOceanBackground(ctx);

    // Update network client (for rate-limited sending)
    if (ctx.netClient) {
      ctx.netClient.update(dt * 1000);
    }
  }

  /**
   * Creates the ocean background with wave pattern
   */
  private createOceanBackground(_ctx: GameContext): void {
    if (!this.worldContainer) return;

    this.oceanBackground = new Graphics();
    
    // Draw a large ocean area
    const oceanSize = 4000;
    this.oceanBackground.rect(-oceanSize / 2, -oceanSize / 2, oceanSize, oceanSize);
    this.oceanBackground.fill({ color: 0x1E90FF }); // Dodger blue

    // Draw wave pattern
    this.drawWavePattern(oceanSize);

    this.worldContainer.addChild(this.oceanBackground);
  }

  /**
   * Draws wave pattern on the ocean
   */
  private drawWavePattern(oceanSize: number): void {
    if (!this.oceanBackground) return;

    const waveSpacing = 80;
    const halfSize = oceanSize / 2;

    this.oceanBackground.stroke({ color: 0x4169E1, width: 2, alpha: 0.3 });

    for (let y = -halfSize; y < halfSize; y += waveSpacing) {
      this.oceanBackground.moveTo(-halfSize, y);
      for (let x = -halfSize; x < halfSize; x += 30) {
        const waveY = y + Math.sin(x * 0.03) * 8;
        this.oceanBackground.lineTo(x, waveY);
      }
    }
    this.oceanBackground.stroke();
  }

  /**
   * Creates the ship sprite
   */
  private createShipSprite(): void {
    if (!this.worldContainer) return;

    this.shipSprite = new Graphics();
    
    // Draw ship hull (boat shape pointing up)
    this.shipSprite.poly([
      { x: 0, y: -60 },    // Bow (front)
      { x: 30, y: 40 },    // Starboard stern
      { x: 20, y: 50 },    // Starboard back
      { x: -20, y: 50 },   // Port back
      { x: -30, y: 40 },   // Port stern
    ]);
    this.shipSprite.fill({ color: 0x8B4513 }); // Saddle brown
    this.shipSprite.stroke({ color: 0x654321, width: 3 });

    // Draw deck
    this.shipSprite.rect(-15, -30, 30, 60);
    this.shipSprite.fill({ color: 0xDEB887 }); // Burlywood

    // Draw mast
    this.shipSprite.rect(-3, -40, 6, 70);
    this.shipSprite.fill({ color: 0x8B4513 });

    // Draw sail
    this.shipSprite.poly([
      { x: 0, y: -35 },
      { x: 25, y: 0 },
      { x: 0, y: 20 },
    ]);
    this.shipSprite.fill({ color: 0xFFFAF0 }); // Floral white
    this.shipSprite.stroke({ color: 0xD3D3D3, width: 1 });

    this.worldContainer.addChild(this.shipSprite);
  }

  /**
   * Sets up listeners for ship state changes
   */
  private setupNetworkListeners(ctx: GameContext): void {
    const room = ctx.netClient?.getRoom();
    if (!room) return;

    // Store context reference for interpolation updates
    this.gameContext = ctx;

    // Initialize with current ship state
    const ship = room.state.ship;
    if (ship) {
      this.pushShipSnapshot(ship.x, ship.y, ship.heading);
      this.renderedShip = { x: ship.x, y: ship.y, heading: ship.heading };
    }
  }

  // Store game context for accessing ship state
  private gameContext: GameContext | null = null;

  /**
   * Pushes a new ship snapshot for interpolation
   */
  private pushShipSnapshot(x: number, y: number, heading: number): void {
    const snapshot: ShipSnapshot = {
      x,
      y,
      heading,
      timestamp: Date.now(),
    };

    this.shipSnapshots.push(snapshot);

    // Keep only the most recent snapshots
    while (this.shipSnapshots.length > this.maxSnapshots) {
      this.shipSnapshots.shift();
    }
  }

  /**
   * Updates ship interpolation from snapshots
   */
  private updateShipInterpolation(): void {
    // Get current ship state from room and push snapshot
    const room = this.gameContext?.netClient?.getRoom();
    if (room?.state?.ship) {
      const ship = room.state.ship;
      
      // Only push if position changed
      const lastSnapshot = this.shipSnapshots[this.shipSnapshots.length - 1];
      if (!lastSnapshot || 
          ship.x !== lastSnapshot.x || 
          ship.y !== lastSnapshot.y || 
          ship.heading !== lastSnapshot.heading) {
        this.pushShipSnapshot(ship.x, ship.y, ship.heading);
      }
    }

    if (this.shipSnapshots.length < 2) {
      // Not enough snapshots, use latest
      if (this.shipSnapshots.length === 1) {
        const s = this.shipSnapshots[0];
        this.renderedShip = { x: s.x, y: s.y, heading: s.heading };
      }
      return;
    }

    // Calculate render time (delayed for interpolation)
    const renderTime = Date.now() - INTERP_DELAY_MS;

    // Find the two snapshots to interpolate between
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
      // Interpolate between snapshots
      const duration = newer.timestamp - older.timestamp;
      const elapsed = renderTime - older.timestamp;
      const t = duration > 0 ? Math.min(1, elapsed / duration) : 1;

      this.renderedShip.x = older.x + (newer.x - older.x) * t;
      this.renderedShip.y = older.y + (newer.y - older.y) * t;
      
      // Interpolate heading (handle wraparound)
      let headingDiff = newer.heading - older.heading;
      if (headingDiff > Math.PI) headingDiff -= Math.PI * 2;
      if (headingDiff < -Math.PI) headingDiff += Math.PI * 2;
      this.renderedShip.heading = older.heading + headingDiff * t;
    } else if (this.shipSnapshots.length > 0) {
      // Use most recent snapshot
      const latest = this.shipSnapshots[this.shipSnapshots.length - 1];
      this.renderedShip = { x: latest.x, y: latest.y, heading: latest.heading };
    }
  }

  /**
   * Updates ship sprite position and rotation
   */
  private updateShipRender(): void {
    if (!this.shipSprite) return;

    this.shipSprite.x = this.renderedShip.x;
    this.shipSprite.y = this.renderedShip.y;
    // Pixi rotation: 0 = right, but our ship points up at 0 heading
    // Ship heading: 0 = right (east), so we need to add PI/2 to make it point up
    this.shipSprite.rotation = this.renderedShip.heading + Math.PI / 2;
  }

  /**
   * Updates camera to follow ship with zoom
   */
  private updateCamera(ctx: GameContext): void {
    if (!this.worldContainer) return;

    // Update camera position to follow ship
    this.camera.x = this.renderedShip.x;
    this.camera.y = this.renderedShip.y;

    // Apply camera transform
    const screenCenterX = ctx.app.screen.width / 2;
    const screenCenterY = ctx.app.screen.height / 2;

    this.worldContainer.scale.set(this.camera.zoom);
    this.worldContainer.x = screenCenterX - this.camera.x * this.camera.zoom;
    this.worldContainer.y = screenCenterY - this.camera.y * this.camera.zoom;
  }

  /**
   * Updates ocean background to tile properly
   */
  private updateOceanBackground(_ctx: GameContext): void {
    // Ocean is large enough that we don't need to tile it dynamically
    // The wave pattern is static
  }

  /**
   * Processes rowing input and sends to server
   */
  private processRowingInput(ctx: GameContext): void {
    if (!this.rowingGesture || !ctx.netClient) return;

    const state = this.rowingGesture.getState();

    // Send rowing input if there's any impulse
    if (state.leftImpulse > 0 || state.rightImpulse > 0) {
      ctx.netClient.sendRow(state.leftImpulse, state.rightImpulse);
      
      // Reset impulses after sending
      this.rowingGesture.reset();
    }
  }

  /**
   * Gets the rowing gesture input system
   */
  getRowingGesture(): RowingGesture | null {
    return this.rowingGesture;
  }

  /**
   * Gets the current camera state
   */
  getCamera(): { x: number; y: number; zoom: number } {
    return { ...this.camera };
  }

  /**
   * Sets the camera zoom level
   */
  setZoom(zoom: number): void {
    this.camera.zoom = Math.max(0.1, Math.min(2, zoom));
  }
}
