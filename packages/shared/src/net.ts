// Client to Server message types
export type ClientToServer =
  | { type: 'input/move'; seq: number; move: { x: number; y: number } }
  | { type: 'input/row'; seq: number; left: number; right: number }
  | { type: 'input/poi-interact'; seq: number; poiId: string }
  | { type: 'input/poi-release'; seq: number; poiId: string }
  | { type: 'treasure/startDig' };

// Dig failure reasons
export type DigFailReason = 'not_on_land' | 'already_revealed' | 'invalid_tile' | 'already_digging';

// Server to Client message types
export type ServerToClient =
  | { type: 'server/welcome'; serverTime: number; yourId: string }
  | { type: 'server/mode'; mode: 'deck' | 'helm' }
  | { type: 'server/poi-granted'; poiId: string }
  | { type: 'server/poi-denied'; poiId: string; reason: string }
  | { type: 'server/poi-status'; poiId: string; occupied: boolean; occupiedBy: string | null }
  | { type: 'treasure/digStart'; tileX: number; tileY: number; durationMs: number }
  | { type: 'treasure/digResult'; tileX: number; tileY: number; success: boolean; reason?: DigFailReason };

// Player state data for network messages
export type PlayerStateData = {
  id: string;
  mode: 'walk' | 'helm';
  surface: 'ship' | 'land';
  shipId?: string;
  teamId?: string;
  homeShipId?: string;
  deckX: number;
  deckY: number;
  worldX: number;
  worldY: number;
  heading: number;
  isDigging?: boolean;
  isPushing?: boolean;
  pushingChestId?: string;
};

// Players state broadcast message payload
export type PlayersStateMessage = {
  players: PlayerStateData[];
};
