import { Filter, GlProgram, Texture, TextureSource } from 'pixi.js';

/**
 * Fragment shader that fades terrain alpha based on the blurred water mask.
 * Where blurV is high (deep water), terrain becomes transparent.
 * Where blurV is low (land), terrain is fully opaque.
 * Also renders shoreline foam ON TOP of terrain so it's visible.
 */
const frag = `
precision highp float;

in vec2 vTextureCoord;
uniform sampler2D uTexture;

// Blurred mask texture (water=1, land=0, with smooth gradient at edges)
uniform sampler2D uMaskBlur;

// World-space uniforms for mask texture sampling
uniform vec2 uOriginWorld;    // Mask texture origin in world coordinates
uniform float uWindowSize;    // World size covered by mask texture
uniform vec2 uCenterWorld;    // World coordinate at screen center
uniform float uShipHeading;   // Ship heading in radians
uniform float uZoom;          // Camera zoom level
uniform vec2 uScreenSize;     // Viewport size
uniform float uResolution;    // Device pixel ratio
uniform float uTime;          // Animation time for foam

out vec4 finalColor;

void main() {
    // Sample the original terrain texture
    vec4 texColor = texture(uTexture, vTextureCoord);
    
    // Calculate world position from screen position (same as water shader)
    vec2 renderCenter = uScreenSize * uResolution * 0.5;
    vec2 renderOffset = gl_FragCoord.xy - renderCenter;
    vec2 screenOffset = renderOffset / uResolution;
    screenOffset.y = -screenOffset.y;  // Flip Y
    
    // Convert screen offset to world offset (accounting for zoom)
    vec2 worldOffsetUnrotated = screenOffset / uZoom;
    
    // Rotate by ship heading
    float cosH = cos(uShipHeading);
    float sinH = sin(uShipHeading);
    vec2 worldOffset = vec2(
        worldOffsetUnrotated.x * cosH - worldOffsetUnrotated.y * sinH,
        worldOffsetUnrotated.x * sinH + worldOffsetUnrotated.y * cosH
    );
    
    // World position for mask texture sampling
    vec2 worldPos = uCenterWorld + worldOffset;
    vec2 maskUV = (worldPos - uOriginWorld) / uWindowSize;
    
    // Sample the blurred mask
    float blurV = texture(uMaskBlur, maskUV).r;
    
    // Terrain alpha: fully opaque where blurV is low (land), fade out where blurV is high (water)
    // Use smoothstep for a nice gradient at the shoreline
    float terrainAlpha = 1.0 - smoothstep(0.15, 0.45, blurV);
    
    // ------------------------------------------------------------
    // Shoreline foam - rendered ON TOP of terrain
    // Same calculation as water shader but applied over terrain
    // ------------------------------------------------------------
    vec2 worldUV = worldPos / uWindowSize;
    
    // Band-pass for foam (blurV 0.10-0.55 range)
    float foamStart = smoothstep(0.10, 0.25, blurV);  // Fade in from shore
    float foamEnd   = smoothstep(0.55, 0.35, blurV);  // Fade out toward deep
    float shoreFoam = foamStart * foamEnd;
    
    // Foam animation
    shoreFoam = pow(shoreFoam, 1.2);  // Softer falloff
    float breakup =
        0.5 + 0.5 *
        sin(worldUV.x * 60.0 + uTime * 0.9) *
        sin(worldUV.y * 45.0 - uTime * 0.7);
    shoreFoam *= 0.60 + 0.40 * breakup;
    float tide = 0.85 + 0.15 * sin(uTime * 0.4);
    shoreFoam *= tide;
    
    const float FOAM_BOOST = 1.5;
    shoreFoam = clamp(shoreFoam * FOAM_BOOST, 0.0, 1.0);
    
    // Foam color
    vec3 foamColor = vec3(0.92, 0.96, 1.0);
    
    // Start with terrain color
    vec3 resultColor = texColor.rgb;
    
    // Blend foam over terrain where terrain is visible
    // Only show foam where terrain has some alpha (near shoreline)
    float foamOverTerrain = shoreFoam * (1.0 - terrainAlpha) * 0.8;  // Foam shows where terrain fades
    resultColor = mix(resultColor, foamColor, foamOverTerrain);
    
    // Apply the mask to the terrain
    finalColor = vec4(resultColor, texColor.a * terrainAlpha);
}
`;

const vert = `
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
`;

/**
 * TerrainMaskFilter - Fades terrain edges using the blurred water mask.
 * Creates smooth shoreline transitions instead of blocky tile edges.
 */
export class TerrainMaskFilter {
  readonly filter: Filter;
  
  /** Fallback 1x1 white texture for null mask */
  private readonly fallbackWhiteTexture: Texture;

  constructor() {
    // Create fallback texture
    const buffer = new Uint8Array([255, 255, 255, 255]);
    const source = new TextureSource({
      resource: buffer,
      width: 1,
      height: 1,
      format: 'rgba8unorm',
    });
    this.fallbackWhiteTexture = new Texture({ source });

    this.filter = new Filter({
      glProgram: GlProgram.from({
        vertex: vert,
        fragment: frag,
      }),
      resources: {
        uMaskBlur: this.fallbackWhiteTexture.source,
        terrainUniforms: {
          uOriginWorld: { value: new Float32Array([0, 0]), type: 'vec2<f32>' },
          uWindowSize: { value: 8192, type: 'f32' },
          uCenterWorld: { value: new Float32Array([0, 0]), type: 'vec2<f32>' },
          uShipHeading: { value: 0, type: 'f32' },
          uZoom: { value: 1.0, type: 'f32' },
          uScreenSize: { value: new Float32Array([1920, 1080]), type: 'vec2<f32>' },
          uResolution: { value: 1.0, type: 'f32' },
          uTime: { value: 0, type: 'f32' },
        },
      },
    });

    // Match the water shader's resolution for consistency
    this.filter.resolution = 1.0;  // Terrain needs full resolution
    this.filter.padding = 0;
  }

  /**
   * Update the blurred mask texture
   */
  setMaskBlurTexture(texture: Texture | null): void {
    this.filter.resources.uMaskBlur = texture?.source ?? this.fallbackWhiteTexture.source;
  }

  /**
   * Update animation time for foam effects
   */
  setTime(time: number): void {
    const uniforms = this.filter.resources.terrainUniforms.uniforms;
    uniforms.uTime = time;
  }

  /**
   * Update sliding window origin and size uniforms
   */
  setWindow(originX: number, originY: number, size: number): void {
    const uniforms = this.filter.resources.terrainUniforms.uniforms;
    uniforms.uOriginWorld[0] = originX;
    uniforms.uOriginWorld[1] = originY;
    uniforms.uWindowSize = size;
  }

  /**
   * Update screen size for correct pixel-to-world ratio calculation
   */
  setScreenSize(width: number, height: number, resolution: number = 1): void {
    const uniforms = this.filter.resources.terrainUniforms.uniforms;
    uniforms.uScreenSize[0] = width;
    uniforms.uScreenSize[1] = height;
    uniforms.uResolution = resolution;
  }

  /**
   * Update the world coordinate at screen center
   */
  setCenterWorld(centerX: number, centerY: number): void {
    const uniforms = this.filter.resources.terrainUniforms.uniforms;
    uniforms.uCenterWorld[0] = centerX;
    uniforms.uCenterWorld[1] = centerY;
  }

  /**
   * Update the camera zoom level
   */
  setZoom(zoom: number): void {
    const uniforms = this.filter.resources.terrainUniforms.uniforms;
    uniforms.uZoom = zoom;
  }

  /**
   * Update ship heading for world-space UV calculation
   */
  setShipHeading(heading: number): void {
    const uniforms = this.filter.resources.terrainUniforms.uniforms;
    uniforms.uShipHeading = heading;
  }

  /**
   * Clean up resources
   */
  destroy(): void {
    this.filter.destroy();
    this.fallbackWhiteTexture.destroy();
  }
}
