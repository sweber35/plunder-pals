import { useRef, useEffect } from 'react';
import { createGame, destroyGame } from '../game/createGame';
import type { GameContext } from '../game/GameContext';

interface GameViewProps {
  currentScene: 'deck' | 'helm';
  onSceneSwitch: () => void;
}

export function GameView({ currentScene }: GameViewProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const gameContextRef = useRef<GameContext | null>(null);

  // Initialize Pixi application on mount
  useEffect(() => {
    if (!containerRef.current) return;

    let mounted = true;

    const initGame = async () => {
      if (!containerRef.current || !mounted) return;
      
      const ctx = await createGame(containerRef.current);
      if (mounted) {
        gameContextRef.current = ctx;
      } else {
        await destroyGame(ctx);
      }
    };

    initGame();

    return () => {
      mounted = false;
      if (gameContextRef.current) {
        destroyGame(gameContextRef.current);
        gameContextRef.current = null;
      }
    };
  }, []);

  // Handle scene changes
  useEffect(() => {
    if (gameContextRef.current?.sceneManager) {
      gameContextRef.current.sceneManager.setScene(currentScene);
    }
  }, [currentScene]);

  return (
    <div
      ref={containerRef}
      style={{
        width: '100%',
        height: '100%',
        background: '#1a1a2e',
        touchAction: 'none',
      }}
    />
  );
}
