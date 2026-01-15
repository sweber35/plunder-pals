import type { Vec2 } from './math.js';

// Movement joystick state
export type MoveStickState = {
  active: boolean;
  vec: Vec2;
};

// Rowing gesture state
export type RowingState = {
  leftImpulse: number;
  rightImpulse: number;
};
