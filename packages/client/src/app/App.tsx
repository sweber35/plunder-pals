import { useState, useCallback, useEffect } from 'react';
import { GameView } from './GameView';

export function App() {
  const [currentScene, setCurrentScene] = useState<'deck' | 'helm'>('deck');
  const [isFullscreen, setIsFullscreen] = useState(false);

  const handleSceneSwitch = useCallback(() => {
    setCurrentScene((prev) => (prev === 'deck' ? 'helm' : 'deck'));
  }, []);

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

  return (
    <div style={{ width: '100%', height: '100%', position: 'relative' }}>
      <GameView currentScene={currentScene} onSceneSwitch={handleSceneSwitch} />
      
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
        <button
          onClick={handleFullscreenToggle}
          style={{
            padding: '12px 24px',
            fontSize: '16px',
            fontWeight: 'bold',
            backgroundColor: isFullscreen ? '#6b4ad9' : '#4ad96b',
            color: '#fff',
            border: 'none',
            borderRadius: '8px',
            cursor: 'pointer',
            boxShadow: '0 2px 8px rgba(0,0,0,0.3)',
            touchAction: 'manipulation',
          }}
        >
          {isFullscreen ? 'Exit Fullscreen' : 'Fullscreen'}
        </button>
        <button
          onClick={handleSceneSwitch}
          style={{
            padding: '12px 24px',
            fontSize: '16px',
            fontWeight: 'bold',
            backgroundColor: currentScene === 'deck' ? '#4a90d9' : '#d94a4a',
            color: '#fff',
            border: 'none',
            borderRadius: '8px',
            cursor: 'pointer',
            boxShadow: '0 2px 8px rgba(0,0,0,0.3)',
            touchAction: 'manipulation',
          }}
        >
          {currentScene === 'deck' ? 'Go to Helm' : 'Go to Deck'}
        </button>
      </div>
    </div>
  );
}
