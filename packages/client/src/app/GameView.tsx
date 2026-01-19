import { useRef, useEffect } from 'react';
import { createGame, destroyGame } from '../game/createGame';
import type { GameContext } from '../game/GameContext';
import type { POI } from '@plunder-pals/shared';
import { DeckScene } from '../scenes/DeckScene';
import { LandScene } from '../scenes/LandScene';
import type { RuntimePOI } from '../input/POIProximityDetector';

interface GameViewProps {
  currentScene: 'deck' | 'helm' | 'land';
  onSceneChange?: (scene: 'deck' | 'helm' | 'land') => void;
  onNearestPOIChange?: (poi: POI | RuntimePOI | null, occupied: boolean, actionText?: string) => void;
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
            onSceneChange(sceneName as 'deck' | 'helm' | 'land');
          });
        }

        // Set up POI callback on scenes
        const setupPOICallbacks = () => {
          const deckScene = ctx.sceneManager.getScene('deck') as DeckScene | undefined;
          if (deckScene && onNearestPOIChangeRef.current) {
            deckScene.setOnPOIStateChange(onNearestPOIChangeRef.current);
          }

          const landScene = ctx.sceneManager.getScene('land') as LandScene | undefined;
          if (landScene && onNearestPOIChangeRef.current) {
            landScene.setOnPOIStateChange(onNearestPOIChangeRef.current);
          }
        };

        // Set up immediately
        setupPOICallbacks();

        // Also set up when scene changes
        ctx.sceneManager.onSceneChange((sceneName) => {
          if (sceneName === 'deck' || sceneName === 'land') {
            setTimeout(setupPOICallbacks, 0);
          }
        });

        // Set up player state listener for automatic scene switching
        // Track last manual scene change to avoid fighting with auto-switch
        let lastManualSceneChange = 0;
        const MANUAL_SWITCH_DEBOUNCE_MS = 500;

        ctx.sceneManager.onSceneChange(() => {
          lastManualSceneChange = Date.now();
        });

        if (ctx.netClient) {
          ctx.netClient.onPlayersState((players) => {
            const localPlayer = players.find(p => p.id === ctx.localPlayerId);
            if (!localPlayer) return;

            // Skip auto-switching if scene was manually changed recently
            if (Date.now() - lastManualSceneChange < MANUAL_SWITCH_DEBOUNCE_MS) {
              return;
            }

            const currentSceneName = ctx.sceneManager.getCurrentScene()?.name;

            // Determine target scene based on player state
            let targetScene: string;
            if (localPlayer.mode === 'helm') {
              targetScene = 'helm';
            } else if (localPlayer.surface === 'land') {
              targetScene = 'land';
            } else {
              targetScene = 'deck';
            }

            // Switch scene if needed
            if (currentSceneName !== targetScene) {
              console.log(`🎬 Auto-switching scene: ${currentSceneName} -> ${targetScene} (mode=${localPlayer.mode}, surface=${localPlayer.surface})`);
              ctx.sceneManager.setScene(targetScene);
            }
          });
        }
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

  // Handle scene changes from parent (manual override)
  useEffect(() => {
    if (gameContextRef.current?.sceneManager) {
      const currentSceneName = gameContextRef.current.sceneManager.getCurrentScene()?.name;
      if (currentSceneName !== currentScene) {
        gameContextRef.current.sceneManager.setScene(currentScene);
      }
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
