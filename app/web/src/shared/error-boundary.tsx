import { Component, type ErrorInfo, type ReactNode } from 'react';
import { AlertTriangle } from 'lucide-react';
import { Button } from './ui';

export class ErrorBoundary extends Component<{ children: ReactNode }, { error: Error | null }> {
  state: { error: Error | null } = { error: null };

  static getDerivedStateFromError(error: Error) {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error('Lỗi hiển thị không bắt được:', error, info.componentStack);
  }

  render() {
    if (!this.state.error) return this.props.children;
    return (
      <div className="flex min-h-screen flex-col items-center justify-center gap-4 p-6 text-center">
        <AlertTriangle className="size-10 text-destructive" aria-hidden="true" />
        <div className="space-y-1">
          <p className="text-lg font-semibold">Đã xảy ra lỗi khi hiển thị trang này</p>
          <p className="max-w-md text-sm text-muted-foreground">{this.state.error.message}</p>
        </div>
        <Button onClick={() => this.setState({ error: null })}>Thử lại</Button>
      </div>
    );
  }
}
