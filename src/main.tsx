import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import './index.css';
import { App } from './App';
import { ErrorBoundary } from './ui/primitives/ErrorBoundary';
import { ThemeProvider } from './ui/primitives/ThemeContext';

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ThemeProvider>
      <ErrorBoundary sectionName="ANANTA AI">
        <App />
      </ErrorBoundary>
    </ThemeProvider>
  </StrictMode>,
);
