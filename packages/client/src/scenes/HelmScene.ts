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
  private debugZoneOverlay: Graphics | null = null;

  // Input
  private rowingGesture: RowingGesture | null = null;

  // Ship interpolation
  private shipSnapshots: ShipSnapshot[] = [];
  private readonly maxSnapshots = 10; // Need enough snapshots to cover INTERP_DELAY_MS window

  // Zoom level for helm view (< 1 = zoomed out)
  private readonly zoomScale = 0.5;

  // Interpolated ship state for rendering
  private renderedShip = { x: 0, y: 0, heading: 0 };

  // Cleanup function for ship state subscription
  private unsubscribeShipState: (() => void) | null = null;

  enter(ctx: GameContext, _params?: unknown): void {
    // Create world container for camera transformations
    // The world rotates around the ship, so we need a pivot point
    this.worldContainer = new Container();
    this.container.addChild(this.worldContainer);

    // Create ocean background with grid (added to worldContainer - rotates with world)
    this.createOceanWithGrid();

    // Create ship sprite (added to main container - stays fixed at screen center)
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

    // Create debug zone overlay (shows touch input zones)
    // this.createDebugZoneOverlay(ctx);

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
   * Creates the ship sprite - fixed at screen center, always pointing up
   */
  private createShipSprite(): void {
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

    // Ship is added to main container (not worldContainer) so it stays fixed
    this.container.addChild(this.shipSprite);
  }

  /**
   * Creates debug overlay showing touch input zones
   */
  private createDebugZoneOverlay(ctx: GameContext): void {
    this.debugZoneOverlay = new Graphics();
    this.container.addChild(this.debugZoneOverlay);
    this.updateDebugZoneOverlay(ctx);
  }

  /**
   * Updates the debug zone overlay to match current screen size
   */
  private updateDebugZoneOverlay(ctx: GameContext): void {
    if (!this.debugZoneOverlay) return;
    
    this.debugZoneOverlay.clear();
    
    const w = ctx.app.screen.width;
    const h = ctx.app.screen.height;
    const halfW = w / 2;
    
    // Draw left zone border (red)
    this.debugZoneOverlay.rect(0, 0, halfW, h);
    this.debugZoneOverlay.stroke({ color: 0xFF0000, width: 3, alpha: 0.7 });
    
    // Draw right zone border (green)
    this.debugZoneOverlay.rect(halfW, 0, halfW, h);
    this.debugZoneOverlay.stroke({ color: 0x00FF00, width: 3, alpha: 0.7 });
    
    // Draw center divider line (yellow)
    this.debugZoneOverlay.moveTo(halfW, 0);
    this.debugZoneOverlay.lineTo(halfW, h);
    this.debugZoneOverlay.stroke({ color: 0xFFFF00, width: 2, alpha: 0.8 });
    
    // Add zone labels
    // Note: We can't easily add text to Graphics, so just use the borders
  }

  exit(_ctx: GameContext): void {
    // Unsubscribe from ship state updates
    if (this.unsubscribeShipState) {
      this.unsubscribeShipState();
      this.unsubscribeShipState = null;
    }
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
    if (this.debugZoneOverlay) {
      this.debugZoneOverlay.destroy();
      this.debugZoneOverlay = null;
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

    // Update camera to follow ship (world rotates around ship)
    this.updateCamera(ctx);

    // Update debug zone overlay (in case screen resized)
    this.updateDebugZoneOverlay(ctx);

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
   * Updates camera so the world rotates around the ship.
   * Ship stays fixed at screen center, always pointing up.
   * World translates and rotates to show ship's perspective.
   */
  private updateCamera(ctx: GameContext): void {
    if (!this.worldContainer) return;

    const screenCenterX = ctx.app.screen.width / 2;
    const screenCenterY = ctx.app.screen.height / 2;

    // Position ship sprite at screen center and apply zoom
    if (this.shipSprite) {
      this.shipSprite.x = screenCenterX;
      this.shipSprite.y = screenCenterY;
      this.shipSprite.scale.set(this.zoomScale);
    }

    // Rotate world around the ship's position
    // We need to:
    // 1. Translate world so ship position is at origin
    // 2. Rotate by negative heading (so world rotates opposite to ship's heading)
    // 3. Translate to screen center
    // 4. Apply zoom scale
    
    // Set pivot to ship's world position
    this.worldContainer.pivot.x = this.renderedShip.x;
    this.worldContainer.pivot.y = this.renderedShip.y;
    
    // Position world container at screen center
    this.worldContainer.x = screenCenterX;
    this.worldContainer.y = screenCenterY;
    
    // Rotate world opposite to ship heading (so ship appears to always face up)
    this.worldContainer.rotation = -this.renderedShip.heading;
    
    // Apply zoom
    this.worldContainer.scale.set(this.zoomScale);
  }

  private setupNetworkListeners(ctx: GameContext): void {
    console.log('HelmScene: Setting up network listeners');
    
    if (!ctx.netClient) {
      this.renderedShip = { x: 0, y: 0, heading: 0 };
      console.log('HelmScene: No network client, using default position');
      return;
    }

    // Initialize with default position
    this.renderedShip = { x: 0, y: 0, heading: 0 };
    this.pushShipSnapshot(0, 0, 0);
    
    // Subscribe to ship state updates via NetworkClient
    this.unsubscribeShipState = ctx.netClient.onShipState((data) => {
      const { x, y, heading } = data;
      
      // Only push if values are valid and changed
      if (!isNaN(x) && !isNaN(y) && !isNaN(heading)) {
        const last = this.shipSnapshots[this.shipSnapshots.length - 1];
        if (!last || x !== last.x || y !== last.y || heading !== last.heading) {
          this.pushShipSnapshot(x, y, heading);
        }
      }
    });
    
    console.log('HelmScene: Subscribed to ship state updates');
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

    // Find the two snapshots that bracket renderTime
    for (let i = 0; i < this.shipSnapshots.length - 1; i++) {
      if (this.shipSnapshots[i].timestamp <= renderTime &&
          this.shipSnapshots[i + 1].timestamp >= renderTime) {
        older = this.shipSnapshots[i];
        newer = this.shipSnapshots[i + 1];
        break;
      }
    }

    // If we found a valid interpolation pair, interpolate
    if (older && newer) {
      const duration = newer.timestamp - older.timestamp;
      const elapsed = renderTime - older.timestamp;
      const t = duration > 0 ? Math.min(1, elapsed / duration) : 1;

      this.renderedShip.x = older.x + (newer.x - older.x) * t;
      this.renderedShip.y = older.y + (newer.y - older.y) * t;
      
      // Interpolate heading with proper angle wrapping
      let headingDiff = newer.heading - older.heading;
      if (headingDiff > Math.PI) headingDiff -= Math.PI * 2;
      if (headingDiff < -Math.PI) headingDiff += Math.PI * 2;
      this.renderedShip.heading = older.heading + headingDiff * t;
    } else {
      // No valid pair found - extrapolate smoothly from the two most recent snapshots
      // instead of snapping to latest (which causes jitter)
      const len = this.shipSnapshots.length;
      const latest = this.shipSnapshots[len - 1];
      const prev = this.shipSnapshots[len - 2];
      
      // Calculate velocity from the last two snapshots
      const dt = (latest.timestamp - prev.timestamp) / 1000;
      if (dt > 0 && dt < 0.5) { // Sanity check: only extrapolate if dt is reasonable
        const vx = (latest.x - prev.x) / dt;
        const vy = (latest.y - prev.y) / dt;
        
        // Heading velocity with angle wrapping
        let headingDiff = latest.heading - prev.heading;
        if (headingDiff > Math.PI) headingDiff -= Math.PI * 2;
        if (headingDiff < -Math.PI) headingDiff += Math.PI * 2;
        const vHeading = headingDiff / dt;
        
        // Extrapolate from latest snapshot to renderTime
        const extrapolateTime = (renderTime - latest.timestamp) / 1000;
        // Clamp extrapolation to prevent runaway values
        const clampedExtrapolate = Math.max(-0.2, Math.min(0.2, extrapolateTime));
        
        this.renderedShip.x = latest.x + vx * clampedExtrapolate;
        this.renderedShip.y = latest.y + vy * clampedExtrapolate;
        this.renderedShip.heading = latest.heading + vHeading * clampedExtrapolate;
      } else {
        // Fallback: just use latest snapshot
        this.renderedShip = { x: latest.x, y: latest.y, heading: latest.heading };
      }
    }
  }

  private processRowingInput(ctx: GameContext): void {
    if (!this.rowingGesture) return;

    const state = this.rowingGesture.getState();
    
    // Debug: log when there's any input (positive or negative)
    if (state.leftImpulse !== 0 || state.rightImpulse !== 0) {
      console.log(`HelmScene processRowingInput: L=${state.leftImpulse.toFixed(2)} R=${state.rightImpulse.toFixed(2)}`);
    }
    
    // Update debug display (show impulses before reset)
    if (this.rowingLabel) {
      this.rowingLabel.text = `Rowing: L=${state.leftImpulse.toFixed(2)} R=${state.rightImpulse.toFixed(2)} | Pos: (${this.renderedShip.x.toFixed(0)}, ${this.renderedShip.y.toFixed(0)})`;
    }
    
    // Send to server if there's any input (positive or negative)
    if (ctx.netClient && (state.leftImpulse !== 0 || state.rightImpulse !== 0)) {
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
