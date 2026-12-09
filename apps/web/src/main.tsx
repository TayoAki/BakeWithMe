import React from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';
import { loadProduct, product } from './product';
import './styles.css';

// The app is loaded only after the server has said which product this is, so no screen can read the product's
// wording or sections before they are known.
void loadProduct().then(async () => {
  // The tab shows the product's own name and line, whichever product this server runs.
  document.title = `${product().name}: ${product().tagline?.split(':')[0] ?? ''}`.replace(/: $/, '');
  const { App } = await import('./App');
  createRoot(document.getElementById('root')!).render(
    <React.StrictMode>
      <BrowserRouter>
        <App />
      </BrowserRouter>
    </React.StrictMode>,
  );
});
