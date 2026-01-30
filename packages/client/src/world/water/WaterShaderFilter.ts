import { Filter, GlProgram, Texture, TextureSource } from 'pixi.js';
import type { Vec2 } from '@plunder-pals/shared';
import frag from './shaders/ocean.frag.glsl?raw';

// Vertex shader for PixiJS v8 filter
// We need to calculate mask UVs that align with the world coordinates.
// 
// Key insight: When filter resolution is reduced (e.g., 0.125), the filter
// renders to a smaller texture (1024x1024 instead of 8192x8192). However,
// aPosition is still 0-1 across the filter's geometry.
//
// The mask texture is 1024x1024 and covers the same world area as the ocean quad.
// So aPosition (0-1) should map directly to mask UVs (0-1).
//
// But PixiJS v8 filters have a quirk: when resolution < 1, the uOutputFrame
// still contains the original frame size, but the actual render happens at
// reduced resolution. We need to use gl_FragCoord in the fragment shader
// to get the actual pixel position and calculate UVs from that.
const vert = `
in vec2 aPosition;
out vec2 vTextureCoord;
out vec2 vMaskCoord;
out vec2 vFilterCoord;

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
  // aPosition is 0-1 across the filter's quad geometry
  // This should map directly to mask UVs since both cover the same world area
  vMaskCoord = aPosition;
  // Also pass the filter coordinate for debugging
  vFilterCoord = aPosition;
}
`;

/**
 * Configuration options for WaterShaderFilter
 */
export interface WaterShaderFilterOptions {
  /** Tileable caustic texture for underwater light patterns */
  causticTexture: Texture;
  /** Debug visualization mode (0 = normal, 1-15 = debug outputs) */
  debugMode?: number;
}

/**
 * WaterShaderFilter - PixiJS v8 Filter wrapper for the ocean water shader.
 * 
 * Applies animated caustics, shoreline foam, wake effects, and specular highlights.
 */
export class WaterShaderFilter {
  /** The underlying PixiJS Filter instance */
  readonly filter: Filter;

  /** Fallback 1x1 white texture for null mask/maskBlur (all water) */
  private readonly fallbackWhiteTexture: Texture;

  /** Fallback 1x1 transparent texture for null wake (no disturbance) */
  private readonly fallbackTransparentTexture: Texture;

  constructor(options: WaterShaderFilterOptions) {
    // Create fallback textures for null handling
    this.fallbackWhiteTexture = this.createFallbackTexture(255, 255, 255, 255);
    this.fallbackTransparentTexture = this.createFallbackTexture(0, 0, 0, 0);

    const debugMode = options.debugMode ?? 0;
    // Use debug mode 1 to see mask texture for alignment testing
    const actualDebugMode = debugMode;
    console.log('🌊 WaterShaderFilter: Creating filter with debugMode:', actualDebugMode, '(0=normal, 1=mask)');

    // Create the PixiJS v8 Filter with GlProgram
    this.filter = new Filter({
      glProgram: GlProgram.from({
        vertex: vert,
        fragment: frag,
      }),
      resources: {
        // Texture resources - use TextureSource for PixiJS v8
        uMask: this.fallbackWhiteTexture.source,
        uMaskBlur: this.fallbackWhiteTexture.source,
        uWake: this.fallbackTransparentTexture.source,
        uCaustic: options.causticTexture.source,
        // Uniform values
        waterUniforms: {
          uTime: { value: 0, type: 'f32' },
          uDebugMode: { value: actualDebugMode, type: 'i32' },
          uFilterSize: { value: new Float32Array([1024, 1024]), type: 'vec2<f32>' },
          uWakeTexelSize: { value: new Float32Array([1.0 / 512, 1.0 / 512]), type: 'vec2<f32>' },
          uWindowSize: { value: 8192, type: 'f32' },
          uFilterResolution: { value: 0.125, type: 'f32' },
          uOriginWorld: { value: new Float32Array([0, 0]), type: 'vec2<f32>' },
          uCameraOffset: { value: new Float32Array([0, 0]), type: 'vec2<f32>' },
          uShipWorld: { value: new Float32Array([0, 0]), type: 'vec2<f32>' },
          uShipHeading: { value: 0, type: 'f32' },
          uScreenSize: { value: new Float32Array([1920, 1080]), type: 'vec2<f32>' },
          uCenterWorld: { value: new Float32Array([0, 0]), type: 'vec2<f32>' },
          uZoom: { value: 1.0, type: 'f32' },
          uResolution: { value: 1.0, type: 'f32' },
        },
      },
    });

    // Set filter resolution to 0.125 for large sprites (8192x8192)
    // This must be set before setWindow() is called to ensure correct filterSize calculation
    this.filter.resolution = 0.125;
    this.filter.padding = 0;

    console.log('🌊 WaterShaderFilter: Filter created successfully');
  }

  /**
   * Creates a 1x1 fallback texture with the specified RGBA values.
   */
  private createFallbackTexture(r: number, g: number, b: number, a: number): Texture {
    const buffer = new Uint8Array([r, g, b, a]);
    const source = new TextureSource({
      resource: buffer,
      width: 1,
      height: 1,
      format: 'rgba8unorm',
    });
    return new Texture({ source });
  }

  /**
   * Update animation time uniform.
   */
  setTime(time: number): void {
    this.filter.resources.waterUniforms.uniforms.uTime = time;
  }

  /**
   * Update sliding window origin and size uniforms.
   * Also updates the filter size for screen-space calculations.
   */
  setWindow(origin: Vec2, size: number): void {
    // Update filter size based on window size and filter resolution
    // The filter renders at reduced resolution (0.125), so adjust accordingly
    const filterRes = typeof this.filter.resolution === 'number' ? this.filter.resolution : 1;
    const filterSize = size * filterRes;
    const uniforms = this.filter.resources.waterUniforms.uniforms;
    
    // Log origin changes for debugging
    const prevOriginX = uniforms.uOriginWorld[0];
    const prevOriginY = uniforms.uOriginWorld[1];
    if (prevOriginX !== origin.x || prevOriginY !== origin.y) {
      console.log('🌊 WaterShaderFilter.setWindow: origin changed from', prevOriginX, prevOriginY, 'to', origin.x, origin.y);
    }
    
    uniforms.uFilterSize[0] = filterSize;
    uniforms.uFilterSize[1] = filterSize;
    uniforms.uWindowSize = size;
    uniforms.uFilterResolution = filterRes;
    uniforms.uOriginWorld[0] = origin.x;
    uniforms.uOriginWorld[1] = origin.y;
  }

  /**
   * Update camera offset for correct UV mapping when camera pans.
   * The offset is in world units (same as screen pixels when zoom=1.0).
   * 
   * @param offsetX - Camera X offset in world units
   * @param offsetY - Camera Y offset in world units
   * @param _windowSize - Window size (unused, kept for API compatibility)
   */
  setCameraOffset(offsetX: number, offsetY: number, _windowSize: number): void {
    const uniforms = this.filter.resources.waterUniforms.uniforms;
    // Store offset directly in world units
    uniforms.uCameraOffset[0] = offsetX;
    uniforms.uCameraOffset[1] = offsetY;
  }

  /**
   * Update screen size for correct pixel-to-world ratio calculation.
   * This is needed because PixiJS filters render only the visible portion,
   * and we need to know the screen dimensions to convert camera pan (in pixels)
   * to the shader's UV space.
   * 
   * @param width - Logical screen width in CSS pixels
   * @param height - Logical screen height in CSS pixels
   * @param resolution - Device pixel ratio (render pixels per CSS pixel)
   */
  setScreenSize(width: number, height: number, resolution: number = 1): void {
    const uniforms = this.filter.resources.waterUniforms.uniforms;
    uniforms.uScreenSize[0] = width;
    uniforms.uScreenSize[1] = height;
    uniforms.uResolution = resolution;
  }

  /**
   * Update the world coordinate at screen center.
   * This is computed from the ship pose and camera pan, and must be updated every frame
   * for smooth camera tracking.
   * 
   * @param centerX - World X coordinate at screen center
   * @param centerY - World Y coordinate at screen center
   */
  setCenterWorld(centerX: number, centerY: number): void {
    const uniforms = this.filter.resources.waterUniforms.uniforms;
    uniforms.uCenterWorld[0] = centerX;
    uniforms.uCenterWorld[1] = centerY;
  }

  /**
   * Update the camera zoom level.
   * This affects how screen pixels map to world units.
   * 
   * @param zoom - Zoom level (1.0 = normal, <1 = zoomed out, >1 = zoomed in)
   */
  setZoom(zoom: number): void {
    const uniforms = this.filter.resources.waterUniforms.uniforms;
    uniforms.uZoom = zoom;
  }

  /**
   * Update ship position and heading for world-space UV calculation.
   * 
   * @param shipX - Ship X position in world coordinates
   * @param shipY - Ship Y position in world coordinates
   * @param heading - Ship heading in radians
   */
  setShipPose(shipX: number, shipY: number, heading: number): void {
    const uniforms = this.filter.resources.waterUniforms.uniforms;
    uniforms.uShipWorld[0] = shipX;
    uniforms.uShipWorld[1] = shipY;
    uniforms.uShipHeading = heading;
  }

  /**
   * Update water field textures (mask, maskBlur, wake).
   */
  setTextures(
    mask: Texture | null,
    maskBlur: Texture | null,
    wake: Texture | null
  ): void {
    // Use texture source for binding - PixiJS v8 filters expect TextureSource
    const maskSource = mask?.source ?? this.fallbackWhiteTexture.source;
    const maskBlurSource = maskBlur?.source ?? this.fallbackWhiteTexture.source;
    const wakeSource = wake?.source ?? this.fallbackTransparentTexture.source;
    
    // Log texture info for debugging (only once per texture change)
    const currentMaskSource = this.filter.resources.uMask;
    if (mask && maskSource !== currentMaskSource) {
      console.log('🌊 WaterShaderFilter.setTextures: CHANGING mask texture');
      console.log('🌊   - Old source:', currentMaskSource);
      console.log('🌊   - New source:', maskSource);
      console.log('🌊   - New source size:', maskSource.width, 'x', maskSource.height);
      console.log('🌊   - New source resource type:', maskSource.resource?.constructor?.name);
    }
    
    // Update the texture sources
    this.filter.resources.uMask = maskSource;
    this.filter.resources.uMaskBlur = maskBlurSource;
    this.filter.resources.uWake = wakeSource;
    
    // Force the filter to recognize the texture change
    // This might be needed in PixiJS v8
    if (mask) {
      mask.source.update();
    }
    
    // Update wake texel size if wake texture is provided
    if (wake?.source) {
      const w = wake.source.width || 512;
      const h = wake.source.height || 512;
      const uniforms = this.filter.resources.waterUniforms.uniforms;
      uniforms.uWakeTexelSize[0] = 1.0 / w;
      uniforms.uWakeTexelSize[1] = 1.0 / h;
    }
  }

  /**
   * Set debug visualization mode.
   * 0 = normal, 1 = mask, 2 = maskBlur, 3 = waterMask, 4 = wake,
   * 5 = caustic raw, 6 = caustic alpha, 7 = foam, 8-13 = various debug
   */
  setDebugMode(mode: number): void {
    const clampedMode = Math.max(0, Math.min(99, Math.floor(mode)));
    this.filter.resources.waterUniforms.uniforms.uDebugMode = clampedMode;
  }

  /**
   * Update caustic texture.
   */
  setCausticTexture(texture: Texture): void {
    this.filter.resources.uCaustic = texture.source;
  }

  /**
   * Clean up resources.
   */
  destroy(): void {
    this.filter.destroy();
    this.fallbackWhiteTexture.destroy();
    this.fallbackTransparentTexture.destroy();
  }
}
