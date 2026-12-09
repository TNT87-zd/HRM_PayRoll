import { createRoot } from 'react-dom/client';
import { BrowserRouter } from 'react-router';
import { App } from './App';
import { SessionProvider } from './auth/session';
import { ErrorBoundary } from './shared/error-boundary';
import './styles.css';
createRoot(document.getElementById('root')!).render(
  <ErrorBoundary>
    <BrowserRouter basename="/app">
      <SessionProvider>
        <App />
      </SessionProvider>
    </BrowserRouter>
  </ErrorBoundary>,
);
