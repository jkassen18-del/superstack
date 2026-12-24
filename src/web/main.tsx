import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import './styles.css';

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <main>
      <h1>Super Stack</h1>
      <p>Setup complete. Features are tracked in Linear.</p>
    </main>
  </StrictMode>,
);
