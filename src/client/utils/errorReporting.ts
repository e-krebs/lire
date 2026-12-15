import { type BrowserConfig, captureError, init, setTags } from "@appsignal/browser";
import { CLIENT_ROUTES } from "shared/feedsApi/telemetry";

type IncomingError = Parameters<NonNullable<BrowserConfig["beforeError"]>>[0];

const MESSAGE_MAX_LENGTH = 100;
const URL_PATTERN = /https?:\/\/\S+/g;
const EMAIL_PATTERN = /\S+@\S+/g;
const TOKEN_PATTERN = /[A-Za-z0-9_-]{20,}/g;
const ENDPOINT = "https://appsignal-endpoint.net";
const STACK_URL_PATTERN = /https?:\/\/[^\s)]+?(?=:\d+(?::\d+)?(?:[\s)]|$)|[\s)]|$)/g;
const FRAME_PATTERN = /^\s*at\s|@\S+:\d+/;

const scrubMessage = (message: string): string =>
  message
    .replace(URL_PATTERN, "<url>")
    .replace(EMAIL_PATTERN, "<redacted>")
    .replace(TOKEN_PATTERN, "<redacted>")
    .slice(0, MESSAGE_MAX_LENGTH);

// Own assets keep their origin so uploaded source maps match; other origins shrink to origin + file.
const scrubUrl = (url: string): string => {
  try {
    const { origin, pathname } = new URL(url);
    if (origin === window.location.origin) return origin + pathname;
    return `${origin}/${pathname.split("/").pop() ?? ""}`;
  } catch {
    return "<url>";
  }
};

// The header line repeats the unscrubbed message, so it is rebuilt from the scrubbed one.
const scrubStack = ({
  stack,
  errorClass,
  message,
}: {
  stack: string;
  errorClass: string | undefined;
  message: string;
}): string =>
  [
    `${errorClass ?? "Error"}: ${message}`,
    ...stack
      .split("\n")
      .filter((line) => FRAME_PATTERN.test(line))
      .map((line) => line.replace(STACK_URL_PATTERN, scrubUrl)),
  ].join("\n");

// Rebuilt from an allow-list, so a field added to the SDK later stays out until it is listed here.
const beforeError = (event: IncomingError): IncomingError => {
  const message = scrubMessage(event.message);
  return {
    message,
    error_class: event.error_class,
    filename: event.filename && scrubUrl(event.filename),
    lineno: event.lineno,
    colno: event.colno,
    stack:
      event.stack && scrubStack({ stack: event.stack, errorClass: event.error_class, message }),
  };
};

// Every route with an id segment, so the SDK reports the template instead of the path.
const redactPaths = CLIENT_ROUTES.filter((route) => route.includes("$")).map((route) =>
  route
    .split("/")
    .map((segment) =>
      segment.startsWith("$") ? `:${segment.slice(1)}` : segment.replace(/_$/, ""),
    )
    .join("/"),
);

let started = false;

export const initErrorReporting = ({
  key,
  appVersion,
}: {
  key: string | undefined;
  appVersion: string;
}): void => {
  if (!key) return;
  if (import.meta.env.VITE_API_MODE !== "real") return;
  if (import.meta.env.VITE_DEMO === "true" || import.meta.env.DEV) return;
  init({
    key,
    endpoint: ENDPOINT,
    appVersion,
    beforeError,
    beforeBreadcrumb: () => null,
    privacy: { queryParamsAllowlist: [], redactPaths },
  });
  started = true;
};

export const setLogId = (logId: string | undefined): void => {
  if (started) setTags({ logId: logId ?? "" });
};

// A route template keeps ids out of the tags; an unmatched path reports as the home route.
const routeMatchers = CLIENT_ROUTES.map((pattern) => ({
  pattern,
  test: new RegExp(
    `^${pattern
      .split("/")
      .map((segment) => (segment.startsWith("$") ? "[^/]+" : segment.replace(/_$/, "")))
      .join("/")}$`,
  ),
}));

export const routePattern = (pathname: string): (typeof CLIENT_ROUTES)[number] => {
  const path = pathname.length > 1 ? pathname.replace(/\/$/, "") : pathname;
  return routeMatchers.find(({ test }) => test.test(path))?.pattern ?? "/";
};

export const reportError = ({
  error,
  requestId,
  route,
}: {
  error: Error;
  requestId: string | undefined;
  route: string;
}): void => {
  if (!started) return;
  setTags({ requestId: requestId ?? "", route });
  captureError(error);
  setTags({ requestId: "", route: "" });
};
