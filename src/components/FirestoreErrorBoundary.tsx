import React from 'react';

interface FirestoreErrorBoundaryProps {
  children: React.ReactNode;
}

interface FirestoreErrorBoundaryState {
  hasError: boolean;
  message: string;
}

export class FirestoreErrorBoundary extends React.Component<
  FirestoreErrorBoundaryProps,
  FirestoreErrorBoundaryState
> {
  constructor(props: FirestoreErrorBoundaryProps) {
    super(props);
    this.state = { hasError: false, message: '' };
  }

  static getDerivedStateFromError(error: Error): FirestoreErrorBoundaryState {
    return {
      hasError: true,
      message: error.message || '載入資料時發生未預期錯誤',
    };
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="p-6 bg-white border border-slate-200 rounded-xl text-slate-900 space-y-3">
          <div className="text-sm font-semibold text-rose-700">社群意見箱暫時無法連線</div>
          <p className="text-xs text-slate-600 break-words leading-relaxed">
            無法讀取或更新意見箱資料，請重新整理或重試。
          </p>
          <button
            type="button"
            onClick={() => this.setState({ hasError: false, message: '' })}
            className="px-3.5 py-1.5 rounded-lg bg-slate-900 text-white text-xs font-medium hover:bg-slate-800 transition-colors cursor-pointer"
          >
            重新嘗試
          </button>
        </div>
      );
    }
    return this.props.children;
  }
}
