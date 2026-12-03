import { createContext, use, type ReactNode } from "react";

type ReadVisibility = () => DocumentVisibilityState;

const readDocument: ReadVisibility = () => document.visibilityState;

const VisibilityContext = createContext<ReadVisibility>(readDocument);

export const VisibilityProvider = ({
  read,
  children,
}: {
  read: ReadVisibility;
  children: ReactNode;
}) => <VisibilityContext value={read}>{children}</VisibilityContext>;

export const useVisibility = (): ReadVisibility => use(VisibilityContext);
