import React, { lazy, Suspense } from 'react';
import ReactDOM from 'react-dom/client';
import './styles/globals.css';

const isQuickCaptureMode =
  typeof window !== 'undefined' &&
  new URLSearchParams(window.location.search).get('mode') === 'quick-capture';

const loadApp = () => import('./App').then((m) => ({ default: m.App }));
const loadQuickCaptureWindow = () =>
  import('./components/quick/QuickCaptureWindow').then((m) => ({
    default: m.QuickCaptureWindow,
  }));

// Kick off the active entry chunk immediately in tick 0 so neither window pays a lazy waterfall,
// while the desktop Quick Capture window NEVER downloads or parses App/Store/SQLite/Sidebar!
if (isQuickCaptureMode) {
  void loadQuickCaptureWindow();
} else {
  void loadApp();
}

const LazyApp = lazy(loadApp);
const QuickCaptureWindow = lazy(loadQuickCaptureWindow);

interface ErrorBoundaryState {
  error: Error | null;
}

class AppErrorBoundary extends React.Component<
  { children: React.ReactNode },
  ErrorBoundaryState
> {
  state: ErrorBoundaryState = { error: null };

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return { error };
  }

  render() {
    if (this.state.error) {
      return (
        <div
          style={{
            minHeight: '100dvh',
            padding: '24px',
            display: 'flex',
            flexDirection: 'column',
            justifyContent: 'center',
            gap: '12px',
            fontFamily: 'system-ui, -apple-system, sans-serif',
            backgroundColor: '#F5F4EE',
            color: '#141413',
          }}
        >
          <h1 style={{ fontSize: '18px', fontWeight: 700, margin: 0 }}>
            MotivaCap 启动遇到异常
          </h1>
          <pre
            style={{
              fontSize: '12px',
              whiteSpace: 'pre-wrap',
              wordBreak: 'break-word',
              padding: '12px',
              borderRadius: '12px',
              backgroundColor: 'rgba(0,0,0,0.06)',
              margin: 0,
            }}
          >
            {this.state.error.message}
          </pre>
          <button
            type="button"
            onClick={() => window.location.reload()}
            style={{
              alignSelf: 'flex-start',
              padding: '8px 16px',
              borderRadius: '999px',
              border: 'none',
              backgroundColor: '#D97757',
              color: '#FFFFFF',
              fontSize: '13px',
              fontWeight: 600,
            }}
          >
            重新加载
          </button>
        </div>
      );
    }
    return this.props.children;
  }
}

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <AppErrorBoundary>
      {isQuickCaptureMode ? (
        <Suspense fallback={null}>
          <QuickCaptureWindow />
        </Suspense>
      ) : (
        <Suspense fallback={null}>
          <LazyApp />
        </Suspense>
      )}
    </AppErrorBoundary>
  </React.StrictMode>
);
