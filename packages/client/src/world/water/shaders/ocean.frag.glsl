// Water shader adapted for PixiJS v8
// Using GLSL 300 ES syntax (PixiJS v8 converts internally)

precision highp float;

// Pixi provides these
in vec2 vTextureCoord;
in vec2 vMaskCoord;
in vec2 vFilterCoord;
uniform sampler2D uTexture;

// Output color (GLSL 300 ES)
out vec4 finalColor;

// PixiJS filter uniforms (for calculating correct UVs)
uniform vec4 uOutputFrame;  // x, y, width, height of the filter's output frame

// Custom texture uniforms
uniform sampler2D uMask;
uniform sampler2D uMaskBlur;
uniform sampler2D uWake;
uniform sampler2D uCaustic;

// Custom value uniforms
uniform float uTime;
uniform int uDebugMode;
uniform vec2 uFilterSize;
uniform vec2 uWakeTexelSize;  // 1.0 / wake texture size
uniform float uWindowSize;    // World size in world units
uniform float uFilterResolution; // Filter resolution (e.g., 0.125)
uniform vec2 uOriginWorld;    // Mask texture origin in world coordinates
uniform vec2 uCameraOffset;   // Camera pan offset in screen pixels
uniform vec2 uShipWorld;      // Ship position in world coordinates
uniform float uShipHeading;   // Ship heading in radians
uniform vec2 uScreenSize;     // Logical screen dimensions in CSS pixels
uniform vec2 uCenterWorld;    // World coordinate at screen center (updated every frame)
uniform float uZoom;          // Camera zoom level (1.0 = normal, <1 = zoomed out)
uniform float uResolution;    // Device pixel ratio (render pixels per CSS pixel)

// ------------------------------------------------------------
// Small 2D value-noise (for caustic UV distortion)
// ------------------------------------------------------------
float hash21(vec2 p) {
    return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123);
}

float noise2D(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    float a = hash21(i);
    float b = hash21(i + vec2(1.0, 0.0));
    float c = hash21(i + vec2(0.0, 1.0));
    float d = hash21(i + vec2(1.0, 1.0));
    vec2 u = f * f * (3.0 - 2.0 * f);
    return mix(a, b, u.x) + (c - a) * u.y * (1.0 - u.x) + (d - b) * u.x * u.y;
}


// ------------------------------------------------------------
// Float-based hash RNG (replaces uint version for WebGL compatibility)
// ------------------------------------------------------------
float hash2D(vec2 p) {
    vec3 p3 = fract(vec3(p.xyx) * vec3(0.1031, 0.1030, 0.0973));
    p3 += dot(p3, p3.yzx + 33.33);
    return fract((p3.x + p3.y) * p3.z);
}

float rand01(vec2 cell, float tick) {
    return hash2D(cell + vec2(tick, tick * 131.0));
}

void main() {
    // PixiJS filters render only the VISIBLE portion of the object to a texture.
    // gl_FragCoord gives us the actual screen pixel position.
    //
    // To calculate world position, we need to account for the camera transform:
    // - uCenterWorld is the world coordinate at screen center (updated every frame)
    // - The world is rotated by -heading around the ship position
    // - The world is scaled by zoom (smaller zoom = more world visible)
    // - gl_FragCoord at screen center corresponds to uCenterWorld
    //
    // World position calculation:
    // 1. screenOffset = gl_FragCoord.xy - screenCenter  (offset from screen center in pixels)
    // 2. worldOffset = rotate(+heading) * (screenOffset / zoom)  (convert to world offset)
    // 3. worldPos = centerWorld + worldOffset
    
    // Calculate screen offset from center (in CSS pixels)
    // gl_FragCoord is in render pixels, so we need to convert to CSS pixels
    // by dividing by the device pixel ratio (uResolution)
    vec2 renderCenter = uScreenSize * uResolution * 0.5;
    vec2 renderOffset = gl_FragCoord.xy - renderCenter;
    vec2 screenOffset = renderOffset / uResolution;
    
    // Flip Y because gl_FragCoord has Y=0 at bottom, but our world has Y increasing downward
    screenOffset.y = -screenOffset.y;
    
    // Convert screen offset to world offset (accounting for zoom)
    // When zoomed out (zoom < 1), each screen pixel covers more world units
    vec2 worldOffsetUnrotated = screenOffset / uZoom;
    
    // Rotate by ship heading to get world offset
    // The camera rotates world by -heading, so we rotate back by +heading
    float cosH = cos(uShipHeading);
    float sinH = sin(uShipHeading);
    vec2 worldOffset = vec2(
        worldOffsetUnrotated.x * cosH - worldOffsetUnrotated.y * sinH,
        worldOffsetUnrotated.x * sinH + worldOffsetUnrotated.y * cosH
    );
    
    // Calculate world position: camera center + rotated offset
    vec2 worldPos = uCenterWorld + worldOffset;

    // ------------------------------------------------------------
    // Calculate mask UV from world position
    // The mask texture covers the area from originWorld to originWorld + windowSize
    // ------------------------------------------------------------
    vec2 maskUV = (worldPos - uOriginWorld) / uWindowSize;

    // ------------------------------------------------------------
    // Inputs - sample mask textures using calculated maskUV
    // ------------------------------------------------------------
    float maskV = texture(uMask, maskUV).r;      // Water=1, Land=0 (binary-ish)
    float blurV = texture(uMaskBlur, maskUV).r;  // Water~1, Land~0 (blurred falloff near shore)
    float wakeV = texture(uWake, maskUV).a;      // Wake intensity stored in ALPHA

    // DEBUG: Force waterMask to 1.0 to see if effects render
    // The mask texture might not be binding correctly
    float waterMaskHard = step(0.5, maskV);              // crisp 0/1
    float waterMaskSoft = smoothstep(0.05, 0.25, blurV); // feather near shore
    // Temporarily force waterMask to 1.0 to debug - the mask values might be inverted or wrong
    float waterMask     = 1.0; // waterMaskHard * waterMaskSoft;

    // ------------------------------------------------------------
    // LAYER 2.5: Wake-driven flow/normal proxy
    // ------------------------------------------------------------
    vec2 wakeTexel = uWakeTexelSize;
    float wC = texture(uWake, maskUV).a;
    float wR = texture(uWake, maskUV + vec2(wakeTexel.x, 0.0)).a;
    float wU = texture(uWake, maskUV + vec2(0.0, wakeTexel.y)).a;
    vec2  wakeGrad    = vec2(wR - wC, wU - wC);
    float wakeGradMag = clamp(length(wakeGrad) * 8.0, 0.0, 1.0);
    vec2  wakeFlow    = wakeGrad * 0.015;
    wakeFlow    *= waterMask;
    wakeGradMag *= waterMask;

    // ------------------------------------------------------------
    // Base ocean colors
    // ------------------------------------------------------------
    vec3 deep    = vec3(0.02, 0.08, 0.16);
    vec3 shallow = vec3(0.04, 0.22, 0.35);

    // Shallow->Deep gradient driven by blurV
    float depthFactor = smoothstep(0.68, 0.90, blurV);
    float shallowN    = 1.0 - depthFactor;
    vec3 col = mix(shallow, deep, depthFactor) * waterMask;


    // ------------------------------------------------------------
    // LAYER 2: CAUSTICS (tile texture + distortion)
    // ------------------------------------------------------------
    const float CAUSTIC_SCALE    = 3.0;
    const float CAUSTIC_Y_SQUASH = 1.0;
    const float DISTORT_SCALE    = 3.5;
    const float DISTORT_STRENGTH = 0.020;
    const float CAUSTIC_INTENSITY = 0.90;

    float caRaw = 0.0;
    float caAlpha = 0.0;
    float caMaskRidge = 0.0;
    float caMaskBroad = 0.0;

    {
        // Use world position for stable distortion noise
        vec2 uvCaBase = worldPos / uWindowSize + wakeFlow;

        // Use absolute world position for stable caustics
        // The caustic pattern should be fixed in world space, not relative to the window
        const float CAUSTIC_WORLD_PIXEL_SIZE = 512.0;  // Larger = bigger caustic pattern
        const float QUANTIZE_SIZE = 16.0;  // Pixelation size in world units (larger = more pixelated)
        
        // Quantize world position for pixelated look
        vec2 quantizedWorldPos = floor(worldPos / QUANTIZE_SIZE) * QUANTIZE_SIZE;
        
        // Calculate world-space UV for caustics using quantized position
        vec2 uvCa = quantizedWorldPos / CAUSTIC_WORLD_PIXEL_SIZE;
        uvCa += wakeFlow;

        // Apply optional "angle" squash
        vec2 uvCaSq = vec2(uvCa.x, uvCa.y * CAUSTIC_Y_SQUASH);

        // Rotations (anti-tiling)
        float ang1 = 0.35;
        float ang2 = -0.62;
        mat2 R1 = mat2(cos(ang1), -sin(ang1), sin(ang1), cos(ang1));
        mat2 R2 = mat2(cos(ang2), -sin(ang2), sin(ang2), cos(ang2));

        // Distortion
        float n1 = noise2D(uvCaBase * DISTORT_SCALE + vec2( uTime * 0.07, -uTime * 0.05));
        float n2 = noise2D(uvCaBase * (DISTORT_SCALE * 1.7) + vec2(-uTime * 0.04,  uTime * 0.06));
        vec2 distort = (vec2(n1, n2) - 0.5) * DISTORT_STRENGTH;

        // Two samples at different scales/speeds
        // Note: uvCaSq is already in caustic tile space, so we don't multiply by CAUSTIC_SCALE again
        float CAUSTIC_SCALE2 = 1.37;  // Second layer is 1.37x the first
        vec2 caUV1 = fract((R1 * uvCaSq) + distort + vec2( 0.02 * uTime,  0.01 * uTime));
        vec2 caUV2 = fract((R2 * (uvCaSq * CAUSTIC_SCALE2)) + distort + vec2(-0.01 * uTime,  0.02 * uTime));

        float ca1 = texture(uCaustic, caUV1).r;
        float ca2 = texture(uCaustic, caUV2).r;
        float ca = max(ca1, ca2);
        caRaw = ca;

        // Shape/threshold
        float CA_SHAPE_LO = 0.05;
        float CA_SHAPE_HI = 0.60;
        ca = smoothstep(CA_SHAPE_LO, CA_SHAPE_HI, ca);

        // Mild gamma lift
        ca = pow(clamp(ca, 0.0, 1.0), 0.85);

        // Shallow fade
        float CA_DEEP_MIN    = 0.16;
        float CA_SHALLOW_POW = 1.20;
        float caFade = mix(CA_DEEP_MIN, 1.0, pow(clamp(shallowN, 0.0, 1.0), CA_SHALLOW_POW));

        // Ridge mask for spec
        float caRidge = pow(clamp(ca, 0.0, 1.0), 3.0);
        caMaskBroad = ca * caFade * waterMask;
        caMaskRidge = caRidge * caFade * waterMask;
        caAlpha = caMaskBroad * CAUSTIC_INTENSITY;

        // Apply caustics
        vec3 caColor = vec3(0.12, 0.38, 0.48);
        col += caColor * caAlpha;
    }


    // ------------------------------------------------------------
    // LAYER 3: SPECULAR (caustic-pattern-locked + flicker)
    // ------------------------------------------------------------
    const float SPEC_WORLD_PIXEL_SIZE = 64.0;
    const float SPEC_INTENSITY      = 0.22;
    const float SPEC_FLICKER_THRESH = 0.9;
    const float SPEC_FLICKER_RATE   = 12.0;

    float specRand  = 0.0;
    float specFlick = 0.0;
    float specFinal = 0.0;

    vec2 cell = floor(worldPos / SPEC_WORLD_PIXEL_SIZE);
    float tick = mod(floor(uTime * SPEC_FLICKER_RATE), 65536.0);
    specRand  = rand01(cell, tick);
    specFlick = smoothstep(SPEC_FLICKER_THRESH, 1.0, specRand);
    specFinal = caMaskRidge * specFlick;

    vec3 specColor = vec3(0.90, 0.96, 1.0);
    col += specColor * (specFinal * SPEC_INTENSITY);

    // ------------------------------------------------------------
    // WHOLE-OCEAN MOTION (cheap shimmer)
    // ------------------------------------------------------------
    // Use world position for stable shimmer pattern
    vec2 shimmerUV = worldPos / 200.0; // Scale world position for shimmer
    float waves = sin(shimmerUV.x * 40.0 + uTime * 0.5) * sin(shimmerUV.y * 30.0 - uTime * 0.3);
    col += (waves * 0.015) * waterMask;

    // ------------------------------------------------------------
    // Wake sparkle highlight (subtle)
    // ------------------------------------------------------------
    float sparkle = pow(wakeGradMag, 2.0) * 0.12;
    vec3  sparkleColor = vec3(0.25, 0.45, 0.50);
    col += sparkleColor * sparkle * shallowN;

    // ------------------------------------------------------------
    // Shoreline foam (simplified - no derivatives)
    // ------------------------------------------------------------
    float a0 = 0.40, a1 = 0.48;
    float b0 = 0.52, b1 = 0.60;
    float shoreFoam =
        smoothstep(a0, a1, blurV) *
        (1.0 - smoothstep(b0, b1, blurV));

    // Foam animation - use world position for stable pattern
    shoreFoam = pow(shoreFoam, 1.4);
    vec2 foamUV = worldPos / 150.0; // Scale world position for foam animation
    float breakup =
        0.5 + 0.5 *
        sin(foamUV.x * 60.0 + uTime * 0.9) *
        sin(foamUV.y * 45.0 - uTime * 0.7);
    shoreFoam *= 0.70 + 0.30 * breakup;
    float tide = 0.85 + 0.15 * sin(uTime * 0.4);
    shoreFoam *= tide;

    const float FOAM_BOOST = 2.0;
    shoreFoam = clamp(shoreFoam * FOAM_BOOST, 0.0, 1.0);
    shoreFoam *= waterMask;

    // Wake influence
    float wake = smoothstep(0.05, 0.25, wakeV);
    float wakeFoam = wake * 0.9;
    wakeFoam *= waterMask;
    col += (wake * 0.05) * waterMask;

    float foam = clamp(shoreFoam + wakeFoam, 0.0, 1.0);

    // Foam tint
    vec3 foamColor = vec3(0.92, 0.96, 1.0);
    col = mix(col, foamColor, foam * 0.6);
    col += foamColor * (foam * 0.05);


    // ------------------------------------------------------------
    // DEBUG / OUTPUT MODES (uDebugMode)
    // ------------------------------------------------------------
    if (uDebugMode == 1) { finalColor = vec4(vec3(maskV), 1.0); return; }
    if (uDebugMode == 2) { finalColor = vec4(vec3(blurV), 1.0); return; }
    if (uDebugMode == 3) { finalColor = vec4(vec3(waterMask), 1.0); return; }
    if (uDebugMode == 4) { finalColor = vec4(vec3(wakeV), 1.0); return; }
    if (uDebugMode == 5) { finalColor = vec4(vec3(caRaw), 1.0); return; }
    if (uDebugMode == 6) { finalColor = vec4(vec3(caAlpha), 1.0); return; }
    if (uDebugMode == 7) { finalColor = vec4(vec3(foam), 1.0); return; }
    if (uDebugMode == 8) { finalColor = vec4(vec3(wakeGradMag), 1.0); return; }
    if (uDebugMode == 9) {
        vec2 vf = clamp(wakeFlow / 0.03, -1.0, 1.0);
        finalColor = vec4(vf * 0.5 + 0.5, 0.0, 1.0);
        return;
    }
    if (uDebugMode == 10) { finalColor = vec4(vec3(caMaskRidge), 1.0); return; }
    if (uDebugMode == 11) { finalColor = vec4(vec3(specRand), 1.0); return; }
    if (uDebugMode == 12) { finalColor = vec4(vec3(specFlick), 1.0); return; }
    if (uDebugMode == 13) { finalColor = vec4(vec3(specFinal), 1.0); return; }
    if (uDebugMode == 14) { finalColor = vec4(maskUV.x, maskUV.y, 0.0, 1.0); return; }
    if (uDebugMode == 15) { finalColor = vec4(vTextureCoord.x, vTextureCoord.y, 0.0, 1.0); return; }
    if (uDebugMode == 16) { 
        vec2 normWorldPos = worldPos / uWindowSize;
        finalColor = vec4(normWorldPos.x, normWorldPos.y, 0.0, 1.0); 
        return; 
    }
    if (uDebugMode == 17) { finalColor = vec4(texture(uMask, maskUV).rgb, 1.0); return; }
    if (uDebugMode == 18) { finalColor = vec4(texture(uMaskBlur, maskUV).rgb, 1.0); return; }
    if (uDebugMode == 19) { finalColor = vec4(texture(uMask, vTextureCoord).rgb, 1.0); return; }
    if (uDebugMode == 20) { finalColor = vec4(vMaskCoord.x, vTextureCoord.x, 0.0, 1.0); return; }
    if (uDebugMode == 21) {
        vec2 fragUV = gl_FragCoord.xy / uFilterSize;
        finalColor = vec4(fragUV.x, fragUV.y, 0.0, 1.0);
        return;
    }
    if (uDebugMode == 22) {
        vec2 fragUV = gl_FragCoord.xy / uFilterSize;
        finalColor = vec4(texture(uMask, fragUV).rgb, 1.0);
        return;
    }
    if (uDebugMode == 99) { finalColor = vec4(1.0, 0.0, 1.0, 1.0); return; }

    // ------------------------------------------------------------
    // FINAL OUTPUT
    // ------------------------------------------------------------
    // Output water color with alpha based on water mask
    // Land areas are transparent so the terrain renderer shows through
    // DEBUG: Force alpha to 1.0 to see shader effects
    finalColor = vec4(col, 1.0);
}
