import {Component, ReactNode, StrictMode, Suspense, lazy} from 'react';
import {createRoot} from 'react-dom/client';
import './index.css';

const App = lazy(() => import('./App.tsx'));
const CaneliaMiniApp = lazy(() =>
  import('./components/miniapp/CaneliaMiniApp.tsx').then((m) => ({default: m.CaneliaMiniApp}))
);

interface ErrorBoundaryState {
  hasError: boolean;
  message: string;
}

class RootErrorBoundary extends Component<{children: ReactNode}, ErrorBoundaryState> {
  declare props: {children: ReactNode};
  state: ErrorBoundaryState = {hasError: false, message: ''};

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return {hasError: true, message: error?.message || 'Error inesperado'};
  }

  componentDidCatch(error: Error) {
    console.error('Error crítico al cargar la aplicación:', error);
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="min-h-screen flex items-center justify-center p-6 bg-slate-50 dark:bg-[#040508] text-slate-800 dark:text-slate-100">
          <div className="max-w-md w-full rounded-2xl bg-white dark:bg-[#151821] border border-slate-200 dark:border-[#292f42] p-6 shadow-xl text-center space-y-4">
            <h2 className="text-lg font-bold">No se pudo cargar la vista</h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 break-words">
              {this.state.message}
            </p>
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="px-4 py-2 rounded-xl bg-[#F8801D] hover:bg-[#ffa04d] text-slate-950 font-bold text-xs cursor-pointer transition-colors"
            >
              Recargar aplicación
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}

const normalizedPath = (window.location.pathname || '/').replace(/\/+$/, '') || '/';
const isMiniAppRoute = normalizedPath === '/miniapp' || normalizedPath === '/chat';

if (isMiniAppRoute) {
  document.documentElement.classList.remove('dark');
  document.documentElement.classList.add('light', 'miniapp-light');
  document.documentElement.style.backgroundColor = '#F3E9DD';
  document.documentElement.style.colorScheme = 'light';
} else {
  document.documentElement.classList.add('dark');
  document.documentElement.classList.remove('light');
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <RootErrorBoundary>
      {isMiniAppRoute ? (
        <Suspense
          fallback={
            <div className="min-h-dvh flex flex-col items-center justify-center gap-3 bg-[#F3E9DD] text-[#734A2D] text-xs font-medium">
              <div className="w-7 h-7 rounded-full border-2 border-[#F8801D]/25 border-t-[#F8801D] animate-spin" />
              <span>Abriendo Asistente Canelia...</span>
            </div>
          }
        >
          <CaneliaMiniApp />
        </Suspense>
      ) : (
        <Suspense
          fallback={
            <div className="min-h-dvh flex flex-col items-center justify-center gap-3 bg-[#040508] text-slate-300 text-xs font-medium">
              <div className="w-8 h-8 rounded-full border-2 border-[#F8801D]/25 border-t-[#F8801D] animate-spin" />
              <span>Cargando Canelia...</span>
            </div>
          }
        >
          <App />
        </Suspense>
      )}
    </RootErrorBoundary>
  </StrictMode>,
);
