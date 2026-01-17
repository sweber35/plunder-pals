import { useRef, useEffect } from 'react';
import { createGame, destroyGame } from '../game/createGame';
import type { GameContext } from '../game/GameContext';
import type { POI } from '@plunder-pals/shared';
import { DeckScene } from '../scenes/DeckScene';

interface GameViewProps {
  currentScene: 'deck' | 'helm';
  onSceneChange?: (scene: 'deck' | 'helm') => void;
  onNearestPOIChange?: (poi: POI | null, occupied: boolean) => void;
  gameContextRef?: React.MutableRefObject<GameContext | null>;
}

export function GameView({ currentScene, onSceneChange, onNearestPOIChange, gameContextRef: externalContextRef }: GameViewProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const internalContextRef = useRef<GameContext | null>(null);
  const gameContextRef = externalContextRef || internalContextRef;
  const onNearestPOIChangeRef = useRef(onNearestPOIChange);
  
  // Keep the ref updated
  useEffect(() => {
    onNearestPOIChangeRef.current = onNearestPOIChange;
  }, [onNearestPOIChange]);

  // Initialize Pixi application on mount
  useEffect(() => {
    if (!containerRef.current) return;

    let mounted = true;

    const initGame = async () => {
      if (!containerRef.current || !mounted) return;
      
      const ctx = await createGame(containerRef.current);
      if (mounted) {
        gameContextRef.current = ctx;
        
        // Set up scene change listener
        if (onSceneChange) {
          ctx.sceneManager.onSceneChange((sceneName) => {
            onSceneChange(sceneName as 'deck' | 'helm');
          });
        }
        
        // Set up POI callback on the deck scene
        const setupPOICallback = () => {
          const deckScene = ctx.sceneManager.getScene('deck') as DeckScene | undefined;
          if (deckScene && onNearestPOIChangeRef.current) {
            deckScene.setOnPOIStateChange(onNearestPOIChangeRef.current);
          }
        };
        
        // Set up immediately
        setupPOICallback();
        
        // Also set up when scene changes to deck
        ctx.sceneManager.onSceneChange((sceneName) => {
          if (sceneName === 'deck') {
            setTimeout(setupPOICallback, 0);
          }
        });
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

  // Handle scene changes from parent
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
