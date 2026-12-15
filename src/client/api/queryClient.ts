import { MutationCache, QueryCache, QueryClient } from "@tanstack/react-query";
import { ApiError } from "client/api/client";
import { clientLog } from "client/utils/clientLog";
import { reportWriteFailure } from "client/utils/writeFailure";

declare module "@tanstack/react-query" {
  interface Register {
    mutationMeta: { notifyOnFailure?: boolean };
  }
}

const TEN_MINUTES_MS = 10 * 60 * 1000;
const THIRTY_MINUTES_MS = 30 * 60 * 1000;
const MAX_RETRIES = 1;
const MAX_RATE_LIMIT_RETRIES = 2;
const RATE_LIMIT_FALLBACK_SECONDS = 60;
const RATE_LIMIT_CAP_MS = 2 * 60 * 1000;

const shouldRetry = (failureCount: number, error: unknown): boolean => {
  if (error instanceof ApiError && error.status === 401) return false;
  if (error instanceof ApiError && error.status === 429)
    return failureCount < MAX_RATE_LIMIT_RETRIES;
  return failureCount < MAX_RETRIES;
};

// TanStack does not export its default delay, so the same formula is repeated here.
const retryDelay = (failureCount: number, error: unknown): number => {
  if (error instanceof ApiError && error.code === "rate_limited") {
    return Math.min((error.retryAfter ?? RATE_LIMIT_FALLBACK_SECONDS) * 1000, RATE_LIMIT_CAP_MS);
  }
  return Math.min(1000 * 2 ** failureCount, 30 * 1000);
};

const logRequestFailure = (error: unknown): void => {
  const apiError = error instanceof ApiError ? error : undefined;
  const errorName =
    error instanceof Error && /^\w{1,40}$/.test(error.name) ? error.name : undefined;
  clientLog({
    level: "warn",
    event: "request_failed",
    requestId: apiError?.requestId,
    fields: { status: apiError?.status, errorName },
  });
};

const createQueryCache = (): QueryCache =>
  new QueryCache({
    onError: (error) => {
      logRequestFailure(error);
    },
  });

const createMutationCache = (): MutationCache =>
  new MutationCache({
    onError: (error, _variables, _context, mutation) => {
      logRequestFailure(error);
      if (mutation.meta?.notifyOnFailure) reportWriteFailure();
    },
  });

export const queryClient = new QueryClient({
  queryCache: createQueryCache(),
  mutationCache: createMutationCache(),
  defaultOptions: {
    queries: {
      staleTime: TEN_MINUTES_MS,
      gcTime: THIRTY_MINUTES_MS,
      refetchOnWindowFocus: false,
      refetchOnReconnect: false,
      retry: shouldRetry,
      retryDelay,
    },
  },
});
