// Water shader adapted for PixiJS v8
// Based on original GLSL 450 implementation, converted to GLSL 300 ES
// Uses world-space UVs for mask textures, screen-space for visual effects

precision highp float;

// Pixi provides these
in vec2 vTextureCoord;
uniform sampler2D uTexture;

// Output color (GLSL 300 ES)
out vec4 finalColor;

// Custom texture uniforms
uniform sampler2D uMask;
uniform sampler2D uMaskBlur;
uniform sampler2D uWake;
uniform sampler2D uCaustic;
uniform sampler2D uCausticContract;  // Contracted caustic for bright highlights

// Custom value uniforms
uniform float uTime;
uniform int uDebugMode;
uniform vec2 uScreenSize;     // Viewport size
uniform vec2 uWakeTexelSize;  // 1.0 / wake texture size
uniform float uResolution;    // Device pixel ratio

// World-space uniforms for mask texture sampling
uniform vec2 uOriginWorld;    // Mask texture origin in world coordinates
uniform float uWindowSize;    // World size covered by mask texture
uniform vec2 uCenterWorld;    // World coordinate at screen center
uniform float uShipHeading;   // Ship heading in radians
uniform float uZoom;          // Camera zoom level

// Wake trail buffer - array of vec4(x, y, heading, age)
uniform int uWakeTrailCount;
uniform vec4 uWakeTrail[32];  // Max 32 trail points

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
// Float-based hash RNG (WebGL compatible replacement for uint hash)
// ------------------------------------------------------------
float hash2D(vec2 p) {
    vec3 p3 = fract(vec3(p.xyx) * vec3(0.1031, 0.1030, 0.0973));
    p3 += dot(p3, p3.yzx + 33.33);
    return fract((p3.x + p3.y) * p3.z);
}

float rand01(vec2 cell, float tick) {
    return hash2D(cell + vec2(tick, tick * 131.0));
}

// ------------------------------------------------------------
// Wake trail calculation - Kelvin wake pattern
// ------------------------------------------------------------
// Calculates wake intensity at a world position based on the trail buffer.
// Creates a V-shaped Kelvin wake pattern behind each trail point.
// Only draws wake when there's actual movement (points are separated).
float calculateWakeFromTrail(vec2 worldPos) {
    if (uWakeTrailCount < 2) return 0.0;  // Need at least 2 points to show movement
    
    float totalWake = 0.0;
    
    // Check if the trail shows actual movement (first and second-to-last points are separated)
    // We use a loop to find the last valid point since we can't index with uniform directly
    vec2 firstPos = uWakeTrail[0].xy;
    vec2 lastPos = firstPos;
    for (int j = 0; j < 32; j++) {
        if (j >= uWakeTrailCount) break;
        lastPos = uWakeTrail[j].xy;
    }
    float trailLength = length(lastPos - firstPos);
    
    // If trail is too short (ship barely moved), fade out the wake proportionally
    float trailFade = smoothstep(2.0, 10.0, trailLength);
    if (trailFade < 0.01) return 0.0;
    
    for (int i = 0; i < 32; i++) {
        if (i >= uWakeTrailCount) break;
        
        vec4 trailPoint = uWakeTrail[i];
        vec2 shipPos = trailPoint.xy;
        float shipHeading = trailPoint.z - 1.5708;  // Subtract 90 degrees (π/2) to align wake behind ship
        float age = trailPoint.w;  // 0 = newest, 1 = oldest
        
        // Vector from ship to current pixel
        vec2 toPixel = worldPos - shipPos;
        float dist = length(toPixel);
        
        // Skip if too far away (optimization)
        if (dist > 400.0) continue;
        
        // Transform to ship-local coordinates (heading = 0 means ship points right/+X)
        float cosH = cos(-shipHeading);
        float sinH = sin(-shipHeading);
        vec2 localPos = vec2(
            toPixel.x * cosH - toPixel.y * sinH,
            toPixel.x * sinH + toPixel.y * cosH
        );
        
        // Kelvin wake pattern: V-shape behind the ship
        // The wake spreads at approximately 19.5 degrees (Kelvin angle)
        float kelvinAngle = 0.34;  // ~19.5 degrees in radians
        
        // Only create wake BEHIND the ship (negative X in local space)
        if (localPos.x > 20.0) continue;
        
        // Distance behind the ship
        float behindDist = -localPos.x;
        
        // Calculate the expected Y position for the V-arms at this distance
        float expectedY = behindDist * tan(kelvinAngle);
        
        // Distance from the V-arm centerline
        float armDist = abs(abs(localPos.y) - expectedY);
        
        // Central wake (stern turbulence) - wider near the ship
        float centralWidth = 30.0 + behindDist * 0.1;
        float centralWake = smoothstep(centralWidth, 0.0, abs(localPos.y));
        centralWake *= smoothstep(300.0, 0.0, behindDist);  // Fade with distance
        
        // V-arm wake - thin lines spreading outward
        float armWidth = 15.0 + behindDist * 0.05;
        float armWake = smoothstep(armWidth, 0.0, armDist);
        armWake *= smoothstep(20.0, 50.0, behindDist);  // Start after some distance
        armWake *= smoothstep(350.0, 100.0, behindDist);  // Fade with distance
        
        // Bow wave - circular wave at the front
        float bowDist = length(localPos - vec2(40.0, 0.0));
        float bowWake = smoothstep(50.0, 20.0, bowDist);
        bowWake *= smoothstep(0.0, 30.0, localPos.x + 20.0);  // Only in front
        
        // Combine wake components
        float pointWake = max(centralWake, max(armWake * 0.6, bowWake * 0.8));
        
        // Fade based on age (older = less intense)
        float ageFade = 1.0 - age * 0.8;
        pointWake *= ageFade;
        
        // Accumulate (use max to avoid over-brightening)
        totalWake = max(totalWake, pointWake);
    }
    
    return clamp(totalWake * trailFade, 0.0, 1.0);
}

// ------------------------------------------------------------
// Wake wave disturbance - creates ripples parallel to ship velocity
// ------------------------------------------------------------
// Returns a UV offset that creates wave-like distortion in the wake area.
// Waves propagate in the direction the ship was moving.
vec2 calculateWakeWaveDisturbance(vec2 worldPos, float time) {
    if (uWakeTrailCount < 2) return vec2(0.0);
    
    vec2 totalDisturbance = vec2(0.0);
    float totalWeight = 0.0;
    
    for (int i = 0; i < 32; i++) {
        if (i >= uWakeTrailCount) break;
        
        vec4 trailPoint = uWakeTrail[i];
        vec2 shipPos = trailPoint.xy;
        float shipHeading = trailPoint.z - 1.5708;  // Align with wake direction
        float age = trailPoint.w;
        
        vec2 toPixel = worldPos - shipPos;
        float dist = length(toPixel);
        
        if (dist > 300.0) continue;
        
        // Transform to ship-local space
        float cosH = cos(-shipHeading);
        float sinH = sin(-shipHeading);
        vec2 localPos = vec2(
            toPixel.x * cosH - toPixel.y * sinH,
            toPixel.x * sinH + toPixel.y * cosH
        );
        
        // Only affect area behind ship
        if (localPos.x > 30.0) continue;
        
        float behindDist = -localPos.x;
        
        // Wake width expands with distance
        float wakeWidth = 40.0 + behindDist * 0.3;
        float lateralFade = smoothstep(wakeWidth, 0.0, abs(localPos.y));
        float distFade = smoothstep(250.0, 20.0, behindDist);
        float ageFade = 1.0 - age * 0.9;
        
        float weight = lateralFade * distFade * ageFade;
        if (weight < 0.01) continue;
        
        // Create waves that propagate outward from the ship's path
        // Wave frequency increases with distance (compressed waves)
        float waveFreq = 0.08 + behindDist * 0.0003;
        float wavePhase = behindDist * waveFreq + time * 2.5;  // Waves move away from ship (positive time)
        
        // Sine wave disturbance perpendicular to ship direction
        float wave = sin(wavePhase) * 0.5 + 0.5;
        wave = pow(wave, 1.5);  // Sharpen the wave peaks
        
        // Direction of disturbance: perpendicular to ship heading (creates ripple effect)
        vec2 waveDir = vec2(cos(shipHeading), sin(shipHeading));
        
        // Amplitude decreases with distance and age
        float amplitude = 0.015 * distFade * ageFade;
        
        totalDisturbance += waveDir * wave * amplitude * weight;
        totalWeight += weight;
    }
    
    if (totalWeight > 0.01) {
        return totalDisturbance / totalWeight;
    }
    return vec2(0.0);
}

void main() {
    // Calculate world position from screen position
    // This is needed because mask textures are in world-space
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
    
    // Screen-space UV for reference (0-1 across viewport)
    vec2 screenUV = gl_FragCoord.xy / (uScreenSize * uResolution);
    
    // Normalized world UV for visual effects (scales world position to 0-1 range)
    // This makes effects move with the world, not fixed to screen
    vec2 worldUV = worldPos / uWindowSize;

    // ------------------------------------------------------------
    // Inputs - sample mask textures using world-space maskUV
    // ------------------------------------------------------------
    float maskV = texture(uMask, maskUV).r;      // Water=1, Land=0 (binary-ish)
    float blurV = texture(uMaskBlur, maskUV).r;  // Water~1, Land~0 (blurred falloff near shore)
    // float wakeV = texture(uWake, maskUV).a;   // OLD texture-based wake - DISABLED
    
    // Calculate wake from trail buffer (new procedural approach)
    float trailWake = calculateWakeFromTrail(worldPos);
    
    // Use only trail wake (old texture wake disabled)
    float wakeV = trailWake;

    // Water masks (IMPORTANT: use these to keep effects off land)
    float waterMaskHard = step(0.5, maskV);              // crisp 0/1
    float waterMaskSoft = smoothstep(0.05, 0.25, blurV); // feather near shore
    float waterMask     = waterMaskHard * waterMaskSoft; // best of both worlds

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
    // Base ocean colors - more distinct shallow/deep difference
    // ------------------------------------------------------------
    vec3 deep    = vec3(0.22, 0.32, 0.38);   // Darker teal for deep water
    vec3 shallow = vec3(0.45, 0.58, 0.55);   // Noticeably lighter for shallows

    // Shallow->Deep gradient driven by blurV (wider range for more visible gradient)
    // blurV: 0 = land, 1 = deep water, values in between = near shore
    float depthFactor = smoothstep(0.3, 0.85, blurV);  // Wider range
    float shallowN    = 1.0 - depthFactor;
    vec3 col = mix(shallow, deep, depthFactor) * waterMask;

    // ------------------------------------------------------------
    // LAYER 2: CAUSTICS - subtle fine web pattern like reference
    // ------------------------------------------------------------
    const float CAUSTIC_SCALE    = 32.0;   // Higher = finer web pattern
    const float CAUSTIC_Y_SQUASH = 1.0;   // leave room for slight angle
    const float DISTORT_SCALE    = 3.5;   // Size of distortion waves
    const float DISTORT_STRENGTH = 0.035; // How much caustics wobble
    const float DISTORT_SPEED    = 0.12;  // Speed of distortion animation
    const float CAUSTIC_INTENSITY = 0.10;  // Much more subtle than before
    const float FADE_NOISE_SCALE = 1.5;   // Size of fade patches (larger = bigger patches)
    const float FADE_NOISE_INTENSITY = 0.8; // How much noise subtracts from alpha (0-1)
    const float CAUSTIC_SCROLL_SPEED = 0.025; // Speed of caustic texture scrolling (was 0.005-0.008)

    float caRaw = 0.0;
    float caAlpha = 0.0;
    float caMaskRidge = 0.0;
    float caMaskBroad = 0.0;

    {
        vec2 uvCaBase = worldUV + wakeFlow;

        // Quantized world UV (pixel snapping for retro look)
        // Use world position quantized to create stable pixelation
        const float WORLD_PIXEL_SIZE = 3.0;  // World units per "pixel"
        vec2 quantizedWorld = (floor(worldPos / WORLD_PIXEL_SIZE) + 0.5) * WORLD_PIXEL_SIZE;
        vec2 uvCa = quantizedWorld / uWindowSize;
        uvCa += wakeFlow;
        
        // Add wake wave disturbance - creates ripples parallel to ship velocity
        vec2 wakeWaveOffset = calculateWakeWaveDisturbance(worldPos, uTime);
        uvCa += wakeWaveOffset;

        // Apply optional "angle" squash
        vec2 uvCaSq = vec2(uvCa.x, uvCa.y * CAUSTIC_Y_SQUASH);

        // Rotations (anti-tiling)
        float ang1 = 0.35;
        float ang2 = -0.62;
        mat2 R1 = mat2(cos(ang1), -sin(ang1), sin(ang1), cos(ang1));
        mat2 R2 = mat2(cos(ang2), -sin(ang2), sin(ang2), cos(ang2));

        // Scrolling Perlin noise distortion (like video tutorial)
        float n1 = noise2D(uvCa * DISTORT_SCALE + vec2( uTime * DISTORT_SPEED, -uTime * DISTORT_SPEED * 0.7));
        float n2 = noise2D(uvCa * (DISTORT_SCALE * 1.5) + vec2(-uTime * DISTORT_SPEED * 0.8,  uTime * DISTORT_SPEED));
        vec2 distort = (vec2(n1, n2) - 0.5) * DISTORT_STRENGTH;

        // Two samples at different scales for fine web pattern
        float CAUSTIC_SCALE2 = CAUSTIC_SCALE * 1.37;
        vec2 caUV1 = fract((R1 * (uvCaSq * CAUSTIC_SCALE))  + distort + vec2( CAUSTIC_SCROLL_SPEED * uTime,  CAUSTIC_SCROLL_SPEED * 0.6 * uTime));
        vec2 caUV2 = fract((R2 * (uvCaSq * CAUSTIC_SCALE2)) + distort + vec2(-CAUSTIC_SCROLL_SPEED * 0.7 * uTime,  CAUSTIC_SCROLL_SPEED * uTime));

        // Sample main caustic texture
        float ca1 = texture(uCaustic, caUV1).r;
        float ca2 = texture(uCaustic, caUV2).r;
        float ca = max(ca1, ca2);
        caRaw = ca;

        // Sample contracted caustic texture (same UVs) for bright highlights
        float caContract1 = texture(uCausticContract, caUV1).r;
        float caContract2 = texture(uCausticContract, caUV2).r;
        float caContract = max(caContract1, caContract2);

        // Shape/threshold - tighter range for finer lines
        float CA_SHAPE_LO = 0.25;
        float CA_SHAPE_HI = 0.55;
        ca = smoothstep(CA_SHAPE_LO, CA_SHAPE_HI, ca);
        
        // Shape the contracted highlights (tighter threshold for sharper edges)
        float caContractShaped = smoothstep(0.3, 0.6, caContract);

        // Shallow fade
        float CA_DEEP_MIN    = 0.3;
        float CA_SHALLOW_POW = 1.0;
        float caFade = mix(CA_DEEP_MIN, 1.0, pow(clamp(shallowN, 0.0, 1.0), CA_SHALLOW_POW));

        // Ridge mask for spec
        float caRidge = pow(clamp(ca, 0.0, 1.0), 2.0);
        caMaskBroad = ca * caFade * waterMask;
        caMaskRidge = caRidge * caFade * waterMask;
        caAlpha = caMaskBroad * CAUSTIC_INTENSITY;
        
        // Random fade noise to break up uniformness (like video tutorial)
        // Subtract Perlin noise from alpha to create organic patches where caustics fade out
        float fadeNoise = noise2D(worldUV * FADE_NOISE_SCALE + vec2(uTime * 0.02, -uTime * 0.015));
        caAlpha = clamp(caAlpha - (fadeNoise * FADE_NOISE_INTENSITY * caAlpha), 0.0, 1.0);
        
        // Also apply fade to highlight alpha for consistency
        float highlightFade = clamp(1.0 - (fadeNoise * FADE_NOISE_INTENSITY), 0.0, 1.0);
        
        // WAKE BOOST: Increase caustic intensity within wake areas
        // The wake disturbs the water surface, making caustics more visible
        float wakeBoost = 1.0 + trailWake * 32.0;  // Up to 9x brighter in wake
        caAlpha *= wakeBoost;

        // Apply caustics - subtle light tint
        vec3 caColor = vec3(0.6, 0.7, 0.75);  // Light gray-blue tint
        vec3 causticLayer = caColor * caAlpha;
        
        // Apply contracted caustic highlights - bright white
        // Use lerp (mix) to blend: where contracted texture is bright, show highlight color
        const float HIGHLIGHT_INTENSITY = 0.6;  // How much the highlights show through
        float highlightAlpha = caContractShaped * caFade * waterMask * highlightFade * wakeBoost;
        vec3 highlightColor = vec3(0.765, 0.859, 0.922);//vec3(0.95, 0.98, 1.0);  // Almost white
        
        // Lerp between caustic layer and highlight color based on contracted texture
        vec3 blendedCaustics = mix(causticLayer, highlightColor, highlightAlpha * HIGHLIGHT_INTENSITY);
        col += blendedCaustics;
    }

    // ------------------------------------------------------------
    // LAYER 3: SPECULAR HIGHLIGHTS (tiny pixel sparkles like video)
    // Two scrolling Perlin noises in opposite directions, 
    // step function for hard edges, subtract smaller noise to break up,
    // masked by caustic alpha so sparkles only appear over caustics
    // ------------------------------------------------------------
    const float SPEC_NOISE_SCALE = 150.0;    // Very high for tiny features
    const float SPEC_SCROLL_SPEED = 0.3;     // Fast scrolling for dynamic sparkle
    const float SPEC_THRESHOLD = 0.92;       // Very high = very few sparkles pass through
    const float SPEC_BREAKUP_SCALE = 400.0;  // Very high for fine pixel-level breakup
    const float SPEC_BREAKUP_STRENGTH = 0.80; // Strong breakup to shatter blobs into pixels
    const float SPEC_INTENSITY = 0.95;       // Bright white sparkles

    float specFinal = 0.0;

    {
        // Pixelate to single pixels (2 world units per pixel for tiny sparkles)
        const float PIXEL_SIZE = 2.0;
        vec2 pixelatedWorld = (floor(worldPos / PIXEL_SIZE) + 0.5) * PIXEL_SIZE;
        vec2 pixelUV = pixelatedWorld / uWindowSize;
        
        // Two scrolling noises in OPPOSITE directions
        float noise1 = noise2D(pixelUV * SPEC_NOISE_SCALE + vec2(uTime * SPEC_SCROLL_SPEED, uTime * SPEC_SCROLL_SPEED * 0.7));
        float noise2 = noise2D(pixelUV * SPEC_NOISE_SCALE + vec2(-uTime * SPEC_SCROLL_SPEED * 0.8, -uTime * SPEC_SCROLL_SPEED));
        
        // Blend the two noises together (creates interference pattern)
        float blendedNoise = (noise1 + noise2) * 0.5;
        
        // Step function for hard edges (creates blob shapes)
        float specBlobs = step(SPEC_THRESHOLD, blendedNoise);
        
        // Subtract smaller noise to break up blobs into tiny sparkles
        float breakupNoise = noise2D(pixelUV * SPEC_BREAKUP_SCALE + vec2(uTime * 0.08, -uTime * 0.06));
        float specBroken = specBlobs - (breakupNoise * SPEC_BREAKUP_STRENGTH);
        specBroken = max(0.0, specBroken);  // Clamp to 0
        
        // Mask by caustic alpha - sparkles only appear over caustic pattern
        // Also boost sparkles in wake areas for more dynamic water disturbance
        float wakeSparkleBoost = 1.0 + trailWake * 5.0;  // Up to 6x more sparkles in wake
        specFinal = specBroken * caMaskBroad * waterMask * wakeSparkleBoost;
    }

    // Bright white sparkles
    vec3 specColor = vec3(1.0, 1.0, 1.0);
    col += specColor * (specFinal * SPEC_INTENSITY);

    // ------------------------------------------------------------
    // WHOLE-OCEAN MOTION (very subtle shimmer)
    // ------------------------------------------------------------
    float waves = sin(worldUV.x * 40.0 + uTime * 0.5) * sin(worldUV.y * 30.0 - uTime * 0.3);
    col += (waves * 0.008) * waterMask;  // Very subtle

    // ------------------------------------------------------------
    // Wake sparkle highlight (more visible)
    // ------------------------------------------------------------
    float sparkle = pow(wakeGradMag, 1.5) * 0.25;  // Stronger sparkle
    vec3  sparkleColor = vec3(0.5, 0.7, 0.75);     // Brighter color
    col += sparkleColor * sparkle * (0.5 + shallowN * 0.5);

    // ------------------------------------------------------------
    // Shoreline foam - wider, softer band near edges
    // ------------------------------------------------------------
    // Wider band-pass for more visible foam (blurV 0.15-0.5 range)
    float foamStart = smoothstep(0.10, 0.25, blurV);  // Fade in from shore
    float foamEnd   = smoothstep(0.55, 0.35, blurV);  // Fade out toward deep (reversed)
    float shoreFoam = foamStart * foamEnd;

    // Foam animation - uses worldUV so foam pattern moves with world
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
    shoreFoam *= waterMask;

    // ------------------------------------------------------------
    // Wake influence - creates foam and disturbance behind moving ships
    // ------------------------------------------------------------
    // Use trailWake for wake effects
    float wake = wakeV;  // Already 0-1 from calculateWakeFromTrail
    
    // Wake foam disabled - only caustic boost now
    float wakeFoam = 0.0;
    
    // Wake color glow disabled - only caustic boost now
    // col += wakeColor * wake * waterMask;

    float foam = clamp(shoreFoam + wakeFoam, 0.0, 1.0);

    // Foam tint
    vec3 foamColor = vec3(0.85, 0.9, 0.95);
    col = mix(col, foamColor, foam * 0.4);  // Subtle foam blend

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
    if (uDebugMode == 11) { finalColor = vec4(vec3(specFinal), 1.0); return; }
    if (uDebugMode == 12) { finalColor = vec4(vec3(caMaskBroad), 1.0); return; }
    if (uDebugMode == 13) { finalColor = vec4(vec3(specFinal), 1.0); return; }
    if (uDebugMode == 14) { finalColor = vec4(maskUV.x, maskUV.y, 0.0, 1.0); return; }
    if (uDebugMode == 15) { finalColor = vec4(vec3(trailWake), 1.0); return; }  // Trail wake debug
    if (uDebugMode == 16) {
        // Debug: show distance to first trail point (normalized to 0-1 over 500 units)
        if (uWakeTrailCount > 0) {
            float dist = length(worldPos - uWakeTrail[0].xy);
            float normalized = clamp(dist / 500.0, 0.0, 1.0);
            finalColor = vec4(normalized, 1.0 - normalized, 0.0, 1.0);  // Green = close, Red = far
        } else {
            finalColor = vec4(0.0, 0.0, 1.0, 1.0);  // Blue = no trail points
        }
        return;
    }
    if (uDebugMode == 99) { finalColor = vec4(1.0, 0.0, 1.0, 1.0); return; }

    // ------------------------------------------------------------
    // FINAL OUTPUT
    // ------------------------------------------------------------
    // Default preview composite with fake land color
    vec3 landPreview = vec3(0.55, 0.50, 0.38);
    vec3 preview = mix(landPreview, col, waterMask);
    finalColor = vec4(preview, 1.0);
}
