// Client to Server message types
export type ClientToServer =
  | { type: 'input/move'; seq: number; move: { x: number; y: number } }
  | { type: 'input/row'; seq: number; left: number; right: number };

// Server to Client message types
export type ServerToClient =
  | { type: 'server/welcome'; serverTime: number; yourId: string }
  | { type: 'server/mode'; mode: 'deck' | 'helm' };
