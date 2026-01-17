import type { Vec2 } from '@plunder-pals/shared';
import { vec2Length, vec2Clamp, vec2Sub, vec2Scale } from '@plunder-pals/shared';
import type { MoveStickState } from '@plunder-pals/shared';

/**
 * Activation zone configuration for the joystick
 */
export interface ActivationZone {
  x: number;
  y: number;
  width: number;
  height: number;
}

/**
 * FloatingJoystick - A virtual joystick that appears at touch location.
 * 
 * The joystick activates when a touch starts within the activation zone,
 * centers at the touch start position, and tracks the pointer to compute
 * a normalized direction vector clamped to a unit circle.
 */
export class FloatingJoystick {
  private activationZone: ActivationZone;
  private activePointerId: number | null = null;
  private center: Vec2 = { x: 0, y: 0 };
  private currentPosition: Vec2 = { x: 0, y: 0 };
  private maxRadius: number;
  private deadzone: number;
  private canvas: HTMLCanvasElement;

  // Bound event handlers for proper cleanup
  private boundPointerDown: (e: PointerEvent) => void;
  private boundPointerMove: (e: PointerEvent) => void;
  private boundPointerUp: (e: PointerEvent) => void;
  private boundPointerCancel: (e: PointerEvent) => void;
  private boundPointerLeave: (e: PointerEvent) => void;
  private boundLostPointerCapture: (e: PointerEvent) => void;

  /**
   * Creates a new FloatingJoystick
   * @param canvas - The canvas element to attach events to
   * @param zone - The activation zone where touches will activate the joystick
   * @param maxRadius - Maximum radius of the joystick (default: 50)
   * @param deadzone - Deadzone threshold as fraction of maxRadius (default: 0.1)
   */
  constructor(
    canvas: HTMLCanvasElement,
    zone: ActivationZone,
    maxRadius: number = 50,
    deadzone: number = 0.1
  ) {
    this.canvas = canvas;
    this.activationZone = zone;
    this.maxRadius = maxRadius;
    this.deadzone = deadzone;

    // Bind event handlers
    this.boundPointerDown = this.onPointerDown.bind(this);
    this.boundPointerMove = this.onPointerMove.bind(this);
    this.boundPointerUp = this.onPointerUp.bind(this);
    this.boundPointerCancel = this.onPointerCancel.bind(this);
    this.boundPointerLeave = this.onPointerLeave.bind(this);
    this.boundLostPointerCapture = this.onLostPointerCapture.bind(this);

    // Attach event listeners
    this.canvas.addEventListener('pointerdown', this.boundPointerDown);
    this.canvas.addEventListener('pointermove', this.boundPointerMove);
    this.canvas.addEventListener('pointerup', this.boundPointerUp);
    this.canvas.addEventListener('pointercancel', this.boundPointerCancel);
    this.canvas.addEventListener('pointerleave', this.boundPointerLeave);
    this.canvas.addEventListener('lostpointercapture', this.boundLostPointerCapture);
  }

  /**
   * Returns the current joystick state
   */
  getState(): MoveStickState {
    if (this.activePointerId === null) {
      return { active: false, vec: { x: 0, y: 0 } };
    }

    // Calculate delta from center to current position
    const delta = vec2Sub(this.currentPosition, this.center);
    const distance = vec2Length(delta);

    // Apply deadzone - if within deadzone, return zero vector
    const deadzoneRadius = this.maxRadius * this.deadzone;
    if (distance < deadzoneRadius) {
      return { active: true, vec: { x: 0, y: 0 } };
    }

    // Normalize and clamp to unit circle
    // Scale by distance/maxRadius to get 0-1 range, then clamp to 1.0
    const normalizedDistance = Math.min(distance / this.maxRadius, 1.0);
    const normalized = vec2Scale(
      { x: delta.x / distance, y: delta.y / distance },
      normalizedDistance
    );

    return { active: true, vec: vec2Clamp(normalized, 1.0) };
  }

  /**
   * Returns the center position of the active joystick (for rendering)
   */
  getCenter(): Vec2 {
    return { ...this.center };
  }

  /**
   * Returns the current pointer position (for rendering the knob)
   */
  getCurrentPosition(): Vec2 {
    return { ...this.currentPosition };
  }

  /**
   * Returns whether the joystick is currently active
   */
  isActive(): boolean {
    return this.activePointerId !== null;
  }

  /**
   * Returns the max radius (for rendering)
   */
  getMaxRadius(): number {
    return this.maxRadius;
  }

  /**
   * Updates the activation zone (useful when screen resizes)
   */
  setActivationZone(zone: ActivationZone): void {
    this.activationZone = zone;
  }

  /**
   * Cleans up event listeners
   */
  destroy(): void {
    this.canvas.removeEventListener('pointerdown', this.boundPointerDown);
    this.canvas.removeEventListener('pointermove', this.boundPointerMove);
    this.canvas.removeEventListener('pointerup', this.boundPointerUp);
    this.canvas.removeEventListener('pointercancel', this.boundPointerCancel);
    this.canvas.removeEventListener('pointerleave', this.boundPointerLeave);
    this.canvas.removeEventListener('lostpointercapture', this.boundLostPointerCapture);
  }

  /**
   * Checks if a point is within the activation zone
   */
  private isInActivationZone(x: number, y: number): boolean {
    const zone = this.activationZone;
    return (
      x >= zone.x &&
      x <= zone.x + zone.width &&
      y >= zone.y &&
      y <= zone.y + zone.height
    );
  }

  /**
   * Gets canvas-relative coordinates from a pointer event
   * Returns coordinates in CSS pixels (matching PixiJS logical coordinates)
   */
  private getCanvasCoords(e: PointerEvent): Vec2 {
    const rect = this.canvas.getBoundingClientRect();
    return {
      x: e.clientX - rect.left,
      y: e.clientY - rect.top,
    };
  }

  /**
   * Handles pointer down events
   */
  private onPointerDown(e: PointerEvent): void {
    // Ignore if already tracking a pointer
    if (this.activePointerId !== null) return;

    const coords = this.getCanvasCoords(e);

    // Check if touch is in activation zone
    if (this.isInActivationZone(coords.x, coords.y)) {
      this.activePointerId = e.pointerId;
      this.center = coords;
      this.currentPosition = coords;

      // Capture the pointer for reliable tracking
      this.canvas.setPointerCapture(e.pointerId);
    }
  }

  /**
   * Handles pointer move events
   */
  private onPointerMove(e: PointerEvent): void {
    // Only track the active pointer
    if (e.pointerId !== this.activePointerId) return;

    this.currentPosition = this.getCanvasCoords(e);
  }

  /**
   * Handles pointer up events
   */
  private onPointerUp(e: PointerEvent): void {
    if (e.pointerId !== this.activePointerId) return;

    this.deactivate(e.pointerId);
  }

  /**
   * Handles pointer cancel events
   */
  private onPointerCancel(e: PointerEvent): void {
    if (e.pointerId !== this.activePointerId) return;

    this.deactivate(e.pointerId);
  }

  /**
   * Handles pointer leave events (trackpad may fire this instead of pointerup)
   */
  private onPointerLeave(e: PointerEvent): void {
    if (e.pointerId !== this.activePointerId) return;

    this.deactivate(e.pointerId);
  }

  /**
   * Handles lost pointer capture events (fallback for when capture is lost)
   */
  private onLostPointerCapture(e: PointerEvent): void {
    if (e.pointerId !== this.activePointerId) return;

    this.deactivate(e.pointerId);
  }

  /**
   * Deactivates the joystick and resets state
   */
  private deactivate(pointerId: number): void {
    // Release pointer capture
    try {
      this.canvas.releasePointerCapture(pointerId);
    } catch {
      // Ignore if pointer capture was already released
    }

    this.activePointerId = null;
    this.center = { x: 0, y: 0 };
    this.currentPosition = { x: 0, y: 0 };
  }
}
