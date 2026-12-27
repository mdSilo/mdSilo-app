import type { ReactNode } from "react";
import {
  useCallback,
  useContext,
  useMemo,
  createContext,
  useReducer,
  Dispatch,
} from "react";
import {
  viewEffects,
  viewReducer,
  initialState,
  ViewAction,
  ViewState,
} from "./viewReducer";
import { recordView } from "./viewHistory";

export type DispatchType = Dispatch<ViewAction>;

type CurrentView = {
  state: ViewState;
  dispatch: DispatchType;
};

const CurrentViewContext = createContext<CurrentView | undefined>(undefined);

type Props = {
  children: ReactNode;
  /** to show a view elsewhere, e.g. in another window: true if done */
  route?: (action: ViewAction) => boolean;
};

export function ProvideCurrentView({ children, route }: Props) {
  const [state, reduce] = useReducer(viewReducer, initialState);
  const dispatch = useCallback(
    (action: ViewAction) => {
      if (route?.(action)) return;
      viewEffects(action);
      recordView(action);
      reduce(action);
    },
    [route],
  );
  const value = useMemo(() => ({ state, dispatch }), [state, dispatch]);
  return (
    <CurrentViewContext.Provider value={value}>
      {children}
    </CurrentViewContext.Provider>
  );
}

/**
 * A view inside the view, e.g. the note beside the note shown: its own state,
 * and its own dispatch (to keep some views in it, the others sent on).
 */
export function ProvideInnerView({
  children,
  value,
}: {
  children: ReactNode;
  value: CurrentView;
}) {
  return (
    <CurrentViewContext.Provider value={value}>
      {children}
    </CurrentViewContext.Provider>
  );
}

export const useCurrentViewContext = () => {
  const context = useContext(CurrentViewContext);
  if (context === undefined) {
    throw new Error("useCurrentViewContext must be used within a provider");
  }
  return context;
};
