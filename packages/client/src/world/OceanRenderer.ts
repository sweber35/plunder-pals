import { Container, Filter, Sprite, Texture, TextureSource } from 'pixi.js';
import type { WaterFieldSystem } from './water/WaterFieldSystem';

/**
 * Configuration options for OceanRenderer
 */
export interface OceanRendererOptions {
  /** Ocean fill color (default: 0x1E90FF - dodger blue) */
  oceanColor?: number;
  /** Show blurred mask debug overlay (default: false) */
  debugShowMaskBlur?: boolean;
  /** Show wake debug overlay (default: false) */
  debugShowWake?: boolean;
  /** Debug overlay alpha (default: 0.5) */
  debugOverlayAlpha?: number;
}

/**
 * OceanRenderer - Renders ocean background as a world-space quad.
 *
 * Refactored from Graphics-based grid to a Sprite-based quad that can host
 * shader filters. The quad is scaled to match the WaterFieldSystem's world size
 * and positioned at its origin.
 *
 * Used by HelmScene, DeckScene, and LandScene to provide consistent
 * world-space background visualization.
 */
export class OceanRenderer {
  readonly container: Container;
  private waterField: WaterFieldSystem;
  private oceanQuad: Sprite;
  private oceanTexture: Texture;
  private options: Required<OceanRendererOptions>;
  private debugMaskOverlay: Sprite | null = null;
  private debugWakeOverlay: Sprite | null = null;
  private wakeAlphaDebugFilter: Filter | null = null;

  /**
   * Creates a new OceanRenderer.
   *
   * @param waterField - The WaterFieldSystem instance to sync with
   * @param options - Optional configuration options
   * @throws TypeError if waterField is null/undefined
   */
  constructor(waterField: WaterFieldSystem, options?: OceanRendererOptions) {
    if (!waterField) {
      throw new TypeError('OceanRenderer requires a WaterFieldSystem instance');
    }

    this.waterField = waterField;
    this.options = {
      oceanColor: options?.oceanColor ?? 0x1e90ff,
      debugShowMaskBlur: options?.debugShowMaskBlur ?? false,
      debugShowWake: options?.debugShowWake ?? false,
      debugOverlayAlpha: Math.max(0, Math.min(1, options?.debugOverlayAlpha ?? 0.5)),
    };

    this.container = new Container();
    this.container.sortableChildren = true;

    // Create the ocean quad texture and sprite
    this.oceanTexture = this.createOceanTexture();
    this.oceanQuad = this.createOceanQuad();
    this.container.addChild(this.oceanQuad);

    // Create debug overlays if enabled
    this.setupDebugOverlays();

    // Initialize position to match water field origin
    this.syncQuadPosition();
  }

  /**
   * Creates a 1x1 pixel texture with the ocean fill color.
   * This texture will be scaled to cover the entire world size.
   */
  private createOceanTexture(): Texture {
    // Create a 1x1 RGBA buffer with the ocean color
    const color = this.options.oceanColor;
    const r = (color >> 16) & 0xff;
    const g = (color >> 8) & 0xff;
    const b = color & 0xff;

    const buffer = new Uint8Array([r, g, b, 255]);

    // Create a TextureSource from the buffer
    const source = new TextureSource({
      resource: buffer,
      width: 1,
      height: 1,
      format: 'rgba8unorm',
    });

    return new Texture({ source });
  }

  /**
   * Creates the ocean quad sprite scaled to the water field's world size.
   */
  private createOceanQuad(): Sprite {
    const sprite = new Sprite(this.oceanTexture);

    // Scale the 1x1 texture to cover the entire world size
    const worldSize = this.waterField.worldSize;
    sprite.width = worldSize;
    sprite.height = worldSize;

    return sprite;
  }

  /**
   * Syncs the ocean quad position with the water field origin.
   */
  private syncQuadPosition(): void {
    const origin = this.waterField.originWorld;
    this.oceanQuad.x = origin.x;
    this.oceanQuad.y = origin.y;
  }

  /**
   * Sets up debug overlay sprites if enabled in options.
   * Debug overlays display the mask blur texture and wake texture
   * for development and debugging purposes.
   */
  private setupDebugOverlays(): void {
    const worldSize = this.waterField.worldSize;
    const alpha = this.options.debugOverlayAlpha;

    // Create mask blur debug overlay if enabled
    if (this.options.debugShowMaskBlur) {
      const maskBlurTexture = this.waterField.maskBlurTexture;
      if (maskBlurTexture) {
        this.debugMaskOverlay = new Sprite(maskBlurTexture);
        this.debugMaskOverlay.width = worldSize;
        this.debugMaskOverlay.height = worldSize;
        this.debugMaskOverlay.alpha = alpha;
        this.container.addChild(this.debugMaskOverlay);
      }
    }

    // Create wake debug overlay if enabled
    if (this.options.debugShowWake) {
      const wakeTexture = this.waterField.wakeTexture;
      if (wakeTexture) {
        this.debugWakeOverlay = new Sprite(wakeTexture);
        this.debugWakeOverlay.width = worldSize;
        this.debugWakeOverlay.height = worldSize;
        this.debugWakeOverlay.alpha = alpha;
        this.container.addChild(this.debugWakeOverlay);

        // Apply alpha debug filter to visualize wake intensity as grayscale
        this.wakeAlphaDebugFilter = this.waterField.createAlphaDebugFilter();
        this.debugWakeOverlay.filters = [this.wakeAlphaDebugFilter];
      }
    }
  }

  /**
   * Updates debug overlay positions and textures.
   * Called each frame to keep overlays in sync with the water field.
   */
  private updateDebugOverlays(): void {
    const origin = this.waterField.originWorld;
    const worldSize = this.waterField.worldSize;

    // Update mask blur overlay
    if (this.options.debugShowMaskBlur) {
      const maskBlurTexture = this.waterField.maskBlurTexture;

      // Create overlay lazily if texture is now available
      if (!this.debugMaskOverlay && maskBlurTexture) {
        console.log('🎨 OceanRenderer: Creating debug mask overlay, texture:', maskBlurTexture);
        this.debugMaskOverlay = new Sprite(maskBlurTexture);
        this.debugMaskOverlay.alpha = this.options.debugOverlayAlpha;
        // Add to container (will be on top of ocean quad)
        this.container.addChild(this.debugMaskOverlay);
        console.log('🎨 OceanRenderer: Debug mask overlay created, alpha:', this.options.debugOverlayAlpha);
        console.log('🎨 OceanRenderer: worldSize:', worldSize, 'origin:', origin);
      }

      if (this.debugMaskOverlay) {
        this.debugMaskOverlay.x = origin.x;
        this.debugMaskOverlay.y = origin.y;
        this.debugMaskOverlay.width = worldSize;
        this.debugMaskOverlay.height = worldSize;
        // Ensure it's on top within this container
        this.debugMaskOverlay.zIndex = 1000;

        // Update texture reference in case it changed
        if (maskBlurTexture && this.debugMaskOverlay.texture !== maskBlurTexture) {
          this.debugMaskOverlay.texture = maskBlurTexture;
        }
      }
    }

    // Update wake overlay
    if (this.options.debugShowWake) {
      const wakeTexture = this.waterField.wakeTexture;

      // Create overlay lazily if texture is now available
      if (!this.debugWakeOverlay && wakeTexture) {
        console.log('🌊 OceanRenderer: Creating debug wake overlay');
        this.debugWakeOverlay = new Sprite(wakeTexture);
        this.debugWakeOverlay.alpha = this.options.debugOverlayAlpha;
        this.container.addChild(this.debugWakeOverlay);

        // Apply alpha debug filter to visualize wake intensity as grayscale
        this.wakeAlphaDebugFilter = this.waterField.createAlphaDebugFilter();
        this.debugWakeOverlay.filters = [this.wakeAlphaDebugFilter];
      }

      if (this.debugWakeOverlay) {
        this.debugWakeOverlay.x = origin.x;
        this.debugWakeOverlay.y = origin.y;
        this.debugWakeOverlay.width = worldSize;
        this.debugWakeOverlay.height = worldSize;
        this.debugWakeOverlay.zIndex = 1001;

        // Update texture reference (wake texture changes each frame due to ping-pong)
        if (wakeTexture && this.debugWakeOverlay.texture !== wakeTexture) {
          this.debugWakeOverlay.texture = wakeTexture;
        }
      }
    }
  }

  /**
   * Returns the debug mask overlay sprite for external positioning.
   * This allows scenes to add the overlay to a UI layer that's always on top.
   */
  getDebugMaskOverlay(): Sprite | null {
    return this.debugMaskOverlay;
  }

  /**
   * Returns the debug wake overlay sprite for external access.
   * Useful for applying debug filters to visualize wake intensity.
   */
  getDebugWakeOverlay(): Sprite | null {
    return this.debugWakeOverlay;
  }

  /**
   * Updates the ocean renderer.
   * Syncs the quad position with the water field origin.
   *
   * @param _dt - Delta time in seconds (unused for now)
   */
  update(_dt: number): void {
    this.syncQuadPosition();
    this.updateDebugOverlays();
  }

  /**
   * Sets or removes a filter on the ocean quad.
   * This hook allows future water shaders to be applied without modifying OceanRenderer.
   *
   * @param filter - The filter to apply, or null to remove any existing filter
   */
  setOceanFilter(filter: Filter | null): void {
    this.oceanQuad.filters = filter ? [filter] : [];
  }

  /**
   * Destroys the renderer and cleans up resources.
   */
  destroy(): void {
    this.oceanQuad.destroy();
    this.oceanTexture.destroy(true);
    this.debugMaskOverlay?.destroy();
    this.debugWakeOverlay?.destroy();
    this.wakeAlphaDebugFilter?.destroy();
    this.container.destroy();
  }
}
