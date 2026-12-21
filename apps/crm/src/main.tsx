import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import './styles.css';
import App from './App';
import { toast } from './lib/hooks';

// A write the backend refuses, or a part that is not built yet, says so in a toast instead of failing silently.
window.addEventListener('unhandledrejection', (e) => { const m = e.reason instanceof Error ? e.reason.message : ''; if (m) { e.preventDefault(); toast(m, 'err'); } });

createRoot(document.getElementById('root')!).render(<StrictMode><App /></StrictMode>);
