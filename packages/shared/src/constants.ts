// Server and client tick rates
export const SERVER_TICK_HZ = 20;
export const CLIENT_SEND_HZ = 20;

// Tile and player dimensions
export const TILE_SIZE = 32;
export const PLAYER_SPEED = 150; // world units per second
export const PLAYER_RADIUS = 12;
export const TEAMS = ['red', 'blue'] as const;

// Debug flag: when true, all players join same team (red); when false, balance teams
export const DEBUG_SAME_TEAM = true;

// Water field debug overlays
export const DEBUG_SHOW_MASK_BLUR = false;  // Show blurred terrain mask overlay
export const DEBUG_SHOW_WAKE = false;       // Show wake disturbance texture overlay
export const DEBUG_OVERLAY_ALPHA = 0.5;     // Debug overlay transparency (0-1)

// Water shader debug settings
export const DEBUG_WATER_SHADER_ENABLED = true;  // Enable water shader filter on ocean quad
export const DEBUG_WATER_SHADER_MODE = 17;        // Debug mode (0=normal, 15=trailWake, 17=hullWake)


// World terrain
export const WORLD_TILE_SIZE = 32; // Same as deck TILE_SIZE

// Ship collision circles (offsets from ship center, radius)
// Ship is 320x320 px, boat-shaped: narrow at bow/stern, wide in middle
export interface CollisionCircle {
  offsetX: number;  // Offset from ship center along ship's local X axis
  offsetY: number;  // Offset from ship center along ship's local Y axis (negative = bow, positive = stern)
  radius: number;
}

export const SHIP_COLLISION_CIRCLES: CollisionCircle[] = [
  { offsetX: 0, offsetY: -80, radius: 64 },   // Bow (narrow front)
  { offsetX: 0, offsetY: 0, radius: 96 },     // Mid (widest part)
  { offsetX: 0, offsetY: 72, radius: 96 },    // Stern (medium back)
];

// Network reconciliation
export const SNAP_THRESHOLD = 32; // world units
export const INTERP_DELAY_MS = 100;

// Boat physics constants
export const THRUST_SCALE = 80;  // Reduced for slower movement
export const TURN_SCALE = 0.8; // radians per second at max differential (base rate before dampening)
export const DRAG = 0.98; // velocity multiplier per tick
export const MAX_SPEED = 120;  // Reduced max speed
export const POWER_DECAY = 0.95; // power multiplier per tick (slower decay)

// Docking and land boarding constants
export const DOCK_MAX_DISTANCE_PX = 192;      // Max distance for docking
export const DOCK_INTERACT_RANGE_PX = 48;     // POI interaction range
export const SHORE_SPAWN_INSET_PX = 16;       // Inland offset for spawn
export const LAND_PLAYER_SPEED = PLAYER_SPEED; // Same speed on land as on deck
export const BOARDING_HOLD_DURATION_MS = 1500; // Time to hold for auto-boarding with chest
export const CHEST_BOARDING_RANGE_OFFSET = 16; // Extra range for boarding POI when pushing chest

// Dig action constants
export const DIG_DURATION_MS = 2000;          // Time to complete a dig action

// Treasure chest constants
export const CHEST_RADIUS_PX = 20;                                      // Chest collision radius
export const CHEST_PUSH_SPEED_PX_S = 90;                                // Push speed (slower than walk)
export const CHEST_ATTACH_EPSILON_PX = 6;                               // Extra distance for attachment
export const CHEST_DETACH_DISTANCE_PX = PLAYER_RADIUS + CHEST_RADIUS_PX + 12; // Distance to auto-detach
export const CHEST_INPUT_DEADZONE = 0.1;                                // Min input magnitude to push
export const CHEST_ATTACH_DOT_THRESHOLD = 0.4;                          // Min dot product to attach
