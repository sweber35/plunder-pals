# Plunder Pals MVP - Architecture & Design Document

> **Canonical Name:** Plunder Pals (alias: Plunder Pals in package names)

## Architecture Change Log

| Date | Feature | Files Touched | Behavioral Impact | Migration Notes |
|------|---------|---------------|-------------------|-----------------|
| 2026-01-28 | Water Field System | `WaterFieldSystem.ts`, `TerrainSampler.ts`, `OceanRenderer.ts`, `DeckScene.ts`, `HelmScene.ts`, `LandScene.ts`, `constants.ts` | Sliding-window mask/wake textures for water rendering; smooth water-land transitions | None - additive feature |
| 2026-01-18 | Treasure Chest Pushing | `TreasureChestState.ts`, `chestPushSim.ts`, `ShipRoom.ts`, `PlayerState.ts`, `TreasureChestRenderer.ts`, `LandScene.ts`, `NetworkClient.ts`, `constants.ts` | Players can push treasure chests after digging them up; chests collide with terrain | None - additive feature |

## Executive Summary

Plunder Pals is a mobile-browser, 2D, real-time multiplayer game where players are a Plunder Pals. The MVP focuses on three core gameplay modes:
1. **Walking on ship deck** with a floating virtual joystick
2. **Piloting the ship** using rowing gesture propulsion
3. **Exploring islands** with treasure digging and chest pushing

The system uses a **client-server architecture with Colyseus** for authoritative game state management. The server runs at **20 Hz** and is the source of truth for all gameplay state.

### Core Loops Implemented
- **Movement Loop:** Input → Client prediction → Server validation → Reconciliation
- **Ship Rowing Loop:** Gesture → Impulse accumulation → Physics simulation → Broadcast
- **Treasure Loop:** Dig action → Server validation → Chest spawn → Push mechanics
- **Surface Transition Loop:** Boarding POI → Server validation → Surface change → Scene switch

## Technology Stack

| Layer | Technology |
|-------|------------|
| Client Runtime | TypeScript, React 18, PixiJS 8 |
| Build System | Vite, pnpm workspaces |
| Server Runtime | Node.js, TypeScript, Colyseus |
| Transport | WebSocket (Colyseus) |
| Shared Code | TypeScript library (monorepo) |

## System Diagrams

### High-Level Architecture

```
┌─────────────────────────────────────────────────────────────────────────────┐
│                              CLIENT (Browser)                               │
├─────────────────────────────────────────────────────────────────────────────┤
│  ┌─────────────┐    ┌─────────────────────────────────────────────────────┐ │
│  │  React App  │    │                    PixiJS Runtime                   │ │
│  │  ┌───────┐  │    │  ┌─────────────┐  ┌─────────────┐  ┌─────────────┐  │ │
│  │  │  App  │  │───▶│  │SceneManager │  │  DeckScene  │  │  HelmScene  │  │ │
│  │  └───────┘  │    │  └─────────────┘  └─────────────┘  └─────────────┘  │ │
│  │  ┌───────┐  │    │         │                │         ┌─────────────┐  │ │
│  │  │GameView  │    │         ▼                ▼         │  LandScene  │  │ │
│  │  └───────┘  │    │  ┌─────────────┐  ┌─────────────┐  └─────────────┘  │ │
│  └─────────────┘    │  │ GameContext │  │FloatingJoy- │                   │ │
│                     │  │             │  │   stick     │                   │ │
│                     │  └─────────────┘  └─────────────┘                   │ │
│                     └─────────────────────────────────────────────────────┘ │
│                                        │                                    │
│                                        ▼                                    │
│                              ┌─────────────────┐                            │
│                              │  NetworkClient  │                            │
│                              │  (Colyseus.js)  │                            │
│                              └────────┬────────┘                            │
└───────────────────────────────────────┼─────────────────────────────────────┘
                                        │ WebSocket
                                        ▼
┌──────────────────────────────────────────────────────────────────────────────┐
│                              SERVER (Node.js)                                │
├──────────────────────────────────────────────────────────────────────────────┤
│  ┌────────────────────────────────────────────────────────────────────────┐  │
│  │                         Colyseus Server                                │  │
│  │  ┌──────────────────────────────────────────────────────────────────┐  │  │
│  │  │                          ShipRoom                                │  │  │
│  │  │  ┌─────────────┐  ┌─────────────┐  ┌─────────────────────────┐   │  │  │
│  │  │  │  RoomState  │  │ Simulation  │  │    Message Handlers     │   │  │  │
│  │  │  │  ┌───────┐  │  │    Loop     │  │  • input/move           │   │  │  │
│  │  │  │  │Players│  │  │  (20 Hz)    │  │  • input/row            │   │  │  │
│  │  │  │  │ Map   │  │  │             │  │  • treasure/startDig    │   │  │  │
│  │  │  │  └───────┘  │  │  ┌───────┐  │  │  • input/poi-interact   │   │  │  │
│  │  │  │  ┌───────┐  │  │  │stepPl-│  │  └─────────────────────────┘   │  │  │
│  │  │  │  │ Ship  │  │  │  │ayer() │  │                                │  │  │
│  │  │  │  │ State │  │  │  └───────┘  │                                │  │  │
│  │  │  │  └───────┘  │  │  ┌───────┐  │                                │  │  │
│  │  │  │  ┌───────┐  │  │  │stepSh-│  │                                │  │  │
│  │  │  │  │Chests │  │  │  │ip()   │  │                                │  │  │
│  │  │  │  │ Map   │  │  │  └───────┘  │                                │  │  │
│  │  │  │  └───────┘  │  │  ┌───────┐  │                                │  │  │
│  │  │  └─────────────┘  │  │stepCh-│  │                                │  │  │
│  │  │                   │  │estPush│  │                                │  │  │
│  │  │                   │  └───────┘  │                                │  │  │
│  │  │                   └─────────────┘                                │  │  │
│  │  └──────────────────────────────────────────────────────────────────┘  │  │
│  └────────────────────────────────────────────────────────────────────────┘  │
└──────────────────────────────────────────────────────────────────────────────┘
```

### Runtime Loop Diagram
```
┌─────────────────────────────────────────────────────────────────────────────┐
│                           GAME TICK (50ms / 20Hz)                           │
├─────────────────────────────────────────────────────────────────────────────┤
│                                                                             │
│  CLIENT                           SERVER                                    │
│  ──────                           ──────                                    │
│                                                                             │
│  1. Read joystick input           1. Receive input/move messages            │
│         │                                │                                  │
│         ▼                                ▼                                  │
│  2. Apply client prediction       2. Store inputs in playerInputs Map       │
│     (optimistic movement)                │                                  │
│         │                                ▼                                  │
│         ▼                         3. checkCompletedDigs()                   │
│  3. Send input/move to server            │                                  │
│     (rate-limited 20Hz)                  ▼                                  │
│         │                         4. stepChestPush() ◄── NEW                │
│         │                            - Attach/detach logic                  │
│         │                            - Move chest + player                  │
│         │                            - Terrain collision                    │
│         │                                │                                  │
│         │                                ▼                                  │
│         │                         5. stepPlayer() for each player           │
│         │                            (skip if pushing/digging)              │
│         │                                │                                  │
│         │                                ▼                                  │
│         │                         6. stepShip() + terrain collision         │
│         │                                │                                  │
│         │                                ▼                                  │
│         │                         7. Broadcast state messages:              │
│         │                            - players/state                        │
│         │                            - ship/state                           │
│         │                            - treasure/chestState ◄── NEW          │
│         │                                │                                  │
│         ▼                                ▼                                  │
│  4. Receive state broadcasts      ───────────────────────────               │
│         │                                                                   │
│         ▼                                                                   │
│  5. Reconcile local position                                                │
│     (snap if > 32px error)                                                  │
│         │                                                                   │
│         ▼                                                                   │
│  6. Update interpolation buffers                                            │
│     for remote players + chests                                             │
│         │                                                                   │
│         ▼                                                                   │
│  7. Render at interpolated positions                                        │
│     (100ms delay for smoothness)                                            │
│                                                                             │
└─────────────────────────────────────────────────────────────────────────────┘
```

## Repo Map (Monorepo Orientation)

```
plunder-pals/
├── packages/
│   ├── client/          # Browser client (React + PixiJS)
│   │   ├── src/
│   │   │   ├── app/     # React components (App, GameView)
│   │   │   ├── game/    # Game runtime (SceneManager, GameContext)
│   │   │   ├── scenes/  # Game scenes (DeckScene, HelmScene, LandScene)
│   │   │   ├── input/   # Input handlers (FloatingJoystick, RowingGesture, POIProximityDetector)
│   │   │   ├── net/     # Network client (NetworkClient, InterpolationBuffer)
│   │   │   ├── world/   # World rendering (TilemapRenderer, POIRenderer, OceanRenderer,
│   │   │   │            #   WorldTerrainRenderer, ShipCamera, ShipRenderer, BoardingPOI,
│   │   │   │            #   TreasureChestRenderer, DugSpotRenderer, DebugTreasureRenderer)
│   │   │   │   └── terrain/  # Terrain utilities (TerrainSampler)
│   │   │   │   └── water/    # Water rendering (WaterFieldSystem)
│   │   │   └── assets/  # Static assets (shipDeck.json)
│   │   └── index.html
│   ├── server/          # Colyseus game server
│   │   └── src/
│   │       ├── rooms/   # Room definitions (ShipRoom)
│   │       ├── state/   # Colyseus schemas (RoomState, PlayerState, ShipState,
│   │       │            #   POIOccupancy, TreasureChestState)
│   │       └── sim/     # Simulation logic (playerSim, shipSim, shipTerrainCollision,
│   │                    #   collision, landCollision, docking, islandIndex, chestPushSim)
│   └── shared/          # Shared types and utilities
│       └── src/
│           ├── constants.ts  # Game constants (tick rates, physics, chest mechanics)
│           ├── math.ts       # Vec2 utilities, coordinate transforms, hull point calculation
│           ├── net.ts        # Message types
│           ├── world.ts      # World data types
│           ├── terrain.ts    # World terrain data export
│           ├── input.ts      # Input state types
│           └── data/
│               └── worldTerrain.json  # Generated terrain (gitignored)
├── scripts/
│   ├── print-urls.mjs   # LAN URL discovery script
│   └── seedTerrain.ts   # Terrain generation utility
└── pnpm-workspace.yaml
```

### Package Ownership Rules

| Package | Owns | Must NOT Own |
|---------|------|--------------|
| `client` | Rendering, input handling, client prediction, interpolation, UI | Game logic, authoritative state, collision resolution |
| `server` | Authoritative state, simulation, collision, message handling | Rendering, input capture, UI |
| `shared` | Constants, types, pure math utilities, coordinate transforms | Side effects, network calls, rendering |

## Runtime Architecture (Client)

### Scene System

**SceneManager** (`packages/client/src/game/SceneManager.ts`)
- Registers scenes by name: `DeckScene`, `HelmScene`, `LandScene`
- Handles `enter(ctx, params)` / `exit(ctx)` lifecycle
- Delegates `update(ctx, dt)` to active scene
- **Preserves network connection across scene switches** - connection lives in GameContext

**Scene Transitions:**
- `DeckScene` ↔ `HelmScene`: POI interaction (wheel)
- `DeckScene` ↔ `LandScene`: Boarding POI (surface change detected from server state)
- `HelmScene` ↔ `LandScene`: Not direct - must go through DeckScene

**State Persistence Across Scenes:**
- `GameContext.netClient` - persists
- `GameContext.interpolationBuffers` - cleared on scene exit
- `PlayerState.lastDeckX/Y` - server-side, persists deck position for re-boarding

### Rendering Layers & Coordinate Spaces

**Coordinate Spaces:**
| Space | Origin | Usage |
|-------|--------|-------|
| World | (0, 0) at ocean center | Ship position, land players, terrain |
| Deck-local | (0, 0) at top-left of tilemap | Player position on ship, tile indices |
| Screen | (0, 0) at top-left of canvas | UI elements, joystick |

**DeckScene Layers:**
```
root container
├── worldLayer (behind) ─── ShipCamera transform with panPx
│   ├── OceanRenderer.container
│   ├── WorldTerrainRenderer.container
│   ├── TreasureChestRenderer.container
│   └── otherShipRenderers (Map<shipId, ShipRenderer>)
└── deckLayer (front) ─── pivot at (160,160), no rotation
    ├── TilemapRenderer (tile 0 transparent)
    ├── POIRenderer
    ├── POIHighlightRenderer
    ├── playersContainer
    └── localPlayerSprite
```

**HelmScene Layers:**
```
root container
├── worldContainer ─── ShipCamera transform (zoomed out)
│   ├── OceanRenderer.container
│   ├── WorldTerrainRenderer.container
│   ├── TreasureChestRenderer.container
│   └── otherShipRenderers (Map<shipId, ShipRenderer>)
├── shipContainer ─── pivot at (160,160), scaled, no rotation
│   ├── TilemapRenderer
│   ├── POIRenderer
│   ├── playersContainer
│   └── ShipCollisionDebug
└── UI labels (HELM SCENE, coords, rowing debug)
```

**LandScene Layers:**
```
root container
└── worldLayer ─── pan transform (north-up, no rotation)
    ├── OceanRenderer.container
    ├── WorldTerrainRenderer.container
    ├── DebugTreasureRenderer.container
    ├── DugSpotRenderer.container
    ├── TreasureChestRenderer.container
    ├── shipRenderers (Map<shipId, ShipRenderer>)
    ├── shipPlayersContainer
    ├── POIRenderer.container
    ├── POIHighlightRenderer.graphics
    └── playerLayer
        ├── remotePlayerSprites
        └── localPlayerSprite
```

## Render Pipeline Architecture

### Overview

The render pipeline uses PixiJS 8 with a scene-based architecture. Each scene manages its own display hierarchy and update loop. The pipeline runs at the browser's refresh rate (typically 60 Hz) via `app.ticker`, independent of the 20 Hz simulation tick.

```
┌─────────────────────────────────────────────────────────────────────────────┐
│                         RENDER PIPELINE (per frame)                         │
├─────────────────────────────────────────────────────────────────────────────┤
│                                                                             │
│  1. Pixi Ticker fires (60 Hz)                                               │
│         │                                                                   │
│         ▼                                                                   │
│  2. SceneManager.update(dt) called                                          │
│         │                                                                   │
│         ▼                                                                   │
│  3. Active scene's update(ctx, dt) runs:                                    │
│     ┌─────────────────────────────────────────────────────────────────┐     │
│     │  a. Process input (joystick/rowing)                             │     │
│     │  b. Apply client prediction (local player movement)             │     │
│     │  c. Reconcile with server position                              │     │
│     │  d. Update interpolation for remote entities                    │     │
│     │  e. Update camera transforms                                    │     │
│     │  f. Update renderer-specific animations                         │     │
│     └─────────────────────────────────────────────────────────────────┘     │
│         │                                                                   │
│         ▼                                                                   │
│  4. Pixi renders display tree to canvas                                     │
│                                                                             │
└─────────────────────────────────────────────────────────────────────────────┘
```

### Renderer Components

Each renderer is a self-contained module that manages its own PixiJS display objects:

| Renderer | File | Purpose | Coordinate Space |
|----------|------|---------|------------------|
| `OceanRenderer` | `world/OceanRenderer.ts` | Ocean background quad with debug overlays | World |
| `WaterFieldSystem` | `world/water/WaterFieldSystem.ts` | Sliding-window mask/wake textures | World |
| `WorldTerrainRenderer` | `world/WorldTerrainRenderer.ts` | Island/sand tiles | World |
| `TilemapRenderer` | `world/TilemapRenderer.ts` | Ship deck tiles | Deck-local |
| `ShipRenderer` | `world/ShipRenderer.ts` | Other ships in world view | World |
| `POIRenderer` | `world/POIRenderer.ts` | Points of interest | Deck-local or World |
| `POIHighlightRenderer` | `world/POIHighlightRenderer.ts` | Animated POI highlight | Deck-local or World |
| `TreasureChestRenderer` | `world/TreasureChestRenderer.ts` | Treasure chests | World |
| `DugSpotRenderer` | `world/DugSpotRenderer.ts` | Dug hole markers | World |
| `DebugTreasureRenderer` | `world/DebugTreasureRenderer.ts` | Debug treasure markers | World |
| `ShipCollisionDebug` | `world/ShipCollisionDebug.ts` | Collision circle debug | Deck-local |
| `TerrainSampler` | `world/terrain/TerrainSampler.ts` | Terrain tile queries | Tile coords |

### Renderer Lifecycle

All renderers follow a consistent pattern:

```typescript
class ExampleRenderer {
  readonly container: Container;  // Root display object
  private graphics: Graphics;     // Drawing primitives
  
  constructor(data: SomeData) {
    this.container = new Container();
    this.graphics = new Graphics();
    this.container.addChild(this.graphics);
    this.render();  // Initial draw
  }
  
  update(dt: number): void {
    // Per-frame updates (animations, interpolation)
  }
  
  destroy(): void {
    this.graphics.destroy();
    this.container.destroy();
  }
}
```

### Tile Rendering

**Tile Size:** 32 world units = 32 pixels (1:1 mapping, no scaling at zoom 1.0)

**TilemapRenderer (Deck):**
- Renders ship deck from `TilemapData` (10×10 tiles = 320×320 px)
- Tile 0 = transparent (shows world layer behind)
- Tile 1 = wood deck with plank lines
- Uses `Graphics.rect()` for each tile

**WorldTerrainRenderer (Islands):**
- Renders from `WorldTerrainData` (200×200 tiles default)
- Tile 0 = water (transparent, shows ocean)
- Tile 1 = sand with color variation and pebble details
- Origin offset centers grid at world (0,0)

### Camera Systems

**Ship-Centric Camera (`applyWorldCamera`):**
Used by DeckScene and HelmScene to create the effect of the world rotating around the ship.

```typescript
function applyWorldCamera(
  container: Container,    // World layer to transform
  shipPose: ShipPose,      // { x, y, heading }
  screenCenter: Vec2,      // Screen center in pixels
  zoom: number,            // Scale factor
  panPx: Vec2              // Additional pan offset
): void {
  container.pivot.set(shipPose.x, shipPose.y);  // Rotate around ship
  container.position.set(screenCenter.x + panPx.x, screenCenter.y + panPx.y);
  container.rotation = -shipPose.heading;       // Counter-rotate world
  container.scale.set(zoom);
}
```

**North-Up Camera (LandScene):**
Simple pan-based camera with no rotation:

```typescript
// Smooth pan interpolation
const alpha = 1 - Math.exp(-dt * PAN_LERP_RATE);
panPx.x += (targetPan.x - panPx.x) * alpha;
panPx.y += (targetPan.y - panPx.y) * alpha;

// Apply to world layer
worldLayer.position.set(
  screenCenter.x - playerPos.x * zoom + panPx.x,
  screenCenter.y - playerPos.y * zoom + panPx.y
);
worldLayer.scale.set(zoom);
```

### Zoom Levels

| Scene | Zoom | Effect |
|-------|------|--------|
| DeckScene | 1.0 | Normal view, player fills ~24px |
| HelmScene | 0.4 | Zoomed out, see ship + surroundings |
| LandScene | 1.0 | Normal view, same as deck |

### Interpolation & Smoothing

**Remote Entity Interpolation:**
- Render time = `now - INTERP_DELAY_MS` (100ms behind real-time)
- `InterpolationBuffer` stores up to 10 position snapshots
- Linear interpolation between bracketing timestamps
- Extrapolation clamped to ±200ms to prevent runaway

**Ship Interpolation:**
- Same 100ms delay as players
- Heading interpolation with angle wrapping (±π)
- Velocity-based extrapolation when ahead of snapshots

**Camera Pan Smoothing:**
- Exponential interpolation: `alpha = 1 - exp(-dt * PAN_LERP_RATE)`
- `PAN_LERP_RATE = 12` (fast response)
- Prevents jarring camera jumps

### Player Sprite Rendering

Players are rendered as colored circles with direction indicators:

```typescript
// Local player (green)
graphics.circle(0, 0, PLAYER_RADIUS);  // PLAYER_RADIUS = 12
graphics.fill({ color: 0x00FF00 });
graphics.stroke({ color: 0x00AA00, width: 2 });

// Direction triangle
graphics.poly([
  { x: 0, y: -PLAYER_RADIUS - 4 },
  { x: -4, y: -PLAYER_RADIUS + 2 },
  { x: 4, y: -PLAYER_RADIUS + 2 },
]);
graphics.fill({ color: 0x00FF00 });
```

**Player Colors:**
| Type | Color | Hex |
|------|-------|-----|
| Local player | Green | `0x00FF00` |
| Remote player (same ship) | Orange | `0xFF6600` |
| Land player | Orange | `0xFF6600` |
| Other ship player | Orange | `0xFF6600` |

### Cross-Ship Player Rendering

When viewing players on other ships from DeckScene or HelmScene:

1. Store deck coordinates in interpolation buffer
2. Get other ship's interpolated pose from `allShipPoses` map
3. Transform deck coords to world using `deckToWorld(deckX, deckY, shipPose)`
4. Render sprite in world layer at transformed position
5. Rotate sprite by `playerHeading + shipHeading`

### Treasure Chest Rendering

`TreasureChestRenderer` manages chest sprites with interpolation:

```typescript
// Chest visual (40×40 px box)
graphics.roundRect(-20, -20, 40, 40, 4);
graphics.fill({ color: 0x8B4513 });  // Saddle brown
graphics.stroke({ color: 0x5D3A1A, width: 2 });

// Lid highlight
graphics.roundRect(-18, -18, 36, 16, 2);
graphics.fill({ color: 0xA0522D });  // Sienna

// Gold band
graphics.rect(-20, -2, 40, 4);
graphics.fill({ color: 0xFFD700 });

// Lock
graphics.circle(0, 4, 4);
graphics.fill({ color: 0xFFD700 });
```

**Push Visual Feedback:**
- When `pushedBy` is set: `alpha = 0.9`, `scale = 1.05`
- Otherwise: `alpha = 1.0`, `scale = 1.0`

### POI Rendering

POIs are rendered as colored circles with icons:

| POI Kind | Color | Icon |
|----------|-------|------|
| `wheel` | Gold (`0xFFD700`) | Ship wheel spokes |
| `cannon` | Dark gray (`0x2C3E50`) | Barrel shape |
| `other` | Purple (`0x9B59B6`) | Star |
| `boarding` (runtime) | Blue (`0x3498DB`) | Anchor |

**Boarding Progress Ring:**
When pushing chest near boarding POI, a progress ring fills:
```typescript
graphics.arc(x, y, radius + 6, startAngle, endAngle);
graphics.stroke({ color: 0xFFFFFF, width: 3 });
```

### Debug Rendering

**DebugTreasureRenderer:**
- Red X markers at buried treasure locations
- Pulsing animation (scale oscillates 0.8–1.2)
- Only shown when `DEBUG_REVEAL_TREASURE = true`

**DugSpotRenderer:**
- Brown circles at dug tile centers
- Persists until scene exit

**ShipCollisionDebug:**
- Renders collision circles from `SHIP_COLLISION_CIRCLES`
- Red stroke, semi-transparent fill
- Disabled by default (uncomment in HelmScene to enable)

### Performance Considerations

| Optimization | Implementation |
|--------------|----------------|
| Static geometry | Terrain/tilemap drawn once in constructor |
| Sprite pooling | Remote player sprites reused via Map |
| Interpolation limits | Max 10 snapshots per buffer |
| Render culling | PixiJS handles off-screen culling |
| Graphics batching | Multiple shapes in single Graphics object |
| Sliding window textures | WaterFieldSystem regenerates only on tile-boundary shifts |

### Water Field System

**Purpose:** Provides sliding-window textures for water rendering effects including terrain masks and ship wake disturbances.

**Architecture:**

```
┌─────────────────────────────────────────────────────────────────────────────┐
│                         WATER FIELD SYSTEM                                  │
├─────────────────────────────────────────────────────────────────────────────┤
│                                                                             │
│  ┌─────────────────┐     ┌─────────────────┐     ┌─────────────────┐       │
│  │ TerrainSampler  │────▶│ WaterFieldSystem│────▶│  OceanRenderer  │       │
│  │ (tile queries)  │     │ (texture gen)   │     │ (display)       │       │
│  └─────────────────┘     └─────────────────┘     └─────────────────┘       │
│                                   │                                         │
│                    ┌──────────────┼──────────────┐                         │
│                    ▼              ▼              ▼                         │
│              ┌──────────┐  ┌──────────┐  ┌──────────┐                      │
│              │maskTexture│  │maskBlur- │  │wakeTexture│                     │
│              │(256×256) │  │Texture   │  │(512×512) │                      │
│              │canvas    │  │(RT+blur) │  │ping-pong │                      │
│              └──────────┘  └──────────┘  └──────────┘                      │
│                                                                             │
└─────────────────────────────────────────────────────────────────────────────┘
```

**Components:**

| Component | File | Purpose |
|-----------|------|---------|
| `TerrainSampler` | `world/terrain/TerrainSampler.ts` | Abstract interface for terrain queries |
| `WorldTerrainSampler` | `world/terrain/TerrainSampler.ts` | Concrete sampler using `WorldTerrainData` |
| `WaterFieldSystem` | `world/water/WaterFieldSystem.ts` | Generates mask and wake textures |
| `OceanRenderer` | `world/OceanRenderer.ts` | Displays ocean quad with optional debug overlays |

**Texture Pipeline:**

1. **Mask Texture (256×256 canvas)**
   - Generated from terrain data via `TerrainSampler.isWater(tx, ty)`
   - White (255,255,255) = water, Black (0,0,0) = land
   - Created using `Texture.from(canvas)` for Pixi.js v8 compatibility
   - Regenerated only when window origin shifts by ≥1 tile

2. **Blurred Mask Texture (256×256 RenderTexture)**
   - Applies `BlurFilter` to mask texture
   - Strength: 6, Resolution: 0.5
   - Provides smooth water-land transitions for future shaders

3. **Wake Texture (512×512 RenderTexture, ping-pong)**
   - Ping-pong double-buffering for temporal effects
   - Decay: 0.96 alpha per frame (4% fade)
   - Stamps elliptical wake shapes based on ship velocity
   - Higher velocity = larger, more elongated stamps

**Sliding Window Algorithm:**

```typescript
updateWindowOrigin(focusWorld: Vec2): boolean {
  // Snap to tile boundaries to prevent sub-pixel jitter
  const snappedOriginX = Math.floor(idealOriginX / WORLD_TILE_SIZE) * WORLD_TILE_SIZE;
  const snappedOriginY = Math.floor(idealOriginY / WORLD_TILE_SIZE) * WORLD_TILE_SIZE;
  
  // Only shift when origin moves by ≥1 full tile
  const needsShift = Math.abs(deltaX) >= WORLD_TILE_SIZE || 
                     Math.abs(deltaY) >= WORLD_TILE_SIZE;
  
  if (needsShift) {
    this._originWorld = { x: snappedOriginX, y: snappedOriginY };
    return true;  // Triggers texture regeneration
  }
  return false;
}
```

**Key Design Decisions:**

| Decision | Rationale |
|----------|-----------|
| Tile-aligned origin | Prevents sub-pixel jitter when window shifts |
| 1-tile shift threshold | Reduces regeneration frequency while maintaining coverage |
| Canvas-based mask | `Texture.from(canvas)` is the reliable Pixi.js v8 pattern |
| Separate blur pass | Allows mask to be used raw or blurred as needed |
| Ping-pong wake | Enables temporal decay without texture copy overhead |

**Debug Overlays:**

Controlled via constants in `packages/shared/src/constants.ts`:

| Constant | Default | Effect |
|----------|---------|--------|
| `DEBUG_SHOW_MASK_BLUR` | `false` | Shows blurred mask overlay on ocean |
| `DEBUG_SHOW_WAKE` | `false` | Shows wake texture overlay |
| `DEBUG_OVERLAY_ALPHA` | `0.5` | Overlay transparency |

**Integration with Scenes:**

All three scenes (DeckScene, HelmScene, LandScene) create their own `WaterFieldSystem` and `OceanRenderer`:

```typescript
// In scene enter():
const sampler = new WorldTerrainSampler(worldTerrain);
this.waterFieldSystem = new WaterFieldSystem({ sampler, renderer: ctx.app.renderer });
this.oceanRenderer = new OceanRenderer(this.waterFieldSystem, {
  debugShowMaskBlur: DEBUG_SHOW_MASK_BLUR,
  debugShowWake: DEBUG_SHOW_WAKE,
  debugOverlayAlpha: DEBUG_OVERLAY_ALPHA,
});
worldLayer.addChild(this.oceanRenderer.container);

// In scene update():
this.waterFieldSystem.update(dt, focusWorld, wakeEmitter);
this.oceanRenderer.update(dt);
```

**Future Shader Integration:**

The textures produced by `WaterFieldSystem` are designed for future water shaders:
- `maskBlurTexture`: Use as alpha mask for water effects (blur provides soft edges)
- `wakeTexture`: Sample for displacement/foam effects around moving ships
- `OceanRenderer.setOceanFilter(filter)`: Hook for applying custom water shaders

### Adding a New Renderer

1. Create file in `packages/client/src/world/`
2. Export class with `container: Container` property
3. Implement `destroy()` method for cleanup
4. Add to appropriate scene's layer hierarchy
5. Call `update(dt)` in scene's update loop if animated
6. Clean up in scene's `exit()` method

### Camera Systems

**ShipCamera** (`packages/client/src/world/ShipCamera.ts`)
- `applyWorldCamera(container, shipPose, screenCenter, zoom, panPx)`
- Sets pivot to ship world position
- Rotates container by `-heading` (world rotates opposite to ship)
- Used by DeckScene and HelmScene

**LandScene Camera:**
- North-up orientation (no rotation)
- Simple pan offset: `worldLayer.position = screenCenter - playerPos * zoom`
- Smooth pan using exponential interpolation: `alpha = 1 - exp(-dt * PAN_LERP_RATE)`

### Input Systems

**FloatingJoystick** (`packages/client/src/input/FloatingJoystick.ts`)
- Activates on touch in bottom-left quadrant
- Centers at touch start position
- Outputs normalized direction vector (clamped to unit circle)
- Deadzone threshold: 10% (`0.1`)
- Max radius: 50px
- Handles pointer events: `pointerdown`, `pointermove`, `pointerup`, `pointercancel`, `pointerleave`, `lostpointercapture`

**RowingGesture** (`packages/client/src/input/RowingGesture.ts`)
- Tracks vertical swipe velocity on left/right screen halves
- Positive velocity (swipe down) = forward stroke
- Negative velocity (swipe up) = backward stroke
- Outputs signed impulse values `[-1, 1]`

### Client Prediction & Reconciliation

**Optimistic Movement:**
- Client applies movement immediately: `pos += input * PLAYER_SPEED * dt`
- No client-side collision on land (server authoritative)
- Deck collision runs client-side for responsiveness

**Server Reconciliation:**
- On receiving `players/state`, compare server position to local
- If error > `SNAP_THRESHOLD` (32px): snap immediately
- If error > 1px: lerp toward server position at `RECONCILE_LERP_SPEED` (10/s)

**Interpolation:**
- Remote players rendered at `renderTime = now - INTERP_DELAY_MS` (100ms)
- `InterpolationBuffer` stores up to 10 snapshots
- Linear interpolation between bracketing snapshots

## Runtime Architecture (Server)

### Room Lifecycle

**ShipRoom** (`packages/server/src/rooms/ShipRoom.ts`)

**onCreate:**
1. Initialize `RoomState` with empty players, default ship
2. Initialize POI occupancy states
3. Build island index via `buildIslandIndex(worldTerrain)`
4. Place one buried treasure per island (random tile)
5. Register message handlers
6. Start simulation loop at 20 Hz

**onJoin:**
1. Create `PlayerState` with spawn position (center of deck)
2. Compute initial world coordinates from ship pose
3. Add to `state.players` MapSchema
4. Initialize input storage
5. Send `server/welcome` with session ID
6. Send `debug/treasures` if debug mode enabled
7. Send `treasure/dugSpots` with existing dug spots

**onLeave:**
1. Release any POIs occupied by player
2. Clean up chest pushing state (clear `chest.pushedBy` if player was pushing)
3. Remove from `state.players`
4. Clean up input storage and dig state

### Simulation Loop (20 Hz)

```typescript
simulationTick(dt: number): void {
  // 1. Check for completed digs
  checkCompletedDigs(now);
  
  // 2. Process chest pushing (BEFORE player movement)
  stepChestPush({ players, playerInputs, treasureChests, landCollision, dt });
  
  // 3. Update all players (skip if digging or pushing)
  players.forEach((player, sessionId) => {
    if (playerDigStates.has(sessionId)) return;  // Skip digging players
    if (player.isPushing) return;                 // Skip pushing players
    stepPlayer(player, input, dt, deckCollision, landCollision, shipPose);
  });
  
  // 4. Update ship physics
  rowingPower = stepShip(ship, rowingPower, dt);
  
  // 5. Resolve ship terrain collision
  resolveShipTerrainCollision(...);
  
  // 6. Broadcast state via custom messages
  broadcast('ship/state', { x, y, heading, vx, vy });
  broadcast('players/state', { players: [...] });
  if (treasureChests.size > 0) {
    broadcast('treasure/chestState', { chests: [...] });
  }
}
```

### Simulation Modules

| Module | File | Responsibility |
|--------|------|----------------|
| `playerSim` | `sim/playerSim.ts` | Player movement, surface-aware collision |
| `shipSim` | `sim/shipSim.ts` | Ship physics, rowing power accumulation |
| `shipTerrainCollision` | `sim/shipTerrainCollision.ts` | Multi-circle ship vs terrain |
| `collision` | `sim/collision.ts` | Circle vs tile collision (deck) |
| `landCollision` | `sim/landCollision.ts` | Circle vs terrain collision (land) |
| `docking` | `sim/docking.ts` | Compute docking state, shoreline position |
| `islandIndex` | `sim/islandIndex.ts` | BFS flood-fill island identification |
| `chestPushSim` | `sim/chestPushSim.ts` | Chest attach/detach/movement |

### Data Ownership

| Data | Authoritative | Derived | Debug-Only |
|------|---------------|---------|------------|
| Player position | Server | Client prediction | - |
| Ship position/velocity | Server | Client interpolation | - |
| Chest position | Server | Client interpolation | - |
| Buried treasure locations | Server | - | `debug/treasures` |
| Dug spots | Server | Client cache | - |
| POI occupancy | Server | Client cache | - |

## Shared Data Model & Protocol

### Colyseus Schemas

**RoomState** (`packages/server/src/state/RoomState.ts`)
```typescript
class RoomState extends Schema {
  @type({ map: PlayerState }) players = new MapSchema<PlayerState>();
  @type(ShipState) ship = new ShipState();
  @type({ map: POIOccupancy }) poiOccupancy = new MapSchema<POIOccupancy>();
  @type('string') worldId: string = 'default';
  @type(DebugState) debug = new DebugState();
  @type({ map: TreasureChestState }) treasureChests = new MapSchema<TreasureChestState>();
}
```

**PlayerState** (`packages/server/src/state/PlayerState.ts`)
```typescript
class PlayerState extends Schema {
  @type('string') id: string;
  @type('string') surface: 'ship' | 'land';
  @type('string') mode: 'walk' | 'helm';
  @type('number') deckX: number;
  @type('number') deckY: number;
  @type('number') worldX: number;
  @type('number') worldY: number;
  @type('number') lastDeckX: number;
  @type('number') lastDeckY: number;
  @type('number') heading: number;
  @type('boolean') isPushing: boolean = false;      // ◄── NEW
  @type('string') pushingChestId: string = '';      // ◄── NEW
}
```

**TreasureChestState** (`packages/server/src/state/TreasureChestState.ts`) ◄── NEW
```typescript
class TreasureChestState extends Schema {
  @type('string') id: string;        // Chest ID (typically island ID as string)
  @type('number') x: number;         // World X position
  @type('number') y: number;         // World Y position
  @type('boolean') active: boolean;  // Whether chest is active/visible
  @type('string') pushedBy: string;  // Session ID of pusher (empty if none)
}
```

**ShipState** (`packages/server/src/state/ShipState.ts`)
```typescript
class ShipState extends Schema {
  @type('number') x: number;
  @type('number') y: number;
  @type('number') heading: number;
  @type('number') vx: number;
  @type('number') vy: number;
}
```

### Network Message Types

**Client → Server:**

| Message | Fields | Description |
|---------|--------|-------------|
| `input/move` | `seq`, `move: {x, y}` | Player movement input |
| `input/row` | `seq`, `left`, `right` | Rowing impulses |
| `input/poi-interact` | `seq`, `poiId` | Request to interact with POI |
| `input/poi-release` | `seq`, `poiId` | Release POI interaction |
| `treasure/startDig` | (none) | Start digging at current position |

**Server → Client:**

| Message | Fields | Description |
|---------|--------|-------------|
| `server/welcome` | `serverTime`, `yourId` | Join confirmation |
| `server/poi-granted` | `poiId` | POI interaction granted |
| `server/poi-denied` | `poiId`, `reason` | POI interaction denied |
| `server/poi-status` | `poiId`, `occupied`, `occupiedBy` | POI occupancy broadcast |
| `ship/state` | `x`, `y`, `heading`, `vx`, `vy` | Ship state broadcast |
| `players/state` | `players: [{id, deckX, deckY, worldX, worldY, heading, mode, surface, isDigging, isPushing, pushingChestId}]` | All player positions |
| `treasure/digStart` | `tileX`, `tileY`, `durationMs` | Dig action started |
| `treasure/digResult` | `tileX`, `tileY`, `success`, `reason?` | Dig action completed |
| `treasure/dugSpots` | `spots: [{tileX, tileY}]` | All dug spots (on join) |
| `treasure/newDugSpot` | `tileX`, `tileY` | New dug spot broadcast |
| `treasure/chestState` | `chests: [{id, x, y, active, pushedBy}]` | Chest state broadcast ◄── NEW |
| `debug/treasures` | `treasures: [{islandId, tileX, tileY}]` | Debug treasure locations |

### State Sync Strategy

**Why Custom Messages Instead of Schema Replication:**
- Colyseus schema replication has issues with nested schemas (`ShipState`) and `MapSchema` (`players`)
- Workaround: broadcast state via custom messages each tick
- This adds ~50 bytes/tick overhead but ensures reliable sync

**Sync Pattern:**
1. Server modifies schema state (for persistence/queries)
2. Server broadcasts custom message with same data
3. Client listens to custom messages, ignores schema changes
4. Client caches state in `NetworkClient` for scene access

## Algorithms & "Hard Parts"

### Treasure Chest Push System ◄── NEW

**Purpose:** Allow players to push treasure chests after digging them up. Chests collide with terrain and cannot be pushed into water.

**Core Algorithm (`stepChestPush` in `chestPushSim.ts`):**

```
FOR each active chest:
  IF chest has pusher:
    1. Validate pusher still exists and is on land
    2. Check shouldDetach():
       - Input magnitude < CHEST_INPUT_DEADZONE (0.1)
       - Distance > CHEST_DETACH_DISTANCE_PX (38)
       - Input direction away from chest (dot < 0)
    3. If should detach: clear pushedBy, isPushing, pushingChestId
  
  IF chest has no pusher:
    1. Find best candidate among land players
    2. For each candidate, check canAttachToChest():
       - Distance <= PLAYER_RADIUS + CHEST_RADIUS_PX + CHEST_ATTACH_EPSILON_PX
       - Input magnitude >= CHEST_INPUT_DEADZONE
       - dot(inputDir, toChestDir) >= CHEST_ATTACH_DOT_THRESHOLD (0.4)
    3. Select candidate with highest dot, then closest distance
    4. Attach: set pushedBy, isPushing, pushingChestId
  
  IF chest has pusher (after attach/detach):
    1. Normalize input to get push direction
    2. Propose new chest position: chest + pushDir * CHEST_PUSH_SPEED_PX_S * dt
    3. Resolve terrain collision via landCollision.resolveCircle()
    4. Position player behind chest: chest - pushDir * (PLAYER_RADIUS + CHEST_RADIUS_PX + 1)
    5. Resolve player terrain collision
    6. Update player heading to face push direction
```

**Key Constants:**
| Constant | Value | Purpose |
|----------|-------|---------|
| `CHEST_RADIUS_PX` | 20 | Collision radius |
| `CHEST_PUSH_SPEED_PX_S` | 90 | Movement speed (slower than walk) |
| `CHEST_ATTACH_EPSILON_PX` | 6 | Extra attach distance tolerance |
| `CHEST_DETACH_DISTANCE_PX` | 38 | Auto-detach distance |
| `CHEST_INPUT_DEADZONE` | 0.1 | Min input to push |
| `CHEST_ATTACH_DOT_THRESHOLD` | 0.4 | Direction alignment threshold |

**Edge Cases:**
- Player disconnects while pushing → `onLeave` clears `chest.pushedBy`
- Multiple players approach chest → highest dot product wins
- Chest pushed to terrain edge → collision resolution stops chest, player sticks behind
- Player switches surface while pushing → `shouldDetach` returns true (surface !== 'land')

### Ship Terrain Collision

**Purpose:** Prevent ship from passing through islands using multi-circle collision hull.

**Collision Circles:**
```typescript
SHIP_COLLISION_CIRCLES = [
  { offsetX: 0, offsetY: -80, radius: 64 },   // Bow (narrow front)
  { offsetX: 0, offsetY: 0, radius: 96 },     // Mid (widest part)
  { offsetX: 0, offsetY: 72, radius: 96 },    // Stern (medium back)
];
```

**Algorithm (`resolveShipTerrainCollision`):**
1. For each collision circle, rotate offset by ship heading
2. Compute world position of circle center
3. Check against terrain tiles (sand = solid)
4. Find deepest penetration across all circles
5. Apply correction to ship position
6. Preserve perpendicular velocity for sliding
7. Iterate up to 4 times for multi-contact resolution

### Island Index (Flood-Fill)

**Purpose:** Identify connected sand tile components for treasure placement.

**Algorithm (`buildIslandIndex`):**
1. Initialize `islandIdGrid` with -1 (unvisited)
2. For each unvisited sand tile:
   - BFS flood-fill with 4-neighbor adjacency (N/S/E/W)
   - Assign island ID to all connected tiles
   - Collect tile list for this island
3. Return `{ islandCount, islandIdGrid, islandTiles }`

**Usage:**
- `islandIdAt(tileX, tileY, terrain, grid)` → island ID or -1
- One treasure placed per island at random tile

### Boarding POI Computation

**Purpose:** Compute dynamic POI position for boarding/disembarking based on player surface and ship position.

**Algorithm (`computeBoardingPOI`):**
1. Compute docking state via `computeDocking(shipX, shipY, terrain, DOCK_MAX_DISTANCE_PX)`
2. If not dockable, return `{ visible: false }`
3. Based on player surface:
   - **On ship:** POI at ship hull edge facing shoreline (via `getShipHullPoint`)
   - **On land:** POI at shoreline tile facing ship
4. Return `{ visible: true, poi: RuntimePOI }`

### Interpolation Buffer

**Purpose:** Smooth remote entity rendering by interpolating between server snapshots.

**Algorithm:**
1. Store snapshots with timestamp: `{ x, y, timestamp }`
2. Limit to 10 snapshots (drop oldest)
3. On render, compute `renderTime = now - INTERP_DELAY_MS`
4. Find bracketing snapshots: `older.timestamp <= renderTime <= newer.timestamp`
5. Linear interpolate: `t = (renderTime - older.timestamp) / (newer.timestamp - older.timestamp)`
6. Return `{ x: older.x + (newer.x - older.x) * t, y: ... }`

## Operational Notes

### Local Development

**Start Server:**
```bash
cd packages/server
pnpm dev
# Runs on port 2567
```

**Start Client:**
```bash
cd packages/client
pnpm dev
# Runs on port 5173, proxies /colyseus to localhost:2567
```

**Generate Terrain:**
```bash
pnpm seed:terrain > packages/shared/src/data/worldTerrain.json
# Or with options:
npx tsx scripts/seedTerrain.ts --width 200 --height 200 --islands 12 --seed 42
```

**Build All:**
```bash
pnpm build
```

### Remote Access (Cloudflare Tunnel)

```bash
cloudflared tunnel --url http://localhost:5173
```

Both HTTP and WebSocket traffic route through single tunnel. Client connects to `/colyseus` path which Vite proxies to server.

**Vite Proxy Config:**
```typescript
server: {
  proxy: {
    '/colyseus': {
      target: 'ws://localhost:2567',
      ws: true,
      changeOrigin: true,
      rewrite: (path) => path.replace(/^\/colyseus/, ''),
    },
  },
  allowedHosts: ['localhost', '.trycloudflare.com'],
}
```

### Debug Toggles

| Toggle | Location | Effect |
|--------|----------|--------|
| `DEBUG_REVEAL_TREASURE` | `ShipRoom.ts` | Sends treasure locations to clients |
| - | - | Client renders red X markers via `DebugTreasureRenderer` |

## Game Constants

| Constant | Value | Description |
|----------|-------|-------------|
| `SERVER_TICK_HZ` | 20 | Server simulation rate |
| `CLIENT_SEND_HZ` | 20 | Client input send rate |
| `TILE_SIZE` | 32 | Pixels per tile (deck) |
| `WORLD_TILE_SIZE` | 32 | World terrain tile size |
| `PLAYER_SPEED` | 150 | Movement speed (px/s) |
| `PLAYER_RADIUS` | 12 | Collision radius |
| `SNAP_THRESHOLD` | 32 | Reconciliation snap distance |
| `INTERP_DELAY_MS` | 100 | Remote entity render delay |
| `THRUST_SCALE` | 80 | Ship thrust multiplier |
| `TURN_SCALE` | 0.8 | Ship turn rate (rad/s) |
| `DRAG` | 0.98 | Velocity decay per tick |
| `MAX_SPEED` | 120 | Maximum ship speed |
| `POWER_DECAY` | 0.95 | Rowing power decay per tick |
| `DOCK_MAX_DISTANCE_PX` | 192 | Max distance for docking |
| `DOCK_INTERACT_RANGE_PX` | 48 | POI interaction range |
| `DIG_DURATION_MS` | 2000 | Time to complete dig |
| `CHEST_RADIUS_PX` | 20 | Chest collision radius |
| `CHEST_PUSH_SPEED_PX_S` | 90 | Chest push speed |
| `CHEST_ATTACH_EPSILON_PX` | 6 | Attach distance tolerance |
| `CHEST_DETACH_DISTANCE_PX` | 38 | Auto-detach distance |
| `CHEST_INPUT_DEADZONE` | 0.1 | Min input to push |
| `CHEST_ATTACH_DOT_THRESHOLD` | 0.4 | Direction alignment threshold |
| `WINDOW_TILES` | 256 | Water field sliding window size (tiles) |
| `MASK_TEX_W/H` | 256 | Mask texture dimensions (pixels) |
| `WAKE_RT_SIZE` | 512 | Wake texture dimensions (pixels) |
| `WAKE_DECAY` | 0.96 | Wake fade per frame (4% decay) |
| `MASK_BLUR_STRENGTH` | 6 | Blur filter strength |
| `MASK_BLUR_RESOLUTION` | 0.5 | Blur filter resolution |

## Ship Physics Details

### Rowing Mechanics
- Each oar (left/right) accumulates power from strokes
- Power clamped to `[-1.5, 1.5]` (MAX_POWER)
- Forward stroke (swipe down) = positive power
- Backward stroke (swipe up) = negative power
- Direction change resets accumulated power for responsiveness

### Sync Dampening
When both oars row in the same direction (trying to go straight):
- Tracks "last active" timestamp per oar
- Calculates activity level (decays over 500ms window)
- `syncFactor = leftActivity × rightActivity`
- Dampens turn differential by `(1.0 - syncFactor × 0.85)`
- Makes it easier to row straight forward

### Counter-Rowing
When oars row in opposite directions (intentional spin):
- No sync dampening applied
- Higher turn rate cap (1.3× normal)
- Immediate response to direction changes

### Thrust Calculation
```
totalPower = left + right
thrustAngle = heading - π/2  (ship points up at heading 0)
thrustMagnitude = totalPower × THRUST_SCALE × 0.6 × dt
velocity += (cos(thrustAngle), sin(thrustAngle)) × thrustMagnitude
```

### Turn Calculation
```
differential = left - right
differential *= dampenFactor  (sync dampening)
turnRate = differential × TURN_SCALE
turnRate = clamp(turnRate, -MAX_TURN_RATE, MAX_TURN_RATE)
heading += turnRate × dt
```

## Mobile Considerations

### Touch Input
- FloatingJoystick: Pointer events with capture, plus `pointerleave`/`lostpointercapture` for trackpad
- RowingGesture: Multi-touch tracking (left/right halves)
- Activation zones update on screen resize
- Zero input sent on joystick release to ensure server stops movement

### Fullscreen Support
- Fullscreen API with landscape orientation lock
- Safe area insets via CSS `env()`
- Canvas coordinates scaled for `devicePixelRatio`

### Performance
- 20 Hz simulation (both client and server)
- Rate-limited network sends
- Interpolation buffer limits (10 snapshots max)
- Velocity/power thresholds to snap to zero

## Known Limitations & Tech Debt

| Issue | Impact | Planned Fix |
|-------|--------|-------------|
| **Schema Sync Issues** | Colyseus schema replication doesn't sync reliably | Using custom message broadcasts as workaround |
| **Single Room** | All players join same ShipRoom | Future: multi-ship support |
| **No Persistence** | Game state resets on server restart | Future: save/load state |
| **Hardcoded Tilemap** | Ship deck layout is hardcoded JSON | Future: dynamic loading |
| **Single Pusher Per Chest** | Only one player can push a chest | Future: multi-pusher physics |
| **No Chest Destination** | Chests can be pushed anywhere on land | Future: ship loading mechanic |
| **Debug Mode Hardcoded** | `DEBUG_REVEAL_TREASURE = true` in code | Should use env var |

## Terrain Generation

### Terrain Seeder Script
```bash
npx tsx scripts/seedTerrain.ts > packages/shared/src/data/worldTerrain.json
```

**CLI Options:**
| Option | Default | Description |
|--------|---------|-------------|
| `--width` | 200 | Grid width in tiles |
| `--height` | 200 | Grid height in tiles |
| `--islands` | 12 | Number of islands |
| `--exclusion` | 200 | Spawn zone exclusion radius |
| `--seed` | random | Seed for reproducible generation |

**Generation Algorithm:**
1. Initialize grid with water tiles (0)
2. Calculate origin to center grid at world (0,0)
3. Place islands at random positions, avoiding spawn exclusion zone
4. Islands use noise-perturbed circles for organic shapes
5. Clear any remaining tiles in spawn zone

**Output Format:**
```json
{
  "width": 200,
  "height": 200,
  "originX": -3200,
  "originY": -3200,
  "tiles": [0, 0, 0, 1, 1, ...]
}
```

**Note:** `worldTerrain.json` is gitignored. Run seeder after cloning.
