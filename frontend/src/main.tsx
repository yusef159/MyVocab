import React, { useLayoutEffect } from 'react';
import ReactDOM from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';
import App from './App';
import { installPullToRefresh } from './pullToRefresh';
import './index.css';

class StartupBoundary extends React.Component<{
  onError: (error: unknown) => void;
  children: React.ReactNode;
}, { failed: boolean }> {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  componentDidCatch(error: unknown) {
    this.props.onError(error);
  }

  render() {
    return this.state.failed ? null : this.props.children;
  }
}

function StartupApp({ onReady }: { onReady: () => void }) {
  useLayoutEffect(onReady, [onReady]);
  return <App />;
}

export function mount(onReady: () => void, onError: (error: unknown) => void) {
  installPullToRefresh({
    canStart: () => window.location.pathname !== '/scan',
    confirmRefresh: () => window.location.pathname === '/'
      || window.confirm('Reload MyVocab? Unsaved changes or an in-progress session may be lost.'),
  });

  ReactDOM.createRoot(document.getElementById('root')!).render(
    <React.StrictMode>
      <StartupBoundary onError={onError}>
        <BrowserRouter>
          <StartupApp onReady={onReady} />
        </BrowserRouter>
      </StartupBoundary>
    </React.StrictMode>
  );
}
