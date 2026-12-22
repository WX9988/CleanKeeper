import React from 'react';
import { RefreshCw } from 'lucide-react';

interface State {
  hasError: boolean;
  message: string;
}

export class ErrorBoundary extends React.Component<
  { children: React.ReactNode },
  State
> {
  state: State = { hasError: false, message: '' };

  static getDerivedStateFromError(error: Error): State {
    return { hasError: true, message: error?.message || '页面渲染异常' };
  }

  componentDidCatch(error: Error) {
    console.error('[CleanKeeper UI Error]', error);
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="flex h-full w-full flex-col items-center justify-center gap-3 bg-white p-8 text-center dark:bg-[#1C1C1E]">
          <div className="text-sm font-medium text-neutral-800 dark:text-neutral-200">
            页面遇到意外错误
          </div>
          <div className="max-w-md font-mono text-xs text-neutral-400">
            {this.state.message}
          </div>
          <button
            onClick={() => this.setState({ hasError: false, message: '' })}
            className="inline-flex items-center gap-1.5 rounded-xl border border-[#E2E2E7] bg-white px-4 py-2 text-xs font-medium text-neutral-800 hover:bg-neutral-50 dark:border-[#3A3A3C] dark:bg-[#2C2C2E] dark:text-white"
          >
            <RefreshCw className="h-3.5 w-3.5" />
            恢复界面
          </button>
        </div>
      );
    }
    return this.props.children;
  }
}
