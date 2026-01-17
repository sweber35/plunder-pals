import { useState, useCallback, useEffect, useRef } from 'react';
import { GameView } from './GameView';
import { POI_ACTION_TEXT } from '@plunder-pals/shared';
import type { POI } from '@plunder-pals/shared';
import type { GameContext } from '../game/GameContext';
import { DeckScene } from '../scenes/DeckScene';
import { LandScene } from '../scenes/LandScene';
import type { RuntimePOI } from '../input/POIProximityDetector';

export function App() {
  const [currentScene, setCurrentScene] = useState<'deck' | 'helm' | 'land'>('deck');
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [nearestPOI, setNearestPOI] = useState<POI | RuntimePOI | null>(null);
  const [isPOIOccupied, setIsPOIOccupied] = useState(false);
  const [poiActionText, setPOIActionText] = useState<string | undefined>(undefined);
  const [isDigging, setIsDigging] = useState(false);
  const [digProgress, setDigProgress] = useState(0);
  const gameContextRef = useRef<GameContext | null>(null);
  const digTimerRef = useRef<number | null>(null);

  const handleFullscreenToggle = useCallback(async () => {
    try {
      if (!document.fullscreenElement) {
        await document.documentElement.requestFullscreen();
        setIsFullscreen(true);
        
        // Lock screen orientation to landscape if supported
        if (screen.orientation && 'lock' in screen.orientation) {
          try {
            await (screen.orientation as ScreenOrientation & { lock: (orientation: string) => Promise<void> }).lock('landscape');
          } catch {
            // Orientation lock not supported or failed - that's okay
          }
        }
      } else {
        await document.exitFullscreen();
        setIsFullscreen(false);
      }
    } catch (err) {
      console.error('Fullscreen error:', err);
    }
  }, []);

  // Listen for fullscreen changes (e.g., user pressing Escape)
  useEffect(() => {
    const handleFullscreenChange = () => {
      setIsFullscreen(!!document.fullscreenElement);
    };
    document.addEventListener('fullscreenchange', handleFullscreenChange);
    return () => document.removeEventListener('fullscreenchange', handleFullscreenChange);
  }, []);

  const handleNearestPOIChange = useCallback((poi: POI | RuntimePOI | null, occupied: boolean, actionText?: string) => {
    setNearestPOI(poi);
    setIsPOIOccupied(occupied);
    setPOIActionText(actionText);
  }, []);

  const handleInteract = useCallback(() => {
    const ctx = gameContextRef.current;
    if (!ctx) return;

    if (currentScene === 'deck') {
      const deckScene = ctx.sceneManager.getScene('deck') as DeckScene | undefined;
      deckScene?.interactWithNearestPOI(ctx);
    } else if (currentScene === 'land') {
      const landScene = ctx.sceneManager.getScene('land') as LandScene | undefined;
      landScene?.interactWithNearestPOI(ctx);
    }
  }, [currentScene]);

  const handleReturnToDeck = useCallback(() => {
    const ctx = gameContextRef.current;
    if (!ctx?.netClient) return;

    ctx.netClient.sendPOIRelease('wheel');
    ctx.sceneManager.setScene('deck');
  }, []);

  const handleDig = useCallback(() => {
    const ctx = gameContextRef.current;
    if (!ctx || isDigging) return;

    const landScene = ctx.sceneManager.getScene('land') as LandScene | undefined;
    if (landScene) {
      landScene.startDig(ctx);
    }
  }, [isDigging]);

  // Set up dig callbacks when land scene is active
  useEffect(() => {
    if (currentScene !== 'land') {
      setIsDigging(false);
      setDigProgress(0);
      if (digTimerRef.current) {
        cancelAnimationFrame(digTimerRef.current);
        digTimerRef.current = null;
      }
      return;
    }

    const ctx = gameContextRef.current;
    if (!ctx) return;

    const landScene = ctx.sceneManager.getScene('land') as LandScene | undefined;
    if (!landScene) return;

    // Set up dig start callback
    landScene.setOnDigStart((data) => {
      setIsDigging(true);
      setDigProgress(0);
      
      const startTime = Date.now();
      const endTime = startTime + data.durationMs;
      
      const updateProgress = () => {
        const now = Date.now();
        const progress = Math.min(1, (now - startTime) / data.durationMs);
        setDigProgress(progress);
        
        if (now < endTime) {
          digTimerRef.current = requestAnimationFrame(updateProgress);
        }
      };
      
      digTimerRef.current = requestAnimationFrame(updateProgress);
    });

    // Set up dig result callback
    landScene.setOnDigResult(() => {
      setIsDigging(false);
      setDigProgress(0);
      if (digTimerRef.current) {
        cancelAnimationFrame(digTimerRef.current);
        digTimerRef.current = null;
      }
    });

    return () => {
      landScene.setOnDigStart(null);
      landScene.setOnDigResult(null);
      if (digTimerRef.current) {
        cancelAnimationFrame(digTimerRef.current);
        digTimerRef.current = null;
      }
    };
  }, [currentScene]);

  // Get the action text for the current POI
  const getActionText = useCallback(() => {
    if (!nearestPOI) return '';
    
    // Check if it's a runtime POI with custom action text
    if (poiActionText) {
      return poiActionText;
    }
    
    // Fall back to standard POI action text
    return POI_ACTION_TEXT[nearestPOI.kind] || 'Interact';
  }, [nearestPOI, poiActionText]);

  const buttonStyle = {
    padding: '12px 24px',
    fontSize: '16px',
    fontWeight: 'bold' as const,
    backgroundColor: '#4ad96b',
    color: '#fff',
    border: 'none',
    borderRadius: '8px',
    cursor: 'pointer',
    boxShadow: '0 2px 8px rgba(0,0,0,0.3)',
    touchAction: 'manipulation' as const,
  };

  const interactButtonStyle = {
    ...buttonStyle,
    backgroundColor: '#4a90d9',
    padding: '16px 32px',
    fontSize: '18px',
  };

  const returnButtonStyle = {
    ...buttonStyle,
    backgroundColor: '#d94a4a',
  };

  const digButtonStyle = {
    ...buttonStyle,
    backgroundColor: isDigging ? '#888' : '#d9a44a',
    padding: '16px 32px',
    fontSize: '18px',
    position: 'relative' as const,
    overflow: 'hidden' as const,
  };

  // Show interact button in deck or land scene when near an unoccupied POI
  const showInteractButton = (currentScene === 'deck' || currentScene === 'land') && nearestPOI && !isPOIOccupied;

  // Show dig button on land when not near a POI
  const showDigButton = currentScene === 'land' && !nearestPOI;

  return (
    <div style={{ width: '100%', height: '100%', position: 'relative' }}>
      <GameView
        currentScene={currentScene}
        onSceneChange={setCurrentScene}
        onNearestPOIChange={handleNearestPOIChange}
        gameContextRef={gameContextRef}
      />
      
      {/* UI Overlay */}
      <div
        style={{
          position: 'absolute',
          top: 16,
          right: 16,
          zIndex: 10,
          display: 'flex',
          gap: '8px',
        }}
      >
        {/* Fullscreen button - hidden when in fullscreen */}
        {!isFullscreen && (
          <button onClick={handleFullscreenToggle} style={buttonStyle}>
            Fullscreen
          </button>
        )}

        {/* Interaction button - shown when near unoccupied POI in deck or land scene */}
        {showInteractButton && (
          <button onClick={handleInteract} style={interactButtonStyle}>
            {getActionText()}
          </button>
        )}

        {/* Dig button - shown on land when not near a POI */}
        {showDigButton && (
          <button onClick={handleDig} style={digButtonStyle} disabled={isDigging}>
            {isDigging && (
              <div
                style={{
                  position: 'absolute',
                  left: 0,
                  top: 0,
                  bottom: 0,
                  width: `${digProgress * 100}%`,
                  backgroundColor: 'rgba(255, 255, 255, 0.3)',
                  transition: 'width 50ms linear',
                }}
              />
            )}
            <span style={{ position: 'relative', zIndex: 1 }}>
              {isDigging ? 'Digging...' : 'Dig'}
            </span>
          </button>
        )}

        {/* Return button - shown in helm scene */}
        {currentScene === 'helm' && (
          <button onClick={handleReturnToDeck} style={returnButtonStyle}>
            Return to Deck
          </button>
        )}
      </div>
    </div>
  );
}
