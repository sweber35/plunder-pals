import { useState, useCallback } from 'react';
import { GameView } from './GameView';

export function App() {
  const [currentScene, setCurrentScene] = useState<'deck' | 'helm'>('deck');

  const handleSceneSwitch = useCallback(() => {
    setCurrentScene((prev) => (prev === 'deck' ? 'helm' : 'deck'));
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
        }}
      >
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
