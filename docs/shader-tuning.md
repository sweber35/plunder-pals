Here’s the same document with consistent Markdown structure: headings are properly nested, code is in fenced blocks, “What/Turn/Debug” are formatted as bullets, and the “common problems” + “control panel” sections are real headings.

---

# Ocean Shader Tuning Guide (Caustics + Spec + Foam + Wake)

*A “knobs + debug modes” map for the shader you posted.*

This document lists the main parameters (“knobs”) you can tune, what they do visually, what direction to move them, and the best **uDebugMode** to observe the change.

---

## Debug Modes Cheat Sheet

| Debug | Visual                               | What it’s for                                                  |
| ----: | ------------------------------------ | -------------------------------------------------------------- |
|     0 | Full composite preview               | Final look sanity check                                        |
|     1 | `uMask` (binary-ish)                 | Confirm land/water split                                       |
|     2 | `uMaskBlur` (`blurV`)                | Confirm shoreline falloff gradient                             |
|     3 | `waterMask` (hard*soft)              | Confirm effects are fully gated to water                       |
|     4 | Wake alpha (`wakeV`)                 | Confirm wake texture is present + intensity range              |
|     5 | Caustic raw sample (`caRaw`)         | Inspect the **base caustic texture sampling** (before shaping) |
|     6 | Caustic applied strength (`caAlpha`) | Inspect **final caustic contribution** after fade/intensity    |
|     7 | Foam mask (`foam`)                   | Inspect combined foam (shore + wake)                           |
|     8 | `wakeGradMag`                        | Inspect wake gradient intensity (where wake is “active”)       |
|     9 | `wakeFlow` visualize                 | Inspect wake flow direction/magnitude (UV bending field)       |
|    12 | `caMaskRidge`                        | Inspect “ridge mask” used to lock specular to caustic lines    |
|    13 | `specRand`                           | Inspect raw random field for spec flicker                      |
|    14 | `specFlick`                          | Inspect flicker thresholding (0/1)                             |
|    15 | `specFinal`                          | Inspect final spec mask (ridge * flicker * gating)             |

> Tip: When tuning caustics, bounce between **5 → 6 → 0**.
> When tuning spec, bounce between **12 → 13 → 14 → 15 → 0**.
> When tuning foam, bounce between **2 → 7 → 0**.

---

## 1) Water Gating / Masking Knobs

These determine where water effects can appear.

### 1.1 `waterMaskHard`

```glsl
float waterMaskHard = step(0.5, maskV);
```

* **What it does:** Hard on/off water boundary.
* **Turn it:** Change the threshold `0.5` only if your mask isn’t truly binary.

  * Lower ⇒ more pixels become water
  * Higher ⇒ fewer pixels become water
* **Debug:** 1 (`maskV`) and 3 (`waterMask`)

### 1.2 `waterMaskSoft`

```glsl
float waterMaskSoft = smoothstep(0.05, 0.25, blurV);
```

* **What it does:** Feathered shoreline blending; prevents effects from sitting on land edge.
* **Turn it:** Adjust the `smoothstep` edges:

  * Raise both numbers ⇒ narrower feather band (sharper shore)
  * Lower both numbers ⇒ wider feather band (more gradual shore fade)
* **Debug:** 2 (`blurV`), 3 (`waterMask`)

---

## 2) Depth / Shallow Factor Knobs

These control where “shallow-only” effects (caustics, sparkle boosts) are strong.

### 2.1 Depth ramp (`depthFactor`)

```glsl
float depthFactor = smoothstep(0.68, 0.90, blurV);
float shallowN    = 1.0 - depthFactor;
```

* **What it does:** Defines what counts as “shallow”.
* **Turn it:**

  * Lower thresholds (e.g. `0.55, 0.80`) ⇒ more area counted as shallow
  * Higher thresholds ⇒ shallow band shrinks toward shore
* **Debug:** 2 (`blurV`), and visually in 0 (final)

---

## 3) Wake Field Knobs (Flow + Sparkle Source)

Wake impacts caustic bending and optional sparkle bias.

### 3.1 Wake gradient amplification (`wakeGradMag`)

```glsl
float wakeGradMag = clamp(length(wakeGrad) * 8.0, 0.0, 1.0);
```

* **What it does:** “How strong wake is” as a derived signal.
* **Turn it:**

  * Increase multiplier (`8.0 → 12.0`) ⇒ wakes become more influential
  * Decrease multiplier ⇒ wakes affect less
* **Debug:** 8 (`wakeGradMag`)

### 3.2 Wake flow strength (`wakeFlow`)

```glsl
vec2 wakeFlow = wakeGrad * 0.015;
```

* **What it does:** How much caustics bend around wakes.
* **Turn it:**

  * Increase (`0.015 → 0.02–0.03`) ⇒ stronger bending
  * Decrease ⇒ subtle/no bending
* **Debug:** 9 (`wakeFlow` visualize) + 0 to see in final

---

## 4) Caustics (Pattern, Scale, Motion, Visibility)

This is the main caustic system.

### 4.1 Macro “On/Off”

```glsl
const int CAUSTICS_ON = 1;
```

* **Debug:** 0 and 6

### 4.2 Caustic feature size (pattern density)

```glsl
const float CAUSTIC_SCALE = 6.0;
float CAUSTIC_SCALE2 = CAUSTIC_SCALE * 1.37;
```

* **What it does:** Controls how big the caustic cells appear.
* **Turn it:**

  * Higher scale ⇒ more repeats, smaller features
  * Lower scale ⇒ bigger blobs/cells
* **Debug:** 5 (`caRaw`) and 0 (final)

### 4.3 Pixel quantization (pixel-art look)

```glsl
const float CAUSTIC_PIXEL_SIZE_PX = 2.0;
```

* **What it does:** Forces caustics to sample in screen pixel blocks.
* **Turn it:**

  * `1.0` ⇒ crisp high-res (less pixel-art)
  * `2.0–4.0` ⇒ stronger pixel-art
  * `6.0–8.0` ⇒ chunky / very stylized
* **Debug:** 5 and 0

### 4.4 Distortion frequency / strength (warp)

```glsl
const float DISTORT_SCALE    = 3.5;
const float DISTORT_STRENGTH = 0.020;
```

* **What it does:** Adds organic movement by warping UVs.
* **Turn it:**

  * `DISTORT_SCALE` up ⇒ finer, noisier warping
  * `DISTORT_SCALE` down ⇒ broad, slow warps
  * `DISTORT_STRENGTH` up ⇒ more chaotic shimmer (can break readability)
  * `DISTORT_STRENGTH` down ⇒ steadier pattern
* **Debug:** 5 (`caRaw`) while animating

### 4.5 Caustic shaping (how “liney” vs “washed”)

```glsl
float CA_SHAPE_LO = 0.15;
float CA_SHAPE_HI = 0.70;
ca = smoothstep(CA_SHAPE_LO, CA_SHAPE_HI, ca);
```

* **What it does:** Converts texture values into “usable caustics”.
* **Turn it:**

  * Raise `LO` ⇒ fewer lines, cleaner + less busy (risk: too faint)
  * Lower `LO` ⇒ more fill, busier
  * Lower `HI` ⇒ brighter/more visible caustics
  * Raise `HI` ⇒ dims caustics
* **Debug:** 5 then 6

### 4.6 Depth fade / shallow bias (where caustics appear)

```glsl
float CA_DEEP_MIN    = 0.10;
float CA_SHALLOW_POW = 1.35;
float caFade = mix(CA_DEEP_MIN, 1.0, pow(shallowN, CA_SHALLOW_POW));
```

* **What it does:** Makes caustics stronger near shore.
* **Turn it:**

  * Increase `CA_DEEP_MIN` ⇒ caustics visible even in deep water
  * Decrease `CA_DEEP_MIN` ⇒ almost none in deep water
  * Increase `CA_SHALLOW_POW` ⇒ concentrates more tightly near shore
  * Decrease `CA_SHALLOW_POW` ⇒ spreads caustics farther out
* **Debug:** 6 (`caAlpha`) and 0

If you “barely perceive caustics” in final:
Start by increasing `CAUSTIC_INTENSITY` and/or lowering `CA_SHAPE_HI`.

### 4.7 Final caustic intensity + color

```glsl
const float CAUSTIC_INTENSITY = 0.6;
vec3 caColor = vec3(0.08, 0.28, 0.32);
col += caColor * caAlpha;
```

* **What it does:** How much caustics brighten water and what tint they add.
* **Turn it:**

  * Increase intensity ⇒ stronger, more obvious
  * Decrease ⇒ subtle
  * Brighten `caColor` ⇒ more visible “light pattern”
  * Shift `caColor` toward white ⇒ more “sunlight”
* **Debug:** 6 then 0

### 4.8 Caustic motion speed (time scale)

You currently have time driving both:

* noise drift (n1/n2 time multipliers)
* texture scroll offsets (`0.02*uTime`, etc.)

Recommended single knob:

```glsl
const float CAUSTIC_TIME_SCALE = 1.0; // <--- change this
float tC = uTime * CAUSTIC_TIME_SCALE;
// Replace uTime inside caustics with tC
```

* **Turn it:**

  * `0.25` ⇒ slow dreamy drift
  * `1.0` ⇒ normal
  * `2.0` ⇒ energetic shimmer
* **Debug:** 5 and 0

---

## 5) Caustic Ridge Mask (Used for Spec Locking)

This controls “where spec highlights are allowed.”

```glsl
float caRidge = pow(clamp(ca, 0.0, 1.0), 3.0); // try 2..5
caMaskRidge = caRidge * caFade * waterMask;
```

### Ridge exponent (big knob)

* **What it does:** How thin/rare the ridge lines become.
* **Turn it:**

  * `2.0` ⇒ broader ridge area (more spec possible)
  * `3.0` ⇒ thinner
  * `5.0` ⇒ very thin (often too sparse)
* **Debug:** 12 (`caMaskRidge`)

If Debug 12 looks mostly black except a few tiny specks, lower the exponent.

---

## 6) Specular Sparkles (Caustic-Locked)

Sparkly “sun glints” that only appear where `caMaskRidge` is nonzero.

### 6.1 Pixel size (sparkle resolution)

```glsl
const float SPEC_PIXEL_SIZE_PX = 2.0;
```

* Bigger ⇒ chunkier sparkles
* Smaller ⇒ finer glitter
* **Debug:** 13 and 15

### 6.2 Flicker threshold (density)

```glsl
const float SPEC_FLICKER_THRESH = 0.70;
specFlick = step(SPEC_FLICKER_THRESH, specRand);
```

* **This is the knob** if spec is too rare/common.
* Raise (`0.80–0.90`) ⇒ fewer sparkles
* Lower (`0.50–0.65`) ⇒ more frequent sparkle hits
* **Debug:** 13 (random), 14 (threshold result)

### 6.3 Flicker rate (speed)

```glsl
const float SPEC_FLICKER_RATE = 12.0;
uint tick = uint(mod(floor(uTime * SPEC_FLICKER_RATE), 65536.0));
```

* Lower ⇒ slower twinkle
* Higher ⇒ faster flicker
* **Debug:** 14 and 15

### 6.4 Spec intensity (brightness)

```glsl
const float SPEC_INTENSITY = 0.18;
col += specColor * (specFinal * SPEC_INTENSITY);
```

* Increase ⇒ brighter sparkles
* Decrease ⇒ subtler
* **Debug:** 15 and 0

---

## 7) Whole-Ocean Shimmer (Global waves)

```glsl
col += (waves * 0.015) * waterMask;
```

* **Knob:** `0.015` amplitude

  * Increase ⇒ noisier water
  * Decrease ⇒ calmer
* **Debug:** best seen in 0 (final)

---

## 8) Wake Sparkle Highlight (Non-caustic sparkle)

```glsl
float sparkle = pow(wakeGradMag, 2.0) * 0.12;
col += sparkleColor * sparkle * shallowN;
```

* **Knobs:**

  * `0.12` amplitude
  * exponent `2.0` (tightens it around strongest gradients)
* **Debug:** 8 (`wakeGradMag`) and 0

---

## 9) Shoreline Foam

### 9.1 Foam band thresholds

```glsl
float a0 = 0.40, a1 = 0.48;
float b0 = 0.52, b1 = 0.60;
```

* **What it does:** Defines the “band” along `blurV` where foam exists.
* **Turn it:**

  * Move band shoreward/offshore by shifting all values
  * Tighten band by bringing `a1` closer to `b0`
  * Widen band by spreading them apart
* **Debug:** 2 (`blurV`), 7 (`foam`)

### 9.2 Foam boost

```glsl
const float FOAM_BOOST = 2.0;
```

* **Knob:** overall foam visibility
* **Debug:** 7 and 0

### 9.3 Breakup + tide (motion)

```glsl
// breakup terms:
sin(... + uTime * 0.9) * sin(... - uTime * 0.7);

// tide:
float tide = 0.85 + 0.15 * sin(uTime * 0.4);
```

* **Knobs:** time multipliers `0.9`, `0.7`, `0.4`

  * Increase ⇒ faster movement
  * Decrease ⇒ slower
* **Debug:** 7 and 0

---

## “Which knob should I move?” (Common problems)

### A) “Caustics are barely visible in full preview”

Start here (in order), watching Debug 6 then Debug 0:

1. Increase `CAUSTIC_INTENSITY` (e.g. `0.6 → 0.9` or `1.2`)
2. Lower `CA_SHAPE_HI` (`0.70 → 0.60`)
3. Lower `CA_SHAPE_LO` slightly (`0.15 → 0.10`) if too sparse
4. Increase/brighten `caColor` toward lighter cyan/white

### B) “Ridge/spec mask is too sparse”

Watch Debug 12:

* Lower ridge exponent: `pow(ca, 3.0) → pow(ca, 2.0)`
* Increase `CA_DEEP_MIN` slightly if it vanishes away from shore

### C) “Spec flicker is always black in Debug 14”

Watch Debug 13 then 14:

* Lower `SPEC_FLICKER_THRESH` (`0.70 → 0.55`)
* Ensure `specRand` is actually varying (Debug 13 should not be solid)

### D) “Caustics move too fast/slow”

Watch Debug 5:

* Add `CAUSTIC_TIME_SCALE` and set:

  * `0.25` (slow)
  * `1.0` (normal)
  * `2.0` (fast)

---

## Suggested Minimal “Control Panel” (If You Want to Expose Them)

If you later want easy tuning, these are the best “few knobs” to externalize:

### Caustics

* `CAUSTIC_INTENSITY`
* `CAUSTIC_SCALE`
* `CAUSTIC_PIXEL_SIZE_PX`
* `CA_SHAPE_LO`, `CA_SHAPE_HI`
* `CA_DEEP_MIN`, `CA_SHALLOW_POW`
* `CAUSTIC_TIME_SCALE`

### Spec

* `SPEC_INTENSITY`
* `SPEC_FLICKER_THRESH`
* `SPEC_FLICKER_RATE`
* ridge exponent in `pow(ca, exponent)`

### Wake + Foam

* wakeFlow strength
* `FOAM_BOOST`
