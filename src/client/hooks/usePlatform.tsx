import { createContext, use, type ReactNode } from "react";

interface Platform {
  userAgent: string;
}

const PlatformContext = createContext<Platform | null>(null);

/** @public Set per test; production uses the default. */
export const PlatformProvider = ({
  userAgent,
  children,
}: {
  userAgent: string;
  children: ReactNode;
}) => <PlatformContext value={{ userAgent }}>{children}</PlatformContext>;

export const usePlatform = (): Platform =>
  use(PlatformContext) ?? { userAgent: navigator.userAgent };
