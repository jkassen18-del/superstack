import { Component, type ReactNode } from 'react';

/** Keeps one broken part from taking down the whole app. Tries again when `reset` changes. */
export class Boundary extends Component<{ reset: unknown; fallback: ReactNode; children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  componentDidUpdate(before: { reset: unknown }) {
    if (this.state.failed && before.reset !== this.props.reset) this.setState({ failed: false });
  }
  render() { return this.state.failed ? this.props.fallback : this.props.children; }
}
