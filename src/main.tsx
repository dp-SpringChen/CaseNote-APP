import { createRoot } from 'react-dom/client';
import App from './App.tsx';
import { ErrorBoundary } from './components/ErrorBoundary.tsx';
import './index.css';
import { getDesktopApi } from './desktop/desktopApi';
import { flushAll } from './desktop/flushRegistry';

// Desktop: save pending edits before the window is allowed to close.
getDesktopApi()?.onFlushRequest(flushAll);

createRoot(document.getElementById('root')!).render(
  <ErrorBoundary>
    <App />
  </ErrorBoundary>
);
