/**
 * WaterFieldSystem - Manages sliding-window textures for water rendering.
 *
 * Produces mask textures (water vs land), blurred mask textures (for smooth transitions),
 * and wake textures (ship disturbance effects) for future shader-driven water pipeline.
 *
 * @module world/water/WaterFieldSystem
 */

import {
  Texture,
  CanvasSource,
  RenderTexture,
  Sprite,
  Container,
  BlurFilter,
  Graphics,
  Filter,
  GlProgram,
} from 'pixi.js';
import type { Renderer } from 'pixi.js';
import type { Vec2 } from '@plunder-pals/shared';
import { WORLD_TILE_SIZE } from '@plunder-pals/shared';
import type { TerrainSampler } from '../terrain/TerrainSampler';

// ============================================================================
// Constants
// ============================================================================

/** Number of tiles in the sliding window (width and height) */
export const WINDOW_TILES = 256;

/** Pixels per tile in the mask texture (4×4 block per tile for higher resolution) */
export const MASK_PIXELS_PER_TILE = 4;

/** Mask texture width in pixels */
export const MASK_TEX_W = WINDOW_TILES * MASK_PIXELS_PER_TILE;

/** Mask texture height in pixels */
export const MASK_TEX_H = WINDOW_TILES * MASK_PIXELS_PER_TILE;

/** Wake render texture size in pixels (width and height) */
export const WAKE_RT_SIZE = 512;

/** Wake decay factor applied each frame (0.98 = 2% decay per frame, slower = longer trails) */
export const WAKE_DECAY = 0.98;

/** Blur filter strength for mask blur */
export const MASK_BLUR_STRENGTH = 6;

/** Blur filter resolution for mask blur */
export const MASK_BLUR_RESOLUTION = 0.5;

// ============================================================================
// Interfaces
// ============================================================================

/**
 * Data for stamping wake disturbances.
 */
export interface WakeEmitter {
  /** World position of the wake source */
  position: Vec2;
  /** Velocity vector for directional wake shape */
  velocity: Vec2;
}

/**
 * Options for WaterFieldSystem constructor.
 */
export interface WaterFieldOptions {
  /** Terrain sampler for querying water/land tiles */
  sampler: TerrainSampler;
  /** Pixi renderer for texture operations */
  renderer: Renderer;
}

// ============================================================================
// WaterFieldSystem Class
// ============================================================================

/**
 * WaterFieldSystem manages sliding-window textures for water rendering.
 *
 * Features:
 * - Mask texture generation from terrain data (water = white, land = black)
 * - Blurred mask texture for smooth water-land transitions
 * - Wake texture with ping-pong rendering and decay
 * - Window origin tracking that follows focus position
 */
export class WaterFieldSystem {
  private sampler: TerrainSampler;
  private renderer: Renderer;

  // Window state
  private _originWorld: Vec2 = { x: 0, y: 0 };
  private _worldSize: number;
  private windowInitialized: boolean = false;

  // Mask textures
  private maskBuffer: Uint8Array;
  private maskTexture: Texture | null = null;
  private _maskBlurTexture: RenderTexture | null = null;
  private blurFilter: BlurFilter;
  private maskSprite: Sprite | null = null;

  // Wake textures (ping-pong)
  private wakePing: RenderTexture | null = null;
  private wakePong: RenderTexture | null = null;
  private wakeTarget: 'ping' | 'pong' = 'ping';
  private wakeContainer: Container;

  /**
   * Creates a new WaterFieldSystem.
   *
   * @param options - Configuration options
   * @throws TypeError if sampler or renderer is null/undefined
   */
  constructor(options: WaterFieldOptions) {
    if (!options.sampler) {
      throw new TypeError('WaterFieldOptions.sampler is required');
    }
    if (!options.renderer) {
      throw new TypeError('WaterFieldOptions.renderer is required');
    }

    this.sampler = options.sampler;
    this.renderer = options.renderer;
    this._worldSize = WINDOW_TILES * WORLD_TILE_SIZE;

    // Initialize mask buffer (RGBA: 4 bytes per pixel)
    this.maskBuffer = new Uint8Array(MASK_TEX_W * MASK_TEX_H * 4);

    // Initialize blur filter
    this.blurFilter = new BlurFilter({
      strength: MASK_BLUR_STRENGTH,
      resolution: MASK_BLUR_RESOLUTION,
    });

    // Initialize wake container for stamping
    this.wakeContainer = new Container();

    // Create render textures (to be implemented in later tasks)
    this.createTextures();
  }

  // ==========================================================================
  // Public Getters
  // ==========================================================================

  /**
   * Returns the current window origin in world coordinates.
   * The window origin is the top-left corner of the texture window.
   */
  get originWorld(): Vec2 {
    return { ...this._originWorld };
  }

  /**
   * Returns the window size in world units.
   * Calculated as WINDOW_TILES × WORLD_TILE_SIZE.
   */
  get worldSize(): number {
    return this._worldSize;
  }

  /**
   * Returns the blurred mask RenderTexture.
   * Used for smooth water-land transitions in shaders.
   */
  get maskBlurTexture(): RenderTexture | null {
    return this._maskBlurTexture;
  }

  /**
   * Returns the current wake RenderTexture (the read buffer).
   * Returns the opposite of wakeTarget since we read from the previous frame's output.
   */
  get wakeTexture(): RenderTexture | null {
    return this.wakeTarget === 'ping' ? this.wakePong : this.wakePing;
  }

  // ==========================================================================
  // Public Methods
  // ==========================================================================

  /**
   * Updates the water field system.
   *
   * @param dt - Delta time in seconds
   * @param focusWorld - World position to center the window on
   * @param _wakeEmitter - Optional wake emitter data for stamping disturbances
   */
  update(dt: number, focusWorld: Vec2, _wakeEmitter?: WakeEmitter): void {
    // Update window origin if needed
    const windowShifted = this.updateWindowOrigin(focusWorld);

    // Regenerate mask only on window shift (to be implemented in later tasks)
    if (windowShifted) {
      this.generateMaskTexture();
      this.generateBlurredMask();
    }

    // Update wake texture (to be implemented in later tasks)
    this.updateWakeTexture(dt, _wakeEmitter);
  }

  /**
   * Destroys all textures and resources.
   * Call this when the system is no longer needed.
   */
  destroy(): void {
    this.maskTexture?.destroy(true);
    this._maskBlurTexture?.destroy(true);
    this.wakePing?.destroy(true);
    this.wakePong?.destroy(true);
    this.maskSprite?.destroy();
    this.wakeContainer.destroy({ children: true });
    this.blurFilter.destroy();
    this._canvasSource?.destroy();
    this._canvasSource = null;

    // Clear references (sampler, renderer, maskBuffer are used in later tasks)
    // These assignments ensure TypeScript doesn't complain about unused fields
    // while keeping the skeleton structure intact for future implementation
    void this.sampler;
    void this.renderer;
    void this.maskBuffer;
  }

  // ==========================================================================
  // Export Methods (for shader development)
  // ==========================================================================

  /**
   * Exports the raw mask texture as a PNG file download.
   * Water = white (255,255,255), Land = black (0,0,0)
   */
  exportMaskPNG(): void {
    if (!this._debugCanvas) {
      console.warn('No mask canvas available to export');
      return;
    }
    this.downloadCanvasAsPNG(this._debugCanvas, 'water-mask.png');
  }

  /**
   * Exports the blurred mask RenderTexture as a PNG file download.
   */
  exportMaskBlurPNG(): void {
    if (!this._maskBlurTexture) {
      console.warn('No blurred mask texture available to export');
      return;
    }
    this.exportRenderTexturePNG(this._maskBlurTexture, 'water-mask-blur.png');
  }

  /**
   * Exports the current wake RenderTexture as a PNG file download.
   */
  exportWakePNG(): void {
    const wake = this.wakeTexture;
    if (!wake) {
      console.warn('No wake texture available to export');
      return;
    }
    this.exportRenderTexturePNG(wake, 'water-wake.png');
  }

  /**
   * Exports all three textures as PNG files.
   * Convenience method for shader development.
   */
  exportAllPNG(): void {
    this.exportMaskPNG();
    this.exportMaskBlurPNG();
    this.exportWakePNG();
  }

  /**
   * Helper: Downloads a canvas element as a PNG file.
   */
  private downloadCanvasAsPNG(canvas: HTMLCanvasElement, filename: string): void {
    const link = document.createElement('a');
    link.download = filename;
    link.href = canvas.toDataURL('image/png');
    link.click();
    console.log(`📥 Exported ${filename}`);
  }

  /**
   * Helper: Exports a RenderTexture to PNG by extracting pixels.
   */
  private exportRenderTexturePNG(rt: RenderTexture, filename: string): void {
    // Create a canvas to hold the extracted pixels
    const canvas = document.createElement('canvas');
    canvas.width = rt.width;
    canvas.height = rt.height;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      console.error('Failed to get 2D context for export');
      return;
    }

    // Extract pixels from the RenderTexture using the renderer
    const pixels = this.renderer.extract.pixels(rt);

    // Create ImageData from the extracted pixels
    const imageData = ctx.createImageData(rt.width, rt.height);
    imageData.data.set(pixels.pixels);
    ctx.putImageData(imageData, 0, 0);

    // Download as PNG
    this.downloadCanvasAsPNG(canvas, filename);
  }

  // ==========================================================================
  // Debug Filters
  // ==========================================================================

  /**
   * Creates a debug filter that visualizes alpha as grayscale.
   * Output: vec3(alpha), alpha = 1.0
   * Useful for visualizing wake texture which uses alpha for intensity.
   */
  createAlphaDebugFilter(): Filter {
    const fragSource = `
      precision highp float;

      in vec2 vTextureCoord;
      uniform sampler2D uTexture;

      void main(void)
      {
          vec4 color = texture2D(uTexture, vTextureCoord);
          gl_FragColor = vec4(vec3(color.a), 1.0);
      }
    `;

    return new Filter({
      glProgram: GlProgram.from({
        vertex: `
          in vec2 aPosition;
          out vec2 vTextureCoord;
          
          uniform vec4 uInputSize;
          uniform vec4 uOutputFrame;
          uniform vec4 uOutputTexture;
          
          vec4 filterVertexPosition(void) {
            vec2 position = aPosition * uOutputFrame.zw + uOutputFrame.xy;
            position.x = position.x * (2.0 / uOutputTexture.x) - 1.0;
            position.y = position.y * (2.0 * uOutputTexture.z / uOutputTexture.y) - uOutputTexture.z;
            return vec4(position, 0.0, 1.0);
          }
          
          vec2 filterTextureCoord(void) {
            return aPosition * (uOutputFrame.zw * uInputSize.zw);
          }
          
          void main(void) {
            gl_Position = filterVertexPosition();
            vTextureCoord = filterTextureCoord();
          }
        `,
        fragment: fragSource,
      }),
    });
  }

  // ==========================================================================
  // Private Methods
  // ==========================================================================

  /**
   * Updates the window origin based on the focus position.
   *
   * The window origin is calculated to center the focus position within the window.
   * To avoid excessive regeneration, the window only shifts when the focus moves
   * more than a full tile away from the current center.
   *
   * @param focusWorld - World position to center the window on
   * @returns true if the window origin changed and textures need regeneration
   */
  private updateWindowOrigin(focusWorld: Vec2): boolean {
    // Calculate the ideal window origin to center the focus position
    // originWorld = focusWorld - (worldSize / 2)
    const halfWorldSize = this._worldSize / 2;
    const idealOriginX = focusWorld.x - halfWorldSize;
    const idealOriginY = focusWorld.y - halfWorldSize;

    // Snap to tile boundaries to prevent sub-pixel jitter
    const snappedOriginX = Math.floor(idealOriginX / WORLD_TILE_SIZE) * WORLD_TILE_SIZE;
    const snappedOriginY = Math.floor(idealOriginY / WORLD_TILE_SIZE) * WORLD_TILE_SIZE;

    // First update always initializes the window
    if (!this.windowInitialized) {
      this._originWorld.x = snappedOriginX;
      this._originWorld.y = snappedOriginY;
      this.windowInitialized = true;
      return true;
    }

    // Calculate how far the snapped origin has moved from the current origin
    const deltaX = snappedOriginX - this._originWorld.x;
    const deltaY = snappedOriginY - this._originWorld.y;

    // Threshold for triggering a window shift: one full tile
    // This prevents excessive regeneration when moving slowly
    const shiftThreshold = WORLD_TILE_SIZE;

    // Check if origin has moved far enough to warrant a window shift
    const needsShift =
      Math.abs(deltaX) >= shiftThreshold || Math.abs(deltaY) >= shiftThreshold;

    if (needsShift) {
      // Update the window origin (already snapped to tile boundary)
      this._originWorld.x = snappedOriginX;
      this._originWorld.y = snappedOriginY;
      return true;
    }

    return false;
  }

  /**
   * Creates render textures for mask blur and wake.
   * Called during construction.
   */
  private createTextures(): void {
    // Create wake ping-pong RenderTextures (task 5.1)
    // Both textures are WAKE_RT_SIZE × WAKE_RT_SIZE (512×512)
    this.wakePing = RenderTexture.create({
      width: WAKE_RT_SIZE,
      height: WAKE_RT_SIZE,
    });

    this.wakePong = RenderTexture.create({
      width: WAKE_RT_SIZE,
      height: WAKE_RT_SIZE,
    });

    // Initialize wakeTarget to 'ping' (write to ping first, read from pong)
    this.wakeTarget = 'ping';
  }

  /**
   * Swaps the wake ping-pong buffers.
   *
   * Ping-pong pattern:
   * - Frame N: Read from wakePing, Write to wakePong, then swap
   * - Frame N+1: Read from wakePong, Write to wakePing, then swap
   *
   * The public wakeTexture getter returns the "read" buffer (opposite of wakeTarget).
   */
  private swapWakeBuffers(): void {
    this.wakeTarget = this.wakeTarget === 'ping' ? 'pong' : 'ping';
  }

  /**
   * Generates the mask texture from terrain data.
   * Called when the window origin changes.
   */
  private generateMaskTexture(): void {
    // Generate the mask buffer from terrain data
    this.generateMaskBuffer();

    // Create a canvas and draw the mask buffer to it
    // Reuse the canvas if it exists
    if (!this._debugCanvas) {
      this._debugCanvas = document.createElement('canvas');
      this._debugCanvas.width = MASK_TEX_W;
      this._debugCanvas.height = MASK_TEX_H;
    }
    const canvas = this._debugCanvas;
    const ctx2d = canvas.getContext('2d');
    if (!ctx2d) {
      console.error('Failed to get 2D context for mask texture');
      return;
    }

    // Create ImageData from the mask buffer
    const imageData = ctx2d.createImageData(MASK_TEX_W, MASK_TEX_H);
    imageData.data.set(this.maskBuffer);
    ctx2d.putImageData(imageData, 0, 0);

    // If we already have a texture, just update the source
    if (this.maskTexture && this._canvasSource) {
      // Update the existing canvas source - this re-uploads to GPU
      this._canvasSource.update();
      console.log('🎨 WaterFieldSystem: Updated existing mask texture');
      return;
    }

    // Destroy existing texture and sprite if they exist
    if (this.maskTexture) {
      this.maskTexture.destroy(true);
      this.maskTexture = null;
    }
    if (this.maskSprite) {
      this.maskSprite.destroy();
      this.maskSprite = null;
    }

    // Create a new CanvasSource from the canvas
    // CanvasSource is specifically designed for HTMLCanvasElement in PixiJS v8
    this._canvasSource = new CanvasSource({
      resource: canvas,
      width: MASK_TEX_W,
      height: MASK_TEX_H,
    });
    this.maskTexture = new Texture({ source: this._canvasSource });

    // Create a sprite from the texture for use in blur pass
    this.maskSprite = new Sprite(this.maskTexture);

    console.log('🎨 WaterFieldSystem: Created mask texture from CanvasSource');
    console.log('🎨 WaterFieldSystem: maskTexture width:', this.maskTexture.width, 'height:', this.maskTexture.height);
    console.log('🎨 WaterFieldSystem: source.resource:', this._canvasSource.resource);
  }

  // Canvas source reference for updates
  private _canvasSource: CanvasSource | null = null;

  // Debug canvas reference
  private _debugCanvas: HTMLCanvasElement | null = null;

  /**
   * Returns the raw mask texture (before blur).
   * Useful for debugging to verify the mask is being generated correctly.
   */
  get maskTexture_debug(): Texture | null {
    return this.maskTexture;
  }

  /**
   * Returns the debug canvas element for direct DOM inspection.
   * Can be appended to document.body for visual debugging.
   */
  get debugCanvas(): HTMLCanvasElement | null {
    return this._debugCanvas;
  }

  /**
   * Generates the CPU-side mask buffer from terrain data.
   *
   * Iterates over WINDOW_TILES × WINDOW_TILES tiles and writes a
   * MASK_PIXELS_PER_TILE × MASK_PIXELS_PER_TILE block for each tile:
   * - White (255, 255, 255, 255) for water tiles (tileType === 0)
   * - Black (0, 0, 0, 255) for land tiles (tileType !== 0)
   *
   * The tile at (tx, ty) corresponds to the pixel block starting at:
   *   px = (tx - windowOriginTileX) * MASK_PIXELS_PER_TILE
   *   py = (ty - windowOriginTileY) * MASK_PIXELS_PER_TILE
   */
  private generateMaskBuffer(): void {
    // Calculate the window origin in tile coordinates
    const windowOriginTileX = Math.floor(this._originWorld.x / WORLD_TILE_SIZE);
    const windowOriginTileY = Math.floor(this._originWorld.y / WORLD_TILE_SIZE);

    console.log('🎨 WaterFieldSystem.generateMaskBuffer: windowOriginTile:', windowOriginTileX, windowOriginTileY);
    console.log('🎨 WaterFieldSystem.generateMaskBuffer: originWorld:', this._originWorld.x, this._originWorld.y);

    // Count water and land tiles for debugging
    let waterCount = 0;
    let landCount = 0;

    // Iterate over each tile in the window
    for (let tileY = 0; tileY < WINDOW_TILES; tileY++) {
      for (let tileX = 0; tileX < WINDOW_TILES; tileX++) {
        // Calculate the corresponding world tile coordinate
        const tx = windowOriginTileX + tileX;
        const ty = windowOriginTileY + tileY;

        // Query the terrain sampler to determine if this tile is water
        const isWater = this.sampler.isWater(tx, ty);
        
        if (isWater) {
          waterCount++;
        } else {
          landCount++;
        }

        // Determine pixel color
        const colorValue = isWater ? 255 : 0;

        // Calculate the top-left pixel of this tile's block
        const blockStartX = tileX * MASK_PIXELS_PER_TILE;
        const blockStartY = tileY * MASK_PIXELS_PER_TILE;

        // Write a MASK_PIXELS_PER_TILE × MASK_PIXELS_PER_TILE block
        for (let by = 0; by < MASK_PIXELS_PER_TILE; by++) {
          for (let bx = 0; bx < MASK_PIXELS_PER_TILE; bx++) {
            const px = blockStartX + bx;
            const py = blockStartY + by;

            // Calculate the buffer index (RGBA: 4 bytes per pixel)
            const bufferIndex = (py * MASK_TEX_W + px) * 4;

            this.maskBuffer[bufferIndex] = colorValue;     // R
            this.maskBuffer[bufferIndex + 1] = colorValue; // G
            this.maskBuffer[bufferIndex + 2] = colorValue; // B
            this.maskBuffer[bufferIndex + 3] = 255;        // A
          }
        }
      }
    }

    console.log('🎨 WaterFieldSystem.generateMaskBuffer: waterTiles:', waterCount, 'landTiles:', landCount);
    
    // Debug: Check some specific pixels in the buffer
    const centerPixelIndex = (MASK_TEX_H / 2 * MASK_TEX_W + MASK_TEX_W / 2) * 4;
    console.log('🎨 WaterFieldSystem.generateMaskBuffer: center pixel RGBA:', 
      this.maskBuffer[centerPixelIndex], 
      this.maskBuffer[centerPixelIndex + 1], 
      this.maskBuffer[centerPixelIndex + 2], 
      this.maskBuffer[centerPixelIndex + 3]);
    
    // Check corner pixels
    console.log('🎨 WaterFieldSystem.generateMaskBuffer: top-left pixel R:', this.maskBuffer[0]);
    console.log('🎨 WaterFieldSystem.generateMaskBuffer: bottom-right pixel R:', 
      this.maskBuffer[(MASK_TEX_H - 1) * MASK_TEX_W * 4 + (MASK_TEX_W - 1) * 4]);
  }

  /**
   * Generates the blurred mask texture.
   *
   * Applies a BlurFilter to the mask texture and renders the result
   * into a RenderTexture. This is only called when the window origin
   * changes, not every frame.
   *
   * The blurred mask is used for smooth water-land transitions in shaders.
   */
  private generateBlurredMask(): void {
    // Ensure we have a mask sprite to blur
    if (!this.maskSprite) {
      console.log('⚠️ WaterFieldSystem: No mask sprite to blur');
      return;
    }

    // Create the blur RenderTexture if it doesn't exist
    if (!this._maskBlurTexture) {
      this._maskBlurTexture = RenderTexture.create({
        width: MASK_TEX_W,
        height: MASK_TEX_H,
      });
      console.log('🎨 WaterFieldSystem: Created maskBlurTexture', MASK_TEX_W, 'x', MASK_TEX_H);
    }

    // Ensure sprite is at origin for rendering to RenderTexture
    this.maskSprite.x = 0;
    this.maskSprite.y = 0;

    // Apply the blur filter to the mask sprite
    this.maskSprite.filters = [this.blurFilter];

    // Render the mask sprite to the RenderTexture
    this.renderer.render({
      container: this.maskSprite,
      target: this._maskBlurTexture,
      clear: true,
    });

    console.log('🎨 WaterFieldSystem: Rendered blurred mask to RenderTexture');

    // Remove the filter from the sprite after rendering
    this.maskSprite.filters = [];
  }

  /**
   * Updates the wake texture with decay and optional new stamps.
   *
   * Ping-pong rendering pattern:
   * 1. Read from the previous frame's buffer (opposite of wakeTarget)
   * 2. Render it with alpha = WAKE_DECAY to apply decay
   * 3. If wakeEmitter provided, stamp a circle/ellipse at the emitter position
   * 4. Render to the current write buffer (wakeTarget)
   * 5. Swap buffers for next frame
   *
   * @param _dt - Delta time in seconds (unused, decay is per-frame)
   * @param wakeEmitter - Optional wake emitter data for stamping disturbances
   */
  private updateWakeTexture(_dt: number, wakeEmitter?: WakeEmitter): void {
    // Skip if wake textures are not initialized
    if (!this.wakePing || !this.wakePong) {
      return;
    }

    // Determine read and write buffers based on current target
    const readBuffer = this.wakeTarget === 'ping' ? this.wakePong : this.wakePing;
    const writeBuffer = this.wakeTarget === 'ping' ? this.wakePing : this.wakePong;

    // Clear the wake container for this frame
    this.wakeContainer.removeChildren();

    // Step 1: Apply decay by rendering the previous frame with reduced alpha
    // Create a sprite from the read buffer with alpha = WAKE_DECAY
    const decaySprite = new Sprite(readBuffer);
    decaySprite.alpha = WAKE_DECAY;
    this.wakeContainer.addChild(decaySprite);

    // Step 2: If wakeEmitter is provided, stamp a wake disturbance
    if (wakeEmitter) {
      const wakeStamp = this.createWakeStamp(wakeEmitter);
      if (wakeStamp) {
        this.wakeContainer.addChild(wakeStamp);
      }
    }

    // Step 3: Render the container (decay + stamp) to the write buffer
    this.renderer.render({
      container: this.wakeContainer,
      target: writeBuffer,
      clear: true,
    });

    // Clean up the decay sprite (it was created just for this frame)
    decaySprite.destroy();

    // Swap buffers for next frame (ping-pong pattern)
    this.swapWakeBuffers();
  }

  /**
   * Creates a wake stamp Graphics object at the emitter position.
   *
   * Creates a V-shaped wake pattern behind the boat:
   * - Central stern wake (ellipse behind the boat)
   * - Two diagonal wake arms spreading outward
   * - Bow wave at the front
   *
   * @param wakeEmitter - Wake emitter data with position and velocity
   * @returns Graphics object for the wake stamp, or null if position is outside texture bounds
   */
  private createWakeStamp(wakeEmitter: WakeEmitter): Graphics | null {
    // Convert world position to texture UV coordinates
    const texturePos = this.worldToWakeTextureCoords(wakeEmitter.position);

    // Check if the position is within the texture bounds (with some margin)
    const margin = 50;
    if (
      texturePos.x < -margin ||
      texturePos.x > WAKE_RT_SIZE + margin ||
      texturePos.y < -margin ||
      texturePos.y > WAKE_RT_SIZE + margin
    ) {
      return null;
    }

    // Calculate velocity magnitude and direction
    const velocityMag = Math.sqrt(
      wakeEmitter.velocity.x * wakeEmitter.velocity.x +
        wakeEmitter.velocity.y * wakeEmitter.velocity.y
    );

    // Skip wake if not moving
    if (velocityMag < 5) {
      return null;
    }

    // Calculate the angle of movement (direction boat is traveling)
    const angle = Math.atan2(wakeEmitter.velocity.y, wakeEmitter.velocity.x);

    // Scale factor: world units to texture pixels
    const worldToTextureScale = WAKE_RT_SIZE / this._worldSize;
    
    // Base sizes in world units, scaled by velocity
    const speedFactor = Math.min(velocityMag / 80, 1.5); // Cap at 1.5x
    
    // Wake dimensions in texture pixels
    const sternLength = 80 * worldToTextureScale * speedFactor;  // Length of stern wake
    const sternWidth = 40 * worldToTextureScale * speedFactor;   // Width of stern wake
    const bowRadius = 25 * worldToTextureScale * speedFactor;    // Bow wave radius
    const armLength = 60 * worldToTextureScale * speedFactor;    // V-arm length
    const armWidth = 15 * worldToTextureScale * speedFactor;     // V-arm width

    // Create the wake stamp graphics
    const stamp = new Graphics();
    stamp.x = texturePos.x;
    stamp.y = texturePos.y;
    stamp.rotation = angle;

    // Wake intensity based on speed (full alpha for visibility)
    const wakeAlpha = Math.min(0.9, 0.5 + speedFactor * 0.3);

    // 1. Central stern wake - elongated ellipse behind the boat
    stamp.ellipse(-sternLength * 0.6, 0, sternLength, sternWidth);
    stamp.fill({ color: 0xFFFFFF, alpha: wakeAlpha });

    // 2. V-shaped wake arms - two diagonal lines spreading backward
    const vAngle = Math.PI / 6; // 30 degrees spread
    
    // Left arm
    stamp.moveTo(-10, 0);
    stamp.lineTo(-armLength * Math.cos(vAngle), -armLength * Math.sin(vAngle));
    stamp.lineTo(-armLength * Math.cos(vAngle) - armWidth, -armLength * Math.sin(vAngle) - armWidth * 0.5);
    stamp.lineTo(-10 - armWidth * 0.5, -armWidth * 0.3);
    stamp.closePath();
    stamp.fill({ color: 0xFFFFFF, alpha: wakeAlpha * 0.7 });

    // Right arm
    stamp.moveTo(-10, 0);
    stamp.lineTo(-armLength * Math.cos(vAngle), armLength * Math.sin(vAngle));
    stamp.lineTo(-armLength * Math.cos(vAngle) - armWidth, armLength * Math.sin(vAngle) + armWidth * 0.5);
    stamp.lineTo(-10 - armWidth * 0.5, armWidth * 0.3);
    stamp.closePath();
    stamp.fill({ color: 0xFFFFFF, alpha: wakeAlpha * 0.7 });

    // 3. Bow wave - circle at the front of the boat
    stamp.circle(bowRadius * 0.8, 0, bowRadius);
    stamp.fill({ color: 0xFFFFFF, alpha: wakeAlpha * 0.8 });

    return stamp;
  }

  /**
   * Converts world coordinates to wake texture coordinates.
   *
   * The wake texture covers the same world area as the window (WINDOW_TILES × WORLD_TILE_SIZE).
   * The texture is WAKE_RT_SIZE × WAKE_RT_SIZE pixels.
   *
   * @param worldPos - Position in world coordinates
   * @returns Position in wake texture coordinates (0 to WAKE_RT_SIZE)
   */
  private worldToWakeTextureCoords(worldPos: Vec2): Vec2 {
    // Calculate the position relative to the window origin
    const relativeX = worldPos.x - this._originWorld.x;
    const relativeY = worldPos.y - this._originWorld.y;

    // Convert to texture coordinates
    // World size maps to WAKE_RT_SIZE pixels
    const scaleX = WAKE_RT_SIZE / this._worldSize;
    const scaleY = WAKE_RT_SIZE / this._worldSize;

    return {
      x: relativeX * scaleX,
      y: relativeY * scaleY,
    };
  }
}
