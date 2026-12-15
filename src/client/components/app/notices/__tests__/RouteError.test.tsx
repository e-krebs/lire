import { destroy } from "@appsignal/browser";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { afterEach, describe, expect, it, vi } from "vitest";
import { RouteError } from "client/components/app/notices/RouteError";
import { ApiError } from "client/api/client";
import { setLocalePreference } from "client/i18n/locale";
import { initErrorReporting, routePattern } from "client/utils/errorReporting";
import { server } from "test/msw";

const INGEST = "https://appsignal-endpoint.net/ingest/browser/errors";

const interceptNetwork = () => {
  const reports: unknown[] = [];
  const logs: unknown[] = [];
  const ingested: unknown[] = [];
  server.use(
    http.post("/api/report", async ({ request }) => {
      reports.push(await request.json());
      return HttpResponse.json({ reportId: "00000000" });
    }),
    http.post("/api/log", async ({ request }) => {
      logs.push(await request.json());
      return new HttpResponse(null, { status: 204 });
    }),
    http.post(INGEST, async ({ request }) => {
      ingested.push(await request.json());
      return new HttpResponse(null, { status: 200 });
    }),
  );
  return { reports, logs, ingested };
};

const error = new Error("boom");

const ui = {
  get alert() {
    return screen.getByRole("alert");
  },
  get homeLink() {
    return screen.getByRole("link", { name: "Home" });
  },
  get reloadButton() {
    return screen.getByRole("button", { name: "Reload the page" });
  },
  get reportButton() {
    return screen.getByRole("button", { name: "Send a report" });
  },
  get noteField() {
    return screen.getByLabelText("Note (optional)");
  },
  get status() {
    return screen.getByRole("status");
  },
  get queryBoom() {
    return screen.queryByText("boom");
  },
};

describe("RouteError", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
    destroy();
  });

  it("shows the title as an alert in English, without the error message", () => {
    render(<RouteError error={error} reset={vi.fn<() => void>()} />);

    expect(ui.alert).toHaveTextContent("Something went wrong.");
    expect(ui.queryBoom).not.toBeInTheDocument();
  });

  it("shows the title in French", () => {
    setLocalePreference("fr");
    render(<RouteError error={error} reset={vi.fn<() => void>()} />);

    expect(ui.alert).toHaveTextContent("Une erreur est survenue.");
    setLocalePreference("en");
  });

  it("renders the children under the button", () => {
    render(
      <RouteError error={error} reset={vi.fn<() => void>()}>
        <a href="/">Home</a>
      </RouteError>,
    );

    expect(ui.homeLink).toBeInTheDocument();
  });

  it("reloads the page from the button", () => {
    const reload = vi.fn<() => void>();
    vi.stubGlobal("location", { reload, pathname: "/" });
    render(<RouteError error={error} reset={vi.fn<() => void>()} />);

    fireEvent.click(ui.reloadButton);

    expect(reload).toHaveBeenCalledTimes(1);
  });

  it("sends the report with the note and shows the report id", async () => {
    vi.stubEnv("VITE_API_MODE", "real");
    const { reports } = interceptNetwork();
    render(<RouteError error={error} reset={vi.fn<() => void>()} />);

    fireEvent.change(ui.noteField, { target: { value: "  I clicked save  " } });
    fireEvent.click(ui.reportButton);

    await waitFor(() => {
      expect(ui.status).toHaveTextContent("Report sent. Reference: 00000000");
    });
    expect(reports).toEqual([expect.objectContaining({ note: "I clicked save", route: "/" })]);
  });

  it("keeps the request id of an API error on the report", async () => {
    vi.stubEnv("VITE_API_MODE", "real");
    const { reports } = interceptNetwork();
    const requestId = "6f1c2a3e-0000-4000-8000-000000000000";
    const apiError = new ApiError({ status: 500, code: "http", requestId });
    render(<RouteError error={apiError} reset={vi.fn<() => void>()} />);

    fireEvent.click(ui.reportButton);

    await waitFor(() => {
      expect(reports).toEqual([expect.objectContaining({ requestId })]);
    });
  });

  it("sends the error to AppSignal once the SDK runs", async () => {
    vi.stubEnv("VITE_API_MODE", "real");
    vi.stubEnv("DEV", false);
    const { ingested } = interceptNetwork();
    initErrorReporting({ key: "frontend-key", appVersion: "abc1234" });

    render(<RouteError error={error} reset={vi.fn<() => void>()} />);

    await waitFor(() => {
      expect(ingested).toHaveLength(1);
    });
  });

  describe("when resolving a route pattern", () => {
    it("maps a path to its route template", () => {
      expect(routePattern("/stream/abc")).toBe("/stream/$streamKey");
      expect(routePattern("/subscriptions/add/")).toBe("/subscriptions_/add");
    });

    it("falls back to the home route for an unknown path", () => {
      expect(routePattern("/nope/at/all")).toBe("/");
    });
  });
});
