#!/usr/bin/env npx tsx
/**
 * Terrain Seeder - Generates world terrain JSON with procedurally placed islands
 * 
 * Usage: npx tsx scripts/seedTerrain.ts [options]
 * 
 * Options:
 *   --width <n>      Grid width in tiles (default: 50)
 *   --height <n>     Grid height in tiles (default: 50)
 *   --islands <n>    Number of islands to generate (default: 3)
 *   --exclusion <n>  Spawn zone exclusion radius in world units (default: 200)
 *   --seed <n>       Seed for reproducible generation (optional)
 *   --help           Display this help text
 * 
 * Output is written to stdout. Pipe to file:
 *   npx tsx scripts/seedTerrain.ts > packages/shared/src/data/worldTerrain.json
 */

// ============================================================================
// Interfaces
// ============================================================================

interface TerrainConfig {
  width: number;
  height: number;
  tileSize: number;
  islandCount: number;
  minIslandRadius: number;
  maxIslandRadius: number;
  exclusionRadius: number;
  seed?: number;
}

interface TerrainData {
  width: number;
  height: number;
  originX: number;
  originY: number;
  tiles: number[];
}

// ============================================================================
// Default Configuration
// ============================================================================

const DEFAULT_CONFIG: TerrainConfig = {
  width: 200,
  height: 200,
  tileSize: 32,
  islandCount: 8,
  minIslandRadius: 12,
  maxIslandRadius: 24,
  exclusionRadius: 200,
};

// ============================================================================
// Random Number Generation
// ============================================================================

/**
 * Mulberry32 PRNG - simple, fast, seedable
 */
function mulberry32(seed: number): () => number {
  return function() {
    let t = seed += 0x6D2B79F5;
    t = Math.imul(t ^ t >>> 15, t | 1);
    t ^= t + Math.imul(t ^ t >>> 7, t | 61);
    return ((t ^ t >>> 14) >>> 0) / 4294967296;
  };
}

function createRng(seed?: number): () => number {
  if (seed !== undefined) {
    return mulberry32(seed);
  }
  return Math.random;
}

// ============================================================================
// Island Generation
// ============================================================================

/**
 * Generates a single organic island using noise-perturbed circles
 */
function generateIsland(
  grid: number[],
  width: number,
  height: number,
  centerX: number,
  centerY: number,
  radius: number,
  rng: () => number
): void {
  // Generate noise offsets for organic shape
  const noiseAngles = 16;
  const noiseOffsets: number[] = [];
  for (let i = 0; i < noiseAngles; i++) {
    noiseOffsets.push(0.6 + rng() * 0.8); // 0.6 to 1.4 multiplier
  }

  // Fill tiles within perturbed radius
  const maxDist = Math.ceil(radius * 1.5);
  for (let dy = -maxDist; dy <= maxDist; dy++) {
    for (let dx = -maxDist; dx <= maxDist; dx++) {
      const tx = centerX + dx;
      const ty = centerY + dy;

      // Skip out of bounds
      if (tx < 0 || tx >= width || ty < 0 || ty >= height) continue;

      // Calculate distance with noise perturbation
      const dist = Math.sqrt(dx * dx + dy * dy);
      const angle = Math.atan2(dy, dx);
      const noiseIndex = Math.floor(((angle + Math.PI) / (2 * Math.PI)) * noiseAngles) % noiseAngles;
      const perturbedRadius = radius * noiseOffsets[noiseIndex];

      if (dist <= perturbedRadius) {
        grid[ty * width + tx] = 1;
      }
    }
  }
}

// ============================================================================
// Spawn Zone Protection
// ============================================================================

/**
 * Clears all tiles within exclusion radius of world origin (0,0)
 */
function clearSpawnZone(
  grid: number[],
  width: number,
  height: number,
  originX: number,
  originY: number,
  tileSize: number,
  exclusionRadius: number
): void {
  // Convert exclusion radius to tiles (with some padding)
  const exclusionTiles = Math.ceil(exclusionRadius / tileSize) + 1;

  // Find grid center (maps to world 0,0)
  const centerTileX = Math.floor(-originX / tileSize);
  const centerTileY = Math.floor(-originY / tileSize);

  // Clear tiles within exclusion radius
  for (let dy = -exclusionTiles; dy <= exclusionTiles; dy++) {
    for (let dx = -exclusionTiles; dx <= exclusionTiles; dx++) {
      const tx = centerTileX + dx;
      const ty = centerTileY + dy;

      // Skip out of bounds
      if (tx < 0 || tx >= width || ty < 0 || ty >= height) continue;

      // Calculate world distance from origin
      const worldX = originX + tx * tileSize + tileSize / 2;
      const worldY = originY + ty * tileSize + tileSize / 2;
      const dist = Math.sqrt(worldX * worldX + worldY * worldY);

      if (dist <= exclusionRadius) {
        grid[ty * width + tx] = 0;
      }
    }
  }
}

// ============================================================================
// Terrain Generation
// ============================================================================

function generateTerrain(config: TerrainConfig): TerrainData {
  const { width, height, tileSize, islandCount, minIslandRadius, maxIslandRadius, exclusionRadius, seed } = config;

  // Initialize grid with water
  const tiles: number[] = new Array(width * height).fill(0);

  // Calculate origin to center grid at world (0,0)
  const originX = -Math.floor((width * tileSize) / 2);
  const originY = -Math.floor((height * tileSize) / 2);

  // Create RNG
  const rng = createRng(seed);

  // Generate islands
  // Convert exclusion radius to tiles for spawn zone avoidance
  const exclusionTiles = Math.ceil(exclusionRadius / tileSize) + maxIslandRadius;
  const gridCenterX = Math.floor(width / 2);
  const gridCenterY = Math.floor(height / 2);

  for (let i = 0; i < islandCount; i++) {
    // Random position (avoid edges)
    const margin = maxIslandRadius + 2;
    
    // Try to find a valid position that's outside the spawn exclusion zone
    let centerX: number;
    let centerY: number;
    let attempts = 0;
    const maxAttempts = 50;
    
    do {
      centerX = margin + Math.floor(rng() * (width - 2 * margin));
      centerY = margin + Math.floor(rng() * (height - 2 * margin));
      attempts++;
      
      // Check distance from grid center (spawn zone)
      const dx = centerX - gridCenterX;
      const dy = centerY - gridCenterY;
      const distFromCenter = Math.sqrt(dx * dx + dy * dy);
      
      // Accept if outside exclusion zone or we've tried too many times
      if (distFromCenter > exclusionTiles || attempts >= maxAttempts) {
        break;
      }
    } while (true);

    // Random radius
    const radius = minIslandRadius + Math.floor(rng() * (maxIslandRadius - minIslandRadius + 1));

    generateIsland(tiles, width, height, centerX, centerY, radius, rng);
  }

  // Clear spawn zone
  clearSpawnZone(tiles, width, height, originX, originY, tileSize, exclusionRadius);

  return { width, height, originX, originY, tiles };
}

// ============================================================================
// JSON Formatting
// ============================================================================

function formatTerrainJson(data: TerrainData): string {
  const { width, height, originX, originY, tiles } = data;

  let out = '{\n';
  out += `  "width": ${width},\n`;
  out += `  "height": ${height},\n`;
  out += `  "originX": ${originX},\n`;
  out += `  "originY": ${originY},\n`;
  out += '  "tiles": [\n';

  // Output one row per line
  for (let y = 0; y < height; y++) {
    const row = tiles.slice(y * width, (y + 1) * width);
    const rowStr = '    ' + row.join(', ');
    out += rowStr + (y === height - 1 ? '\n' : ',\n');
  }

  out += '  ]\n';
  out += '}\n';

  return out;
}

// ============================================================================
// CLI
// ============================================================================

function printHelp(): void {
  console.log(`
Terrain Seeder - Generates world terrain JSON with procedurally placed islands

Usage: npx tsx scripts/seedTerrain.ts [options]

Options:
  --width <n>      Grid width in tiles (default: ${DEFAULT_CONFIG.width})
  --height <n>     Grid height in tiles (default: ${DEFAULT_CONFIG.height})
  --islands <n>    Number of islands to generate (default: ${DEFAULT_CONFIG.islandCount})
  --exclusion <n>  Spawn zone exclusion radius in world units (default: ${DEFAULT_CONFIG.exclusionRadius})
  --seed <n>       Seed for reproducible generation (optional)
  --help           Display this help text

Output is written to stdout. Pipe to file:
  npx tsx scripts/seedTerrain.ts > packages/shared/src/data/worldTerrain.json
`);
}

function parseArgs(args: string[]): TerrainConfig | null {
  const config: TerrainConfig = { ...DEFAULT_CONFIG };

  for (let i = 0; i < args.length; i++) {
    const arg = args[i];

    if (arg === '--help') {
      printHelp();
      process.exit(0);
    }

    if (arg === '--width') {
      const val = parseInt(args[++i], 10);
      if (isNaN(val) || val < 1) {
        console.error('Error: --width must be a positive integer');
        return null;
      }
      config.width = val;
    } else if (arg === '--height') {
      const val = parseInt(args[++i], 10);
      if (isNaN(val) || val < 1) {
        console.error('Error: --height must be a positive integer');
        return null;
      }
      config.height = val;
    } else if (arg === '--islands') {
      const val = parseInt(args[++i], 10);
      if (isNaN(val) || val < 0) {
        console.error('Error: --islands must be a non-negative integer');
        return null;
      }
      config.islandCount = val;
    } else if (arg === '--exclusion') {
      const val = parseInt(args[++i], 10);
      if (isNaN(val) || val < 0) {
        console.error('Error: --exclusion must be a non-negative integer');
        return null;
      }
      config.exclusionRadius = val;
    } else if (arg === '--seed') {
      const val = parseInt(args[++i], 10);
      if (isNaN(val)) {
        console.error('Error: --seed must be an integer');
        return null;
      }
      config.seed = val;
    } else if (arg.startsWith('--')) {
      console.error(`Error: Unknown argument: ${arg}`);
      console.error('Run with --help for usage information');
      return null;
    }
  }

  return config;
}

// ============================================================================
// Main
// ============================================================================

function main(): void {
  const args = process.argv.slice(2);
  const config = parseArgs(args);

  if (!config) {
    process.exit(1);
  }

  const terrain = generateTerrain(config);
  const json = formatTerrainJson(terrain);

  process.stdout.write(json);
}

main();
