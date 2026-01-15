import React from 'react';
import ReactDOM from 'react-dom/client';

function App() {
  return (
    <div style={{ width: '100%', height: '100%', background: '#1a1a2e', color: '#fff', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
      <h1>Plunder Pals - Loading...</h1>
    </div>
  );
}

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
);
