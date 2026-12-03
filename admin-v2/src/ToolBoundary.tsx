import { Component } from 'react';
import type { ReactNode } from 'react';
/** Optional editor/chart chunks must not take down the surrounding data forms. */
export class ToolBoundary extends Component<{ children: ReactNode; fallback: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  render() { return this.state.failed ? this.props.fallback : this.props.children; }
}
