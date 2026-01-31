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
// Wake trail calculation - Curved wake pattern following ship path
// ------------------------------------------------------------
// Calculates wake intensity at a world position based on the trail buffer.
// Creates a wake pattern that follows the curved path of the ship.
// Uses segment-based approach to handle turns properly.
float calculateWakeFromTrail(vec2 worldPos) {
    if (uWakeTrailCount < 2) return 0.0;  // Need at least 2 points to show movement
    
    float totalWake = 0.0;
    
    // Check if the trail shows actual movement or rotation
    vec2 firstPos = uWakeTrail[0].xy;
    float firstHeading = uWakeTrail[0].z;
    vec2 lastPos = firstPos;
    float lastHeading = firstHeading;
    for (int j = 0; j < 32; j++) {
        if (j >= uWakeTrailCount) break;
        lastPos = uWakeTrail[j].xy;
        lastHeading = uWakeTrail[j].z;
    }
    float trailLength = length(lastPos - firstPos);
    
    // Also check for heading change (rotation without much translation)
    float headingDiff = abs(lastHeading - firstHeading);
    if (headingDiff > 3.14159) headingDiff = 6.28318 - headingDiff;
    float rotationAmount = headingDiff * 50.0;  // Scale rotation to be comparable to distance
    
    // Trail is active if there's movement OR rotation
    float trailActivity = max(trailLength, rotationAmount);
    float trailFade = smoothstep(2.0, 15.0, trailActivity);
    if (trailFade < 0.01) return 0.0;
    
    // Process each segment between consecutive trail points
    for (int i = 0; i < 31; i++) {
        if (i >= uWakeTrailCount - 1) break;
        
        vec4 pointA = uWakeTrail[i];      // Newer point
        vec4 pointB = uWakeTrail[i + 1];  // Older point
        
        vec2 posA = pointA.xy;
        vec2 posB = pointB.xy;
        float headingA = pointA.z - 1.5708;  // Align wake behind ship
        float headingB = pointB.z - 1.5708;
        float ageA = pointA.w;
        float ageB = pointB.w;
        
        // Find closest point on the segment to worldPos
        vec2 segDir = posB - posA;
        float segLen = length(segDir);
        
        // Handle case where points are very close (spinning in place)
        if (segLen < 0.5) {
            // Use radial distance from the point for spinning wake
            float dist = length(worldPos - posA);
            float spinWake = smoothstep(120.0, 30.0, dist);  // Increased from 80/20
            spinWake *= (1.0 - ageA * 0.8);
            totalWake = max(totalWake, spinWake * 0.7);
            continue;
        }
        
        vec2 segNorm = segDir / segLen;
        
        // Project worldPos onto segment
        vec2 toWorld = worldPos - posA;
        float proj = dot(toWorld, segNorm);
        float t = clamp(proj / segLen, 0.0, 1.0);
        
        // Closest point on segment
        vec2 closestPoint = posA + segNorm * (t * segLen);
        
        // Interpolate heading along segment
        float headingDelta = headingB - headingA;
        if (headingDelta > 3.14159) headingDelta -= 6.28318;
        if (headingDelta < -3.14159) headingDelta += 6.28318;
        float interpHeading = headingA + headingDelta * t;
        
        // Interpolate age
        float interpAge = mix(ageA, ageB, t);
        
        // Distance from the wake centerline (perpendicular to segment)
        vec2 toClosest = worldPos - closestPoint;
        float perpDist = length(toClosest);
        
        // Transform to local coordinates using interpolated heading
        float cosH = cos(-interpHeading);
        float sinH = sin(-interpHeading);
        vec2 localOffset = vec2(
            toClosest.x * cosH - toClosest.y * sinH,
            toClosest.x * sinH + toClosest.y * cosH
        );
        
        // Wake width - increased for larger mask
        float wakeWidth = 60.0 + interpAge * 30.0;  // Increased from 35/20
        
        // Central wake - strongest along the path
        float centralWake = smoothstep(wakeWidth, 0.0, perpDist);
        
        // Kelvin V-arms - spread outward from the path
        float kelvinAngle = 0.34;
        float armOffset = perpDist * tan(kelvinAngle);
        float behindDist = -localOffset.x;  // How far "behind" in local space
        
        // V-arm wake only behind the interpolated position - increased range
        float armWake = 0.0;
        if (behindDist > 10.0 && behindDist < 300.0) {  // Increased from 200
            float expectedY = behindDist * tan(kelvinAngle);
            float armDist = abs(abs(localOffset.y) - expectedY);
            float armWidth = 18.0 + behindDist * 0.05;  // Increased from 12
            armWake = smoothstep(armWidth, 0.0, armDist);
            armWake *= smoothstep(300.0, 50.0, behindDist);  // Increased from 200
        }
        
        // Combine wake components
        float segWake = max(centralWake * 0.85, armWake * 0.55);  // Slightly increased
        
        // Fade based on age
        float ageFade = 1.0 - interpAge * 0.85;
        segWake *= ageFade;
        
        // Accumulate
        totalWake = max(totalWake, segWake);
    }
    
    // Also add wake around the newest point (bow wave)
    vec2 shipPos = uWakeTrail[0].xy;
    float shipHeading = uWakeTrail[0].z - 1.5708;
    vec2 toPixel = worldPos - shipPos;
    float cosH = cos(-shipHeading);
    float sinH = sin(-shipHeading);
    vec2 localPos = vec2(
        toPixel.x * cosH - toPixel.y * sinH,
        toPixel.x * sinH + toPixel.y * cosH
    );
    
    // Bow wave at the front - increased size
    float bowDist = length(localPos - vec2(35.0, 0.0));
    float bowWake = smoothstep(60.0, 20.0, bowDist);  // Increased from 45/15
    bowWake *= smoothstep(-10.0, 25.0, localPos.x);
    totalWake = max(totalWake, bowWake * 0.9);
    
    return clamp(totalWake * trailFade, 0.0, 1.0);
}

// ------------------------------------------------------------
// Wake wave disturbance - creates ripples along curved ship path
// ------------------------------------------------------------
// Returns a UV offset that creates wave-like distortion in the wake area.
// Waves propagate outward from the curved path.
vec2 calculateWakeWaveDisturbance(vec2 worldPos, float time) {
    if (uWakeTrailCount < 2) return vec2(0.0);
    
    vec2 totalDisturbance = vec2(0.0);
    float totalWeight = 0.0;
    
    // Process segments between consecutive trail points
    for (int i = 0; i < 31; i++) {
        if (i >= uWakeTrailCount - 1) break;
        
        vec4 pointA = uWakeTrail[i];
        vec4 pointB = uWakeTrail[i + 1];
        
        vec2 posA = pointA.xy;
        vec2 posB = pointB.xy;
        float headingA = pointA.z - 1.5708;
        float headingB = pointB.z - 1.5708;
        float ageA = pointA.w;
        float ageB = pointB.w;
        
        // Find closest point on segment
        vec2 segDir = posB - posA;
        float segLen = length(segDir);
        
        // Handle spinning in place
        if (segLen < 0.5) {
            float dist = length(worldPos - posA);
            if (dist < 120.0) {
                float weight = smoothstep(120.0, 30.0, dist) * (1.0 - ageA * 0.9);
                float wave = sin(dist * 0.08 + time * 2.0) * 0.5 + 0.5;
                vec2 radialDir = normalize(worldPos - posA);
                totalDisturbance += radialDir * wave * 0.005 * weight;  // Reduced amplitude
                totalWeight += weight;
            }
            continue;
        }
        
        vec2 segNorm = segDir / segLen;
        vec2 toWorld = worldPos - posA;
        float proj = dot(toWorld, segNorm);
        float t = clamp(proj / segLen, 0.0, 1.0);
        
        vec2 closestPoint = posA + segNorm * (t * segLen);
        float perpDist = length(worldPos - closestPoint);
        
        if (perpDist > 200.0) continue;
        
        // Interpolate heading and age
        float headingDelta = headingB - headingA;
        if (headingDelta > 3.14159) headingDelta -= 6.28318;
        if (headingDelta < -3.14159) headingDelta += 6.28318;
        float interpHeading = headingA + headingDelta * t;
        float interpAge = mix(ageA, ageB, t);
        
        // Calculate weight based on distance and age
        float wakeWidth = 80.0 + interpAge * 40.0;
        float lateralFade = smoothstep(wakeWidth, 0.0, perpDist);
        float ageFade = 1.0 - interpAge * 0.9;
        float weight = lateralFade * ageFade;
        
        if (weight < 0.01) continue;
        
        // Create waves that propagate outward from the path - reduced frequency and amplitude
        float waveFreq = 0.04 + interpAge * 0.01;
        float wavePhase = perpDist * waveFreq + time * 1.5;
        float wave = sin(wavePhase) * 0.5 + 0.5;
        wave = pow(wave, 1.5);
        
        // Direction: perpendicular to the path (outward from centerline)
        vec2 perpDir = normalize(worldPos - closestPoint);
        if (length(perpDir) < 0.01) perpDir = vec2(cos(interpHeading + 1.5708), sin(interpHeading + 1.5708));
        
        float amplitude = 0.006 * ageFade;  // Reduced from 0.012
        totalDisturbance += perpDir * wave * amplitude * weight;
        totalWeight += weight;
    }
    
    if (totalWeight > 0.01) {
        return totalDisturbance / totalWeight;
    }
    return vec2(0.0);
}

// ------------------------------------------------------------
// Hull wake - immediate water displacement along ship sides
// ------------------------------------------------------------
// Creates a tight wake effect along the hull of the ship.
// This is separate from the trailing wake - it shows water being
// pushed aside by the ship's hull in real-time.
float calculateHullWake(vec2 worldPos) {
    // Use ship center from uniform (always available, even without trail)
    vec2 shipPos = uCenterWorld;
    float shipHeading = uShipHeading;
    
    // Transform to ship-local coordinates
    vec2 toPixel = worldPos - shipPos;
    float cosH = cos(-shipHeading);
    float sinH = sin(-shipHeading);
    vec2 localPos = vec2(
        toPixel.x * cosH - toPixel.y * sinH,
        toPixel.x * sinH + toPixel.y * cosH
    );
    
    // Ship hull shape (approximate boat outline)
    // Ship is roughly 320 units long, 160 units wide at center
    // Bow is narrow, stern is medium, middle is widest
    
    // Calculate hull half-width at this longitudinal position
    float shipLength = 160.0;  // Half-length (bow to center)
    float maxWidth = 80.0;     // Half-width at widest point
    
    // Normalized position along ship (-1 = stern, 0 = center, 1 = bow)
    float normalizedX = clamp(localPos.x / shipLength, -1.0, 1.0);
    
    // Hull width profile: narrow at bow, wide in middle, medium at stern
    float hullWidth;
    if (normalizedX > 0.0) {
        // Bow section - tapers to point
        hullWidth = maxWidth * (1.0 - normalizedX * normalizedX);
    } else {
        // Stern section - slightly narrower than middle
        hullWidth = maxWidth * (0.85 + 0.15 * normalizedX * normalizedX);
    }
    
    // Distance from hull edge
    float distFromHull = abs(localPos.y) - hullWidth;
    
    // Only show wake outside the hull, within a band
    float hullWakeWidth = 25.0;  // Width of the hull wake band
    float hullWake = 0.0;
    
    if (distFromHull > 0.0 && distFromHull < hullWakeWidth) {
        // Wake intensity peaks just outside hull, fades outward
        hullWake = smoothstep(hullWakeWidth, 0.0, distFromHull);
        hullWake *= smoothstep(0.0, 5.0, distFromHull);  // Fade very close to hull
        
        // Stronger at bow and stern (where water is displaced most)
        float endBoost = 1.0 + 0.5 * abs(normalizedX);
        hullWake *= endBoost;
        
        // Only show within ship length (plus a bit of bow/stern overhang)
        float lengthFade = smoothstep(1.3, 1.0, abs(normalizedX));
        hullWake *= lengthFade;
    }
    
    // Add bow wave - V-shaped wave at the front
    if (localPos.x > shipLength * 0.5) {
        float bowAngle = 0.5;  // Angle of bow wave spread
        float bowDist = localPos.x - shipLength;
        float expectedY = bowDist * tan(bowAngle);
        float bowWaveDist = abs(abs(localPos.y) - expectedY);
        float bowWaveWidth = 15.0;
        float bowWave = smoothstep(bowWaveWidth, 0.0, bowWaveDist);
        bowWave *= smoothstep(0.0, 30.0, bowDist);  // Start at bow
        bowWave *= smoothstep(100.0, 30.0, bowDist);  // Fade with distance
        hullWake = max(hullWake, bowWave * 0.8);
    }
    
    return clamp(hullWake, 0.0, 1.0);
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
    
    // Calculate hull wake (immediate displacement along ship sides)
    float hullWake = calculateHullWake(worldPos);
    
    // Combine trail wake and hull wake
    float wakeV = max(trailWake, hullWake);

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
    if (uDebugMode == 17) { finalColor = vec4(vec3(hullWake), 1.0); return; }   // Hull wake debug
    if (uDebugMode == 18) { finalColor = vec4(vec3(wakeV), 1.0); return; }      // Combined wake debug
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
