# Camera and Coordinate System Documentation

This document outlines the camera and coordinate logic used across all scenes in Plunder Pals. Understanding these patterns is essential when adding new scenes or modifying rendering systems.

## Core Principles

### 1. World is Source of Truth

The authoritative position for all world objects is in **world coordinates**. The `renderedShip: {x, y, heading}` represents the ship's position and orientation in world space.

Everything rendered "in the world" (ocean, islands, other ships, treasure chests, etc.) should be:
- Positioned in world coordinates
- Placed inside a single `worldLayer` container
- Transformed by a camera function

### 2. Coordinate Systems

| System | Origin | Units | Used For |
|--------|--------|-------|----------|
| World | (0, 0) at world origin | 1 unit = 1 pixel at zoom 1.0 | Islands, ships, ocean, treasure |
| Deck | (0, 0) at top-left of deck | 1 unit = 1 pixel | Player position on ship deck |
| Screen | (0, 0) at top-left of canvas | Pixels | UI, input handling |

### 3. Layer Architecture

Each scene uses a layered container structure:

```
scene.container
├── worldLayer (transforms with camera)
│   ├── oceanRenderer
│   ├── terrainRenderer
│   ├── treasureChestRenderer
│   └── otherShipRenderers
├── deckLayer (optional, for ship deck overlay)
│   ├── tilemapRenderer
│   ├── poiRenderer
│   └── playerSprites
└── UI elements (fixed to screen)
```

## Camera Transform Functions

### applyWorldCamera (Ship-Centric)

Used by HelmScene and DeckScene for ship-relative camera:

```typescript
function applyWorldCamera(
  container: Container,
  shipPose: ShipPose,      // {x, y, heading} in world coords
  screenCenter: Vec2,       // Screen center in pixels
  zoom: number,             // Scale factor (<1 = zoomed out)
  panPx: Vec2               // Pan offset in screen pixels
): void {
  container.pivot.x = shipPose.x;
  container.pivot.y = shipPose.y;
  container.position.x = screenCenter.x + panPx.x;
  container.position.y = screenCenter.y + panPx.y;
  container.rotation = -shipPose.heading;
  container.scale.set(zoom);
}
```

**Transform equation:**
```
screenPos = screenCenter + panPx + rotate(-heading) * (worldPos - shipPos) * zoom
```

### North-Up Camera (LandScene)

Simple translation without rotation:

```typescript
worldLayer.position.x = panPx.x;
worldLayer.position.y = panPx.y;
worldLayer.scale.set(zoom);
```

**Transform equation:**
```
screenPos = panPx + worldPos * zoom
```

## Scene-Specific Camera Behavior

### HelmScene (Piloting)

**Goal:** Ship stays fixed at screen center, always points "up", world rotates around it.

| Property | Value |
|----------|-------|
| Zoom | 0.4 (zoomed out) |
| Pan | (0, 0) - no pan |
| Rotation | -shipHeading (world rotates opposite to ship) |
| Center World | shipPos (ship is always at screen center) |

```typescript
// Camera setup
applyWorldCamera(worldContainer, renderedShip, screenCenter, 0.4, {x: 0, y: 0});

// Ship overlay (doesn't rotate)
shipContainer.position = screenCenter;
shipContainer.scale.set(0.4);
```

**Invariants:**
- Ship deck origin renders at screenCenter
- World point at shipPos maps to screenCenter
- World rotates opposite to heading

### DeckScene (Walking on Ship)

**Goal:** World uses ship pose as rotational anchor, viewport pans to follow walking player.

| Property | Value |
|----------|-------|
| Zoom | 1.0 (normal) |
| Pan | (SHIP_ORIGIN - playerDeckPos) * zoom |
| Rotation | -shipHeading |
| Center World | computeCenterWorld(ship, panPx, zoom) |

```typescript
// Pan calculation
panPx = {
  x: (SHIP_ORIGIN_X - localPlayerPosition.x) * DECK_ZOOM,
  y: (SHIP_ORIGIN_Y - localPlayerPosition.y) * DECK_ZOOM
};

// Camera setup (both layers get same panPx)
applyWorldCamera(worldLayer, renderedShip, screenCenter, DECK_ZOOM, panPx);
deckLayer.position = { x: screenCenter.x + panPx.x, y: screenCenter.y + panPx.y };
```

**Invariants:**
- Local player deck position renders at screenCenter
- Ship deck origin renders at screenCenter + panPx
- World point at shipPos renders at screenCenter + panPx
- worldLayer and deckLayer receive the same panPx

### LandScene (Walking on Islands)

**Goal:** North-up camera, translates to keep player centered.

| Property | Value |
|----------|-------|
| Zoom | 1.0 (normal) |
| Pan | screenCenter - playerWorldPos * zoom (smoothed) |
| Rotation | 0 (north-up) |
| Center World | (screenCenter - panPx) / zoom |

```typescript
// Desired pan (before smoothing)
desiredPanX = screenCenterX - localPlayerPosition.x * LAND_ZOOM;
desiredPanY = screenCenterY - localPlayerPosition.y * LAND_ZOOM;

// Smoothed pan
alpha = 1 - Math.exp(-dt * PAN_LERP_RATE);
panPx.x += (desiredPanX - panPx.x) * alpha;
panPx.y += (desiredPanY - panPx.y) * alpha;

// Camera setup
worldLayer.position = panPx;
worldLayer.scale.set(LAND_ZOOM);
```

**Invariants:**
- Local player world position renders at screenCenter
- No rotation applied to world container

## Computing Center World

When the camera pans (DeckScene, LandScene), the world coordinate at screen center is NOT the ship/player position. This matters for systems that need to know what's visible.

### For Ship-Centric Camera (with rotation)

```typescript
function rotate(v: Vec2, ang: number): Vec2 {
  const c = Math.cos(ang), s = Math.sin(ang);
  return { x: v.x * c - v.y * s, y: v.x * s + v.y * c };
}

function computeCenterWorld(
  ship: ShipPose,
  panPx: Vec2,
  zoom: number
): Vec2 {
  const panWorld = { x: panPx.x / zoom, y: panPx.y / zoom };
  const r = rotate(panWorld, ship.heading);
  return { x: ship.x - r.x, y: ship.y - r.y };
}
```

### For North-Up Camera (no rotation)

```typescript
centerWorldX = (screenCenterX - panPx.x) / zoom;
centerWorldY = (screenCenterY - panPx.y) / zoom;
```

## Water Shader Integration

The water shader needs camera information to calculate world positions from screen positions.

### Required Uniforms

| Uniform | Type | Description |
|---------|------|-------------|
| uCenterWorld | vec2 | World coordinate at screen center |
| uShipHeading | float | Ship heading in radians (0 for north-up) |
| uScreenSize | vec2 | Screen dimensions in CSS pixels |
| uZoom | float | Camera zoom level |
| uResolution | float | Device pixel ratio (render pixels per CSS pixel) |
| uFilterResolution | float | Filter resolution (0.125 for ocean filter) |

### Shader World Position Calculation

The shader needs to convert `gl_FragCoord` (filter render pixels) to world position:

```glsl
// gl_FragCoord is in filter render pixels, which is:
//   screenPos * filterResolution * devicePixelRatio
// 
// Convert back to CSS pixels:
float totalScale = uFilterResolution * uResolution;
vec2 screenPos = gl_FragCoord.xy / totalScale;
vec2 screenCenter = uScreenSize * 0.5;
vec2 screenOffset = screenPos - screenCenter;

// Flip Y (gl_FragCoord Y=0 at bottom, world Y increases downward)
screenOffset.y = -screenOffset.y;

// Convert to world offset (accounting for zoom)
vec2 worldOffsetUnrotated = screenOffset / uZoom;

// Rotate by heading (inverse of camera rotation)
float cosH = cos(uShipHeading);
float sinH = sin(uShipHeading);
vec2 worldOffset = vec2(
    worldOffsetUnrotated.x * cosH - worldOffsetUnrotated.y * sinH,
    worldOffsetUnrotated.x * sinH + worldOffsetUnrotated.y * cosH
);

// Final world position
vec2 worldPos = uCenterWorld + worldOffset;
```

### Per-Scene Shader Setup

**HelmScene:**
```typescript
waterShaderFilter.setShipPose(ship.x, ship.y, ship.heading);
waterShaderFilter.setCenterWorld(ship.x, ship.y);  // No pan
waterShaderFilter.setZoom(0.4);
```

**DeckScene:**
```typescript
const centerWorld = computeCenterWorld(renderedShip, panPx, DECK_ZOOM);
waterShaderFilter.setShipPose(ship.x, ship.y, ship.heading);
waterShaderFilter.setCenterWorld(centerWorld.x, centerWorld.y);
waterShaderFilter.setZoom(DECK_ZOOM);
```

**LandScene:**
```typescript
const centerWorldX = (screenCenterX - panPx.x) / LAND_ZOOM;
const centerWorldY = (screenCenterY - panPx.y) / LAND_ZOOM;
waterShaderFilter.setShipPose(player.x, player.y, 0);  // No rotation
waterShaderFilter.setCenterWorld(centerWorldX, centerWorldY);
waterShaderFilter.setZoom(LAND_ZOOM);
```

## Water Field System

The WaterFieldSystem generates mask textures for water/land boundaries. It uses a sliding window approach centered on a focus point.

### Focus Point Selection

The focus should be the entity that generates wake effects (ship) or the center of interest:

| Scene | Focus Point | Reason |
|-------|-------------|--------|
| HelmScene | shipPos | Ship generates wake |
| DeckScene | shipPos | Ship generates wake (not camera center) |
| LandScene | playerWorldPos | No wake, just window centering |

```typescript
// DeckScene example - focus on ship for wake, not camera
const focusWorld = { x: this.renderedShip.x, y: this.renderedShip.y };
this.waterFieldSystem.update(dt, focusWorld, wakeEmitter);
```

## Adding a New Scene Checklist

When creating a new scene with world rendering:

1. **Choose camera type:**
   - Ship-centric (rotates with ship) → use `applyWorldCamera`
   - North-up (no rotation) → use simple position/scale

2. **Set up layer hierarchy:**
   ```typescript
   worldLayer = new Container();
   worldLayer.sortableChildren = true;
   container.addChild(worldLayer);
   // Add ocean, terrain, etc. to worldLayer
   ```

3. **Implement camera update:**
   - Calculate `panPx` based on what should be centered
   - Apply smoothing if desired
   - Apply transform to worldLayer

4. **Calculate centerWorld:**
   - Use `computeCenterWorld` for rotated cameras
   - Use `(screenCenter - panPx) / zoom` for north-up

5. **Update water shader every frame:**
   ```typescript
   waterShaderFilter.setTime(elapsedTime);
   waterShaderFilter.setWindow(waterFieldSystem.originWorld, waterFieldSystem.worldSize);
   waterShaderFilter.setShipPose(x, y, heading);
   waterShaderFilter.setScreenSize(screen.width, screen.height, renderer.resolution);
   waterShaderFilter.setCenterWorld(centerWorld.x, centerWorld.y);
   waterShaderFilter.setZoom(zoom);
   waterShaderFilter.setTextures(mask, maskBlur, wake);
   ```

6. **Update water field system:**
   ```typescript
   waterFieldSystem.update(dt, focusWorld, wakeEmitter);
   ```

## Sanity Checks

Use these to verify camera correctness:

**HelmScene:**
- [ ] Ship deck origin renders at screenCenter
- [ ] World point at shipPos maps to screenCenter
- [ ] World rotates opposite to heading

**DeckScene:**
- [ ] Local player deck position renders at screenCenter
- [ ] Ship deck origin renders at screenCenter + panPx
- [ ] worldLayer and deckLayer receive same panPx
- [ ] Ocean caustics rotate with world (not fixed to screen)

**LandScene:**
- [ ] Local player world position renders at screenCenter
- [ ] No rotation applied to world
- [ ] Ocean moves in sync with terrain (no rubber-banding)

## Constants Reference

```typescript
// DeckScene
const DECK_ZOOM = 1.0;
const SHIP_ORIGIN_X = 160;  // Center of 320x320 deck
const SHIP_ORIGIN_Y = 160;
const PAN_LERP_RATE = 12;

// HelmScene
const zoomScale = 0.4;

// LandScene
const LAND_ZOOM = 1.0;
const PAN_LERP_RATE = 12;

// Water Field System
const WINDOW_TILES = 256;
const WORLD_TILE_SIZE = 32;
const MASK_PIXELS_PER_TILE = 4;
// worldSize = WINDOW_TILES * WORLD_TILE_SIZE = 8192
```
