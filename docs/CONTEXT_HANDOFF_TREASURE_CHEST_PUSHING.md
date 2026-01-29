# Context Handoff Packet: Treasure Chest Pushing

> Generated: 2026-01-18 | Feature: Treasure Chest Entity + Pushing

## 1. Snapshot: What This Repo Is

- **Plunder Pals** - 2D multiplayer browser game (mobile-first)
- **Authoritative server** using Colyseus at 20 Hz tick rate
- **Three scenes:** DeckScene (ship walking), HelmScene (rowing), LandScene (island exploration)
- **Client stack:** React 18 + PixiJS 8 + TypeScript + Vite
- **Server stack:** Node.js + Colyseus + TypeScript
- **Monorepo:** `packages/client`, `packages/server`, `packages/shared`
- **State sync workaround:** Custom messages instead of Colyseus schema replication
- **Interpolation:** 100ms delay for smooth remote entity rendering
- **Key constants:** `PLAYER_SPEED=150`, `PLAYER_RADIUS=12`, `SNAP_THRESHOLD=32`

## 2. What Changed in Treasure Chest Pushing

### Player-Visible Behavior
- After successfully digging up treasure, a **treasure chest spawns** at the dig location
- Players can **push chests by walking into them** while holding joystick toward chest
- Chests move at **90 px/s** (slower than player's 150 px/s walk speed)
- Chests **collide with terrain** - cannot be pushed into water
- **Releasing joystick or walking away** detaches player from chest
- Other players see chest movement in real-time (interpolated)

### New/Changed Gameplay Loop
```
Dig success → Chest spawns at tile center → Player walks into chest →
Attach (if facing chest) → Push in input direction → Terrain collision →
Release joystick → Detach
```

## 3. Implementation Map (Where to Look)

### packages/server
| File | Responsibility | Key Symbols |
|------|----------------|-------------|
| `src/state/TreasureChestState.ts` | Chest schema definition | `TreasureChestState` |
| `src/state/PlayerState.ts` | Added push fields | `isPushing`, `pushingChestId` |
| `src/state/RoomState.ts` | Added chests map | `treasureChests: MapSchema` |
| `src/sim/chestPushSim.ts` | Push simulation logic | `stepChestPush()`, `canAttachToChest()`, `shouldDetach()` |
| `src/rooms/ShipRoom.ts` | Integration + spawn | `spawnTreasureChest()`, `simulationTick()` |

### packages/client
| File | Responsibility | Key Symbols |
|------|----------------|-------------|
| `src/world/TreasureChestRenderer.ts` | Chest rendering + interpolation | `TreasureChestRenderer`, `updateChests()` |
| `src/scenes/LandScene.ts` | Scene integration | `treasureChestRenderer`, `updateTreasureChests()` |
| `src/net/NetworkClient.ts` | Message handling | `onTreasureChests()`, `getTreasureChests()` |

### packages/shared
| File | Responsibility | Key Symbols |
|------|----------------|-------------|
| `src/constants.ts` | Chest constants | `CHEST_RADIUS_PX`, `CHEST_PUSH_SPEED_PX_S`, `CHEST_ATTACH_*`, `CHEST_DETACH_*` |

## 4. State & Networking Deltas

### Schema Changes
| Schema | Field | Type | Meaning |
|--------|-------|------|---------|
| `TreasureChestState` | `id` | string | Chest ID (island ID as string) |
| `TreasureChestState` | `x`, `y` | number | World position |
| `TreasureChestState` | `active` | boolean | Visibility flag |
| `TreasureChestState` | `pushedBy` | string | Session ID of pusher |
| `PlayerState` | `isPushing` | boolean | Currently pushing a chest |
| `PlayerState` | `pushingChestId` | string | ID of chest being pushed |
| `RoomState` | `treasureChests` | MapSchema | All chests keyed by ID |

### Message Changes
| Message | Direction | Fields | Notes |
|---------|-----------|--------|-------|
| `treasure/chestState` | S→C | `chests: [{id, x, y, active, pushedBy}]` | Broadcast each tick when chests exist |
| `players/state` | S→C | Added `isPushing`, `pushingChestId` | Existing message extended |

### Sync Strategy
- Chest state uses **custom message** (`treasure/chestState`) not schema replication
- Client caches in `NetworkClient.treasureChests`
- `TreasureChestRenderer` uses interpolation buffer (same pattern as remote players)

## 5. Critical Logic / Edge Cases

- **Attach requires facing chest:** `dot(inputDir, toChestDir) >= 0.4`
- **Attach distance:** `dist <= PLAYER_RADIUS + CHEST_RADIUS_PX + 6`
- **Detach triggers:** input < 0.1, distance > 38, or input away from chest
- **Push order matters:** `stepChestPush()` runs BEFORE `stepPlayer()` in tick
- **Pushing players skip normal movement:** checked via `player.isPushing`
- **Player sticks behind chest:** positioned at `chest - pushDir * (PLAYER_RADIUS + CHEST_RADIUS_PX + 1)`
- **Terrain collision:** both chest and player resolved via `landCollision.resolveCircle()`
- **Single pusher per chest:** first valid candidate wins (highest dot, then closest)
- **Disconnect cleanup:** `onLeave` clears `chest.pushedBy` if player was pushing
- **One chest per island:** keyed by island ID, `spawnTreasureChest` skips if exists
- **Chest spawn position:** tile center = `originX + (tileX + 0.5) * WORLD_TILE_SIZE`

## 6. How to Run & Test This Feature

### Commands
```bash
# Terminal 1: Start server
cd packages/server && pnpm dev

# Terminal 2: Start client  
cd packages/client && pnpm dev

# Open http://localhost:5173
```

### Steps to Reach Feature
1. Open game in browser
2. Sail ship near an island (within 192px of shoreline)
3. Walk to boarding POI (anchor icon on ship edge)
4. Tap "Disembark" to switch to LandScene
5. Walk around island, tap "Dig" button (top-right)
6. Wait 2 seconds for dig to complete
7. If treasure found (debug mode shows X markers), chest spawns
8. Walk into chest while holding joystick toward it
9. Push chest around, release joystick to detach

### Debug Hints
- `DEBUG_REVEAL_TREASURE = true` in `ShipRoom.ts` shows treasure locations
- Red X markers rendered by `DebugTreasureRenderer`
- Console logs: `📦 Spawned treasure chest...`, `⛏️ Player started digging...`
- Chest visual feedback: slight scale/alpha change when being pushed

## 7. Open Questions / Next Steps

### TODOs
- [ ] Multi-pusher support (combine forces from multiple players)
- [ ] Chest destination mechanic (load onto ship?)
- [ ] Chest persistence across server restarts
- [ ] Visual polish: push animation, dust particles
- [ ] Sound effects for push/attach/detach
- [ ] Property tests for push simulation (marked optional in tasks.md)

### Risks
- **Performance:** Broadcasting chest state every tick adds bandwidth
- **Desync:** If custom message lost, client chest position drifts until next message
- **Edge case:** Rapid attach/detach could cause jitter (not observed yet)
- **Mobile:** Joystick deadzone (0.1) may be too sensitive for some devices
