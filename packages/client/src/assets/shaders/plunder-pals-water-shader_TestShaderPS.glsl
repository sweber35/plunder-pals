#version 450
precision highp float;

layout(binding = 0) uniform sampler2D uMask;
layout(binding = 1) uniform sampler2D uMaskBlur;
layout(binding = 2) uniform sampler2D uWake;
layout(binding = 3) uniform sampler2D uCaustic; // grayscale, tileable, repeat

uniform vec2 ViewportSize; // SHADERed system variable
uniform int  uDebugMode;   // see switch near end
uniform float uTime;

out vec4 oColor;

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
// Integer hash RNG (stable per-cell flicker)
// ------------------------------------------------------------
uint hash_uvec2(uvec2 v) {
    v = v * 1664525u + 1013904223u;
    v.x ^= v.y >> 16;
    v.y ^= v.x >> 16;
    v *= 2246822519u;
    v ^= v >> 13;
    v *= 3266489917u;
    v ^= v >> 16;
    return v.x ^ v.y;
}

float rand01(uvec2 v) {
    return float(hash_uvec2(v)) / 4294967295.0;
}

void main() {
    // UV from screen position (gl_FragCoord origin is bottom-left)
    vec2 uv = gl_FragCoord.xy / ViewportSize;
    uv.y = 1.0 - uv.y; // Convert to top-left origin (Pixi convention)

    // ------------------------------------------------------------
    // Inputs
    // ------------------------------------------------------------
    float maskV = texture(uMask, uv).r;      // Water=1, Land=0 (binary-ish)
    float blurV = texture(uMaskBlur, uv).r;  // Water~1, Land~0 (blurred falloff near shore)
    float wakeV = texture(uWake, uv).a;      // Wake intensity stored in ALPHA

    // Water masks (IMPORTANT: use these to keep effects off land)
    float waterMaskHard = step(0.5, maskV);              // crisp 0/1
    float waterMaskSoft = smoothstep(0.05, 0.25, blurV); // feather near shore
    float waterMask     = waterMaskHard * waterMaskSoft; // best of both worlds

    // ------------------------------------------------------------
    // LAYER 2.5: Wake-driven flow/normal proxy
    // ------------------------------------------------------------
    vec2 wakeTexel = 1.0 / vec2(textureSize(uWake, 0));
    float wC = texture(uWake, uv).a;
    float wR = texture(uWake, uv + vec2(wakeTexel.x, 0.0)).a;
    float wU = texture(uWake, uv + vec2(0.0, wakeTexel.y)).a;

    vec2  wakeGrad    = vec2(wR - wC, wU - wC);
    float wakeGradMag = clamp(length(wakeGrad) * 8.0, 0.0, 1.0); // tune 4–16
    vec2  wakeFlow    = wakeGrad * 0.015;                        // tune 0.005–0.03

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
    const int   CAUSTICS_ON = 1;

    const float CAUSTIC_SCALE    = 3;   // bigger = smaller features
    const float CAUSTIC_Y_SQUASH = 0.90;  // 0.7–1.0 “angled” feel
    const float DISTORT_SCALE    = 3.5;
    const float DISTORT_STRENGTH = 0.020;

    // Make caustics more visible than your current result:
    const float CAUSTIC_INTENSITY = 0.90; // try 0.6..1.2

    // Pixel quantization (screen px)
    const float CAUSTIC_PIXEL_SIZE_PX = 2.0;

    float caRaw = 0.0;
    float caAlpha = 0.0;

    float caMaskRidge = 0.0;
    float caMaskBroad = 0.0;

    if (CAUSTICS_ON == 1) {
        vec2 uvCaBase = uv + wakeFlow;

        // Quantized screen UV
        vec2 uvCa = ((floor(gl_FragCoord.xy / CAUSTIC_PIXEL_SIZE_PX) + 0.5) * CAUSTIC_PIXEL_SIZE_PX) / ViewportSize;
        uvCa.y = 1.0 - uvCa.y;
        uvCa += wakeFlow;

        // Apply optional “angle” squash
        vec2 uvCaSq = vec2(uvCa.x, uvCa.y * CAUSTIC_Y_SQUASH);

        // Rotations (anti-tiling)
        float ang1 = 0.35;
        float ang2 = -0.62;
        mat2 R1 = mat2(cos(ang1), -sin(ang1),
                       sin(ang1),  cos(ang1));
        mat2 R2 = mat2(cos(ang2), -sin(ang2),
                       sin(ang2),  cos(ang2));

        // Distortion
        float n1 = noise2D(uvCaBase * DISTORT_SCALE + vec2( uTime * 0.07, -uTime * 0.05));
        float n2 = noise2D(uvCaBase * (DISTORT_SCALE * 1.7) + vec2(-uTime * 0.04,  uTime * 0.06));
        vec2 distort = (vec2(n1, n2) - 0.5) * DISTORT_STRENGTH;

        // Two samples at different scales/speeds
        float CAUSTIC_SCALE2 = CAUSTIC_SCALE * 1.37;
        vec2 caUV1 = fract((R1 * (uvCaSq * CAUSTIC_SCALE))  + distort + vec2( 0.02 * uTime,  0.01 * uTime));
        vec2 caUV2 = fract((R2 * (uvCaSq * CAUSTIC_SCALE2)) + distort + vec2(-0.01 * uTime,  0.02 * uTime));

        float ca1 = texture(uCaustic, caUV1).r;
        float ca2 = texture(uCaustic, caUV2).r;

        float ca = max(ca1, ca2);
        caRaw = ca;

        // Shape/threshold — your values were crushing most of the field.
        // These are deliberately more “open”.
        float CA_SHAPE_LO = 0.05;  // lower = more visible
        float CA_SHAPE_HI = 0.60;  // lower = more visible
        ca = smoothstep(CA_SHAPE_LO, CA_SHAPE_HI, ca);

        // Mild gamma lift so midtones survive (helps a lot)
        ca = pow(clamp(ca, 0.0, 1.0), 0.85);

        // Shallow fade — raise deep min so you still see caustics offshore
        float CA_DEEP_MIN    = 0.16; // try 0.15..0.40
        float CA_SHALLOW_POW = 1.20;
        float caFade = mix(CA_DEEP_MIN, 1.0, pow(clamp(shallowN, 0.0, 1.0), CA_SHALLOW_POW));

        // Ridge mask for spec (tight bright lines)
        float caRidge = pow(clamp(ca, 0.0, 1.0), 3.0); // 2..5

        caMaskBroad = ca * caFade * waterMask;
        caMaskRidge = caRidge * caFade * waterMask;

        caAlpha = caMaskBroad * CAUSTIC_INTENSITY;

        // Apply caustics (brighter tint so it reads on dark water)
        vec3 caColor = vec3(0.12, 0.38, 0.48);
        col += caColor * caAlpha;
    }

    // ------------------------------------------------------------
    // LAYER 3: SPECULAR (caustic-pattern-locked + flicker)
    // ------------------------------------------------------------
    const float SPEC_PIXEL_SIZE_PX  = 2.0;   // 1..4
    const float SPEC_INTENSITY      = 0.22;  // 0.08..0.30
    const float SPEC_FLICKER_THRESH = .9;  // lower => more sparkles (0.65..0.90)
    const float SPEC_FLICKER_RATE   = 12.0;  // flickers/sec

    float specRand  = 0.0; // raw 0..1
    float specFlick = 0.0; // 0..1 after threshold
    float specFinal = 0.0; // final spec mask (after caustic lock)

    uvec2 cell = uvec2(floor(gl_FragCoord.xy / SPEC_PIXEL_SIZE_PX));
    uint tick  = uint(mod(floor(uTime * SPEC_FLICKER_RATE), 65536.0));

    specRand  = rand01(cell + uvec2(tick, tick * 131u));
    specFlick = smoothstep(SPEC_FLICKER_THRESH, 1.0, specRand);

    // IMPORTANT: gate by flicker so debug 15 is sparse (unlike 12)
    specFinal = caMaskRidge * specFlick;

    // Optional: bias toward wakes
    // specFinal *= (0.7 + 0.6 * wakeGradMag);

    //specFinal *= waterMask;
	specFinal = caMaskRidge * specFlick; 

    vec3 specColor = vec3(0.90, 0.96, 1.0);
    col += specColor * (specFinal * SPEC_INTENSITY);

    // ------------------------------------------------------------
    // WHOLE-OCEAN MOTION (cheap shimmer)
    // ------------------------------------------------------------
    float waves =
        sin(uv.x * 40.0 + uTime * 0.5) *
        sin(uv.y * 30.0 - uTime * 0.3);

    col += (waves * 0.015) * waterMask;

    // ------------------------------------------------------------
    // Wake sparkle highlight (subtle)
    // ------------------------------------------------------------
    float sparkle = pow(wakeGradMag, 2.0) * 0.12;
    vec3  sparkleColor = vec3(0.25, 0.45, 0.50);
    col += sparkleColor * sparkle * shallowN;

    // ------------------------------------------------------------
    // Shoreline foam (band-pass from blurV)
    // ------------------------------------------------------------
    const int FOAM_VARIANT = 3;

    float a0 = 0.40, a1 = 0.48;
    float b0 = 0.52, b1 = 0.60;

    float w = fwidth(blurV) * 2.0;

    float shoreFoam =
        smoothstep(a0 - w, a1 + w, blurV) *
        (1.0 - smoothstep(b0 - w, b1 + w, blurV));

    if (FOAM_VARIANT >= 1) shoreFoam = pow(shoreFoam, 1.4);

    if (FOAM_VARIANT >= 2) {
        float breakup =
            0.5 + 0.5 *
            sin(uv.x * 60.0 + uTime * 0.9) *
            sin(uv.y * 45.0 - uTime * 0.7);

        shoreFoam *= 0.70 + 0.30 * breakup;
    }

    if (FOAM_VARIANT >= 3) {
        float tide = 0.85 + 0.15 * sin(uTime * 0.4);
        shoreFoam *= tide;
    }

    const float FOAM_BOOST = 2.0;
    shoreFoam = clamp(shoreFoam * FOAM_BOOST, 0.0, 1.0);

    float grad = length(vec2(dFdx(blurV), dFdy(blurV)));
    float edge = smoothstep(0.0005, 0.003, grad);
    shoreFoam *= edge;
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
    // 0 = Full preview composite (fake land)
    // 1 = uMask (binary)
    // 2 = uMaskBlur (blurV)
    // 3 = waterMask (combined hard*soft)
    // 4 = wake alpha (wakeV)
    // 5 = caustic raw sample (caRaw)
    // 6 = caustic applied strength (caAlpha)
    // 7 = foam mask (foam)
    // 8 = wakeGradMag
    // 9 = wakeFlow visualize
    // 10 = caMaskRidge
    // 11 = specRand
    // 12 = specFlick
    // 13 = specFinal

    if (uDebugMode == 1) { oColor = vec4(vec3(maskV), 1.0); return; }
    if (uDebugMode == 2) { oColor = vec4(vec3(blurV), 1.0); return; }
    if (uDebugMode == 3) { oColor = vec4(vec3(waterMask), 1.0); return; }
    if (uDebugMode == 4) { oColor = vec4(vec3(wakeV), 1.0); return; }
    if (uDebugMode == 5) { oColor = vec4(vec3(caRaw), 1.0); return; }
    if (uDebugMode == 6) { oColor = vec4(vec3(caAlpha), 1.0); return; }
    if (uDebugMode == 7) { oColor = vec4(vec3(foam), 1.0); return; }
    if (uDebugMode == 8) { oColor = vec4(vec3(wakeGradMag), 1.0); return; }
    if (uDebugMode == 9) {
        vec2 vf = clamp(wakeFlow / 0.03, -1.0, 1.0);
        oColor = vec4(vf * 0.5 + 0.5, 0.0, 1.0);
        return;
    }

    if (uDebugMode == 10) { oColor = vec4(vec3(caMaskRidge), 1.0); return; }
    if (uDebugMode == 11) { oColor = vec4(vec3(specRand),    1.0); return; }
    if (uDebugMode == 12) { oColor = vec4(vec3(specFlick),   1.0); return; }
    if (uDebugMode == 13) { oColor = vec4(vec3(specFinal),   1.0); return; }

    // Default preview composite
    vec3 landPreview = vec3(0.55, 0.50, 0.38);
    vec3 preview = mix(landPreview, col, waterMask);
    oColor = vec4(preview, 1.0);
}
