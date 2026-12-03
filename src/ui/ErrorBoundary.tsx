import { Component, ReactNode } from "react";
import { setLog } from "@/state/storage";
import { t } from "@/i18n";

type Props = {
  children: ReactNode;
  fallback?: ReactNode;
  resetKey?: string | number;
};

type State = {
  hasError: boolean;
};

export default class ErrorBoundary extends Component<Props, State> {
  constructor(props: Props) {
    super(props);
    this.state = { hasError: false };
  }

  static getDerivedStateFromError() {
    return { hasError: true };
  }

  componentDidUpdate(prevProps: Props) {
    if (this.state.hasError && prevProps.resetKey !== this.props.resetKey) {
      this.setState({ hasError: false });
    }
  }

  componentDidCatch(error: Error) {
    // sentry? TODO
    void setLog(
      t("Error"),
      `${error.name}: ${error.message}, ${error.cause}, ${error.stack}`,
    ).catch(() => undefined);
  }

  render() {
    const { children, fallback } = this.props;

    if (this.state.hasError) {
      return (
        fallback ?? (
          <div className="flex flex-col items-center justify-center flex-1 gap-3 shrink-0 w-full h-full p-4">
            <p>{t("An unexpected error occurred.")}</p>
            <button
              type="button"
              className="btn btn-sm btn-primary"
              onClick={() => this.setState({ hasError: false })}
            >
              {t("Retry")}
            </button>
          </div>
        )
      );
    }

    return children;
  }
}
