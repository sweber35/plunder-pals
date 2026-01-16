import type { RowingState } from '@plunder-pals/shared';

/**
 * Tracks a single pointer for velocity calculation
 */
interface PointerTracker {
  pointerId: number;
  startX: number;
  startY: number;
  lastX: number;
  lastY: number;
  lastTime: number;
  velocityY: number; // Vertical velocity for stroke direction
}

/**
 * RowingGesture - Detects vertical stroke gestures on left/right halves of the screen.
 * 
 * Tracks pointer velocity on left/right halves of the canvas and converts
 * vertical strokes into signed impulse values between -1 and 1.
 * Positive = forward stroke (swipe down), Negative = backward stroke (swipe up)
 */
export class RowingGesture {
  private canvas: HTMLCanvasElement;
  private leftPointer: PointerTracker | null = null;
  private rightPointer: PointerTracker | null = null;
  private velocityThreshold: number;
  private maxVelocity: number;
  
  // Accumulated impulses that decay over time
  private leftImpulse: number = 0;
  private rightImpulse: number = 0;
  
  // Debug: unique instance ID
  private instanceId: number;
  private static nextId = 0;
  
  // Bound event handlers for proper cleanup
  private boundPointerDown: (e: PointerEvent) => void;
  private boundPointerMove: (e: PointerEvent) => void;
  private boundPointerUp: (e: PointerEvent) => void;
  private boundPointerCancel: (e: PointerEvent) => void;

  /**
   * Creates a new RowingGesture detector
   * @param canvas - The canvas element to attach events to
   * @param velocityThreshold - Minimum velocity (px/s) to register as a stroke (default: 100)
   * @param maxVelocity - Velocity that produces maximum impulse (default: 800)
   */
  constructor(
    canvas: HTMLCanvasElement,
    velocityThreshold: number = 100,
    maxVelocity: number = 800
  ) {
    this.canvas = canvas;
    this.velocityThreshold = velocityThreshold;
    this.maxVelocity = maxVelocity;
    this.instanceId = RowingGesture.nextId++;
    
    console.log(`RowingGesture[${this.instanceId}]: Created`);

    // Bind event handlers
    this.boundPointerDown = this.onPointerDown.bind(this);
    this.boundPointerMove = this.onPointerMove.bind(this);
    this.boundPointerUp = this.onPointerUp.bind(this);
    this.boundPointerCancel = this.onPointerCancel.bind(this);

    // Attach event listeners
    this.canvas.addEventListener('pointerdown', this.boundPointerDown);
    this.canvas.addEventListener('pointermove', this.boundPointerMove);
    this.canvas.addEventListener('pointerup', this.boundPointerUp);
    this.canvas.addEventListener('pointercancel', this.boundPointerCancel);
  }

  /**
   * Returns the current rowing state with impulses in [0, 1]
   */
  getState(): RowingState {
    const state = {
      leftImpulse: this.leftImpulse,
      rightImpulse: this.rightImpulse,
    };
    // Debug: log when returning non-zero values
    if (state.leftImpulse > 0 || state.rightImpulse > 0) {
      console.log(`RowingGesture[${this.instanceId}].getState(): L=${state.leftImpulse.toFixed(2)} R=${state.rightImpulse.toFixed(2)}`);
    }
    return state;
  }

  /**
   * Resets impulses to zero
   */
  reset(): void {
    this.leftImpulse = 0;
    this.rightImpulse = 0;
  }

  /**
   * Cleans up event listeners
   */
  destroy(): void {
    this.canvas.removeEventListener('pointerdown', this.boundPointerDown);
    this.canvas.removeEventListener('pointermove', this.boundPointerMove);
    this.canvas.removeEventListener('pointerup', this.boundPointerUp);
    this.canvas.removeEventListener('pointercancel', this.boundPointerCancel);
  }

  /**
   * Gets canvas-relative coordinates from a pointer event
   * Returns coordinates in CSS pixels (matching PixiJS logical coordinates)
   */
  private getCanvasCoords(e: PointerEvent): { x: number; y: number } {
    const rect = this.canvas.getBoundingClientRect();
    return {
      x: e.clientX - rect.left,
      y: e.clientY - rect.top,
    };
  }

  /**
   * Determines if a position is on the left half of the canvas
   * Uses CSS pixel coordinates
   */
  private isLeftHalf(x: number): boolean {
    const rect = this.canvas.getBoundingClientRect();
    return x < rect.width / 2;
  }

  /**
   * Handles pointer down events
   */
  private onPointerDown(e: PointerEvent): void {
    const coords = this.getCanvasCoords(e);
    const now = performance.now();
    const isLeft = this.isLeftHalf(coords.x);

    console.log(`RowingGesture[${this.instanceId}]: pointerdown at (${coords.x.toFixed(0)}, ${coords.y.toFixed(0)}) isLeft=${isLeft}`);

    const tracker: PointerTracker = {
      pointerId: e.pointerId,
      startX: coords.x,
      startY: coords.y,
      lastX: coords.x,
      lastY: coords.y,
      lastTime: now,
      velocityY: 0,
    };

    if (isLeft && this.leftPointer === null) {
      this.leftPointer = tracker;
      this.canvas.setPointerCapture(e.pointerId);
      console.log(`RowingGesture[${this.instanceId}]: Tracking LEFT pointer`);
    } else if (!isLeft && this.rightPointer === null) {
      this.rightPointer = tracker;
      this.canvas.setPointerCapture(e.pointerId);
      console.log(`RowingGesture[${this.instanceId}]: Tracking RIGHT pointer`);
    }
  }

  /**
   * Handles pointer move events - tracks velocity
   */
  private onPointerMove(e: PointerEvent): void {
    const coords = this.getCanvasCoords(e);
    const now = performance.now();

    // Update left pointer
    if (this.leftPointer && e.pointerId === this.leftPointer.pointerId) {
      this.updatePointerVelocity(this.leftPointer, coords.y, now);
    }

    // Update right pointer
    if (this.rightPointer && e.pointerId === this.rightPointer.pointerId) {
      this.updatePointerVelocity(this.rightPointer, coords.y, now);
    }
  }

  /**
   * Updates pointer velocity based on vertical movement
   */
  private updatePointerVelocity(
    tracker: PointerTracker,
    currentY: number,
    now: number
  ): void {
    const dt = (now - tracker.lastTime) / 1000; // Convert to seconds
    if (dt > 0) {
      const dy = currentY - tracker.lastY;
      // Use exponential smoothing for velocity
      const instantVelocity = dy / dt;
      tracker.velocityY = tracker.velocityY * 0.5 + instantVelocity * 0.5;
    }
    tracker.lastY = currentY;
    tracker.lastTime = now;
  }

  /**
   * Handles pointer up events - converts velocity to impulse
   */
  private onPointerUp(e: PointerEvent): void {
    this.processPointerEnd(e.pointerId);
  }

  /**
   * Handles pointer cancel events
   */
  private onPointerCancel(e: PointerEvent): void {
    this.processPointerEnd(e.pointerId);
  }

  /**
   * Processes pointer end - converts accumulated velocity to impulse
   */
  private processPointerEnd(pointerId: number): void {
    // Check left pointer
    if (this.leftPointer && this.leftPointer.pointerId === pointerId) {
      const impulse = this.velocityToImpulse(this.leftPointer.velocityY);
      // Clamp to [-1, 1] range, accumulating
      this.leftImpulse = Math.max(-1, Math.min(1, this.leftImpulse + impulse));
      console.log(`RowingGesture[${this.instanceId}]: LEFT pointer released, velocity=${this.leftPointer.velocityY.toFixed(0)}, impulse=${impulse.toFixed(2)}, total=${this.leftImpulse.toFixed(2)}`);
      this.releasePointer(pointerId);
      this.leftPointer = null;
    }

    // Check right pointer
    if (this.rightPointer && this.rightPointer.pointerId === pointerId) {
      const impulse = this.velocityToImpulse(this.rightPointer.velocityY);
      // Clamp to [-1, 1] range, accumulating
      this.rightImpulse = Math.max(-1, Math.min(1, this.rightImpulse + impulse));
      console.log(`RowingGesture[${this.instanceId}]: RIGHT pointer released, velocity=${this.rightPointer.velocityY.toFixed(0)}, impulse=${impulse.toFixed(2)}, total=${this.rightImpulse.toFixed(2)}`);
      this.releasePointer(pointerId);
      this.rightPointer = null;
    }
  }

  /**
   * Converts vertical velocity to signed impulse value [-1, 1]
   * Positive velocity (swipe down) = forward stroke = positive impulse
   * Negative velocity (swipe up) = backward stroke = negative impulse
   */
  private velocityToImpulse(velocityY: number): number {
    const absVelocity = Math.abs(velocityY);
    
    if (absVelocity < this.velocityThreshold) {
      return 0;
    }

    // Map velocity to [0, 1] range
    const normalizedVelocity = (absVelocity - this.velocityThreshold) / 
      (this.maxVelocity - this.velocityThreshold);
    
    const magnitude = Math.max(0, Math.min(1, normalizedVelocity));
    
    // Return signed impulse: positive for down swipe, negative for up swipe
    return velocityY > 0 ? magnitude : -magnitude;
  }

  /**
   * Releases pointer capture
   */
  private releasePointer(pointerId: number): void {
    try {
      this.canvas.releasePointerCapture(pointerId);
    } catch {
      // Ignore if pointer capture was already released
    }
  }
}
