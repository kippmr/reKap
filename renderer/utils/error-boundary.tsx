import React from 'react';

// Reports render errors through reKap's error dialog and log (main process). Was the Sentry boundary.
class ErrorBoundary extends React.Component<{children: React.ReactNode}> {
  componentDidCatch(error: Error, errorInfo: React.ErrorInfo) {
    console.error(error, errorInfo);

    const report = new Error(error.message);
    report.name = error.name;
    report.stack = `${error.stack ?? ''}\n\nComponent stack:${errorInfo.componentStack ?? ''}`;

    globalThis.rekap.errors.show(report, {title: 'Something went wrong'});
  }

  // `ReactNode` includes promises, so the linter would make this `async`, which React rejects (#482)
  // eslint-disable-next-line @typescript-eslint/promise-function-async
  render() {
    return this.props.children;
  }
}

export default ErrorBoundary;
