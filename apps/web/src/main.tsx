import React from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';
import { loadProduct } from './product';
import './styles.css';

// The app is loaded only after the server has said which product this is, so no screen can read the product's
// wording or sections before they are known.
void loadProduct().then(async () => {
  const { App } = await import('./App');
  createRoot(document.getElementById('root')!).render(
    <React.StrictMode>
      <BrowserRouter>
        <App />
      </BrowserRouter>
    </React.StrictMode>,
  );
});
