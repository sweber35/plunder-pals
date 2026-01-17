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
  const gameContextRef = useRef<GameContext | null>(null);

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

  // Show interact button in deck or land scene when near an unoccupied POI
  const showInteractButton = (currentScene === 'deck' || currentScene === 'land') && nearestPOI && !isPOIOccupied;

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
