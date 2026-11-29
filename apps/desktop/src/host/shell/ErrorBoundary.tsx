import { Component, type ErrorInfo, type ReactNode } from "react";
import { Button } from "@labkit/ui";

export class ErrorBoundary extends Component<{ children: ReactNode }, { error: Error | null }> {
  state = { error: null as Error | null };
  static getDerivedStateFromError(error: Error) { return { error }; }
  componentDidCatch(error: Error, info: ErrorInfo) { console.error("LabKit UI error", error, info.componentStack); }
  render() {
    if (this.state.error) return <div className="welcome"><div className="welcome-card" role="alert"><h1>页面遇到错误</h1><p>{this.state.error.message}</p><div className="welcome-actions"><Button variant="primary" onClick={() => window.location.reload()}>重新加载</Button><Button onClick={() => window.location.assign("#/projects")}>返回课题</Button></div></div></div>;
    return this.props.children;
  }
}
