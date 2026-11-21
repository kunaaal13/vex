import { Component, type ErrorInfo, type ReactNode } from "react"

/** What an `ErrorBoundary` draws in place of children that threw; `retry` renders them again. */
export type ErrorFallback = (retry: () => void) => ReactNode

interface ErrorBoundaryProps {
  fallback: ErrorFallback
  /** Hears what threw, for the console or a report. */
  onError?: ((cause: unknown, info: ErrorInfo) => void) | undefined
  children?: ReactNode
}

interface ErrorBoundaryState {
  failed: boolean
}

/**
 * Keeps a render error inside one part of the page: the children that threw give way to
 * `fallback`, and everything around them stays mounted.
 */
export class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  override state: ErrorBoundaryState = { failed: false }

  static getDerivedStateFromError(): ErrorBoundaryState {
    return { failed: true }
  }

  override componentDidCatch(cause: unknown, info: ErrorInfo) {
    this.props.onError?.(cause, info)
  }

  retry = () => {
    this.setState({ failed: false })
  }

  override render() {
    if (this.state.failed) return this.props.fallback(this.retry)

    return this.props.children
  }
}
