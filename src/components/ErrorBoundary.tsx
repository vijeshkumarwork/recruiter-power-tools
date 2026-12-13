import { Component, type ErrorInfo, type ReactNode } from 'react';
import { AlertCircle, RotateCw } from 'lucide-react';

interface ErrorBoundaryProps {
  children: ReactNode;
}

interface ErrorBoundaryState {
  hasError: boolean;
}

export class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  state: ErrorBoundaryState = { hasError: false };

  static getDerivedStateFromError(): ErrorBoundaryState {
    return { hasError: true };
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    console.error('Application error caught by boundary:', error, info.componentStack);
  }

  handleReload = (): void => {
    window.location.reload();
  };

  render(): ReactNode {
    if (this.state.hasError) {
      return (
        <div className="min-h-screen rp-canvas flex items-center justify-center px-5 py-10 text-[#131b2e]">
          <div className="w-full max-w-[420px] rounded-[16px] bg-white border border-slate-200/90 shadow-[0_14px_38px_-16px_rgba(19,27,46,0.12)] p-6 sm:p-7 text-center">
            <div className="w-11 h-11 rounded-full bg-red-50 text-red-600 inline-flex items-center justify-center mx-auto">
              <AlertCircle className="w-5 h-5" aria-hidden="true" />
            </div>
            <h1 className="mt-4 text-[18px] font-bold tracking-[-0.02em] text-[#131b2e]">
              Something went wrong
            </h1>
            <p className="mt-2 text-[13.5px] leading-[1.6] text-slate-600">
              We ran into an unexpected access or connection issue. Reload the page or contact Vijesh if it keeps happening.
            </p>
            <button
              type="button"
              onClick={this.handleReload}
              className="mt-5 inline-flex items-center justify-center gap-2 rounded-[9px] bg-[#2859c5] hover:bg-[#1f4ab0] px-4.5 py-2.5 text-[13.5px] font-semibold text-white transition-colors cursor-pointer"
            >
              <RotateCw className="w-4 h-4" aria-hidden="true" />
              <span>Reload page</span>
            </button>
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}
