import type { ErrorComponentProps } from "@tanstack/react-router";
import { type ReactNode, useEffect, useState } from "react";
import { ApiError, sendReport } from "client/api/client";
import { useT } from "client/i18n/useT";
import { clientLog } from "client/utils/clientLog";
import { reportError, routePattern } from "client/utils/errorReporting";

const NOTE_MAX_LENGTH = 500;

type ReportStatus = "idle" | "sending" | "sent" | "failed";

export const RouteError = ({ error, children }: ErrorComponentProps & { children?: ReactNode }) => {
  const { shell } = useT();
  const [note, setNote] = useState("");
  const [status, setStatus] = useState<ReportStatus>("idle");
  const [reportId, setReportId] = useState<string>();
  const requestId = error instanceof ApiError ? error.requestId : undefined;
  const [route] = useState(() => routePattern(window.location.pathname));

  useEffect(() => {
    const cause = error instanceof Error ? error : new Error(String(error));
    clientLog({
      level: "error",
      event: "render_failed",
      requestId,
      fields: { route, errorName: cause.name },
    });
    reportError({ error: cause, requestId, route });
  }, [error, requestId, route]);

  const send = async () => {
    setStatus("sending");
    try {
      const answer = await sendReport({
        requestId,
        code: "render_failed",
        route,
        appVersion: import.meta.env.VITE_APP_VERSION ?? "dev",
        note: note.trim() || undefined,
      });
      setReportId(answer.reportId);
      setStatus("sent");
    } catch {
      setStatus("failed");
    }
  };

  return (
    <div className="flex min-h-full flex-col items-center justify-center gap-4 p-6 text-center">
      <span aria-hidden="true" className="text-5xl leading-none">
        ⚠️
      </span>
      <p role="alert" className="max-w-72 text-base font-medium text-ink">
        {shell.routeErrorTitle}
      </p>
      <button
        type="button"
        onClick={() => {
          window.location.reload();
        }}
        className="rounded-md bg-accent px-4 py-2 text-sm font-medium text-on-accent focus-visible:outline-2 focus-visible:outline-accent"
      >
        {shell.routeErrorReload}
      </button>
      <form
        className="flex w-full max-w-72 flex-col gap-2 text-start"
        onSubmit={(event) => {
          event.preventDefault();
          void send();
        }}
      >
        <label htmlFor="route-error-note" className="text-sm text-muted">
          {shell.routeErrorNoteLabel}
        </label>
        <textarea
          id="route-error-note"
          value={note}
          maxLength={NOTE_MAX_LENGTH}
          rows={3}
          onChange={(event) => {
            setNote(event.target.value);
          }}
          className="rounded-md border border-hairline bg-surface px-3 py-2 text-sm text-ink focus-visible:outline-2 focus-visible:outline-accent"
        />
        <p className="text-xs text-muted">{shell.routeErrorPrivacy}</p>
        <button
          type="submit"
          disabled={status === "sending"}
          className="rounded-md border border-hairline px-4 py-2 text-sm font-medium text-ink focus-visible:outline-2 focus-visible:outline-accent"
        >
          {shell.routeErrorReport}
        </button>
      </form>
      {status === "sent" && reportId && (
        <p role="status" className="text-sm text-muted">
          {shell.routeErrorReportSent({ id: reportId })}
        </p>
      )}
      {status === "failed" && (
        <p role="alert" className="text-sm text-danger">
          {shell.routeErrorReportFailed}
        </p>
      )}
      {children}
    </div>
  );
};
