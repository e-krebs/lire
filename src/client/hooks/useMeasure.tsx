import { createContext, use, type ReactNode } from "react";

type MeasureHeight = (element: HTMLElement) => number;

const readOffsetHeight: MeasureHeight = (element) => element.offsetHeight;

const MeasureContext = createContext<MeasureHeight>(readOffsetHeight);

// jsdom lays nothing out, so a test passes the heights a browser would measure.
/** @public Set per test; production uses the default. */
export const MeasureProvider = ({
  height,
  children,
}: {
  height: MeasureHeight;
  children: ReactNode;
}) => <MeasureContext value={height}>{children}</MeasureContext>;

export const useMeasureHeight = (): MeasureHeight => use(MeasureContext);
