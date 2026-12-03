import { act, fireEvent, render, renderHook, waitFor } from "@testing-library/react";
import type { RenderResult } from "@testing-library/react";
import {
  RouterProvider,
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
} from "@tanstack/react-router";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { InfiniteData } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { http, HttpResponse } from "msw";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { EntryPage } from "shared/feedsApi/types";
import { resetFixtureState } from "client/api/adapters/fixture";
import { FAKE_USER_ID } from "client/api/adapters/fakeNewsblur";
import { markQueue } from "client/api/markQueue";
import { getStreamEntries } from "client/api/client";
import { keys } from "client/api/keys";
import { useMark } from "client/api/queries";
import { fixtureBackend } from "test/fixtureBackend";
import { server } from "test/msw";
import { setViewPrefs, useViewPrefs } from "client/utils/viewPrefs";
import { MosaicGrid } from "../MosaicGrid";
import { stubGetter, stubMethod } from "test/stubProperty";

const ui = {
  async unreadToggles(view: RenderResult) {
    return view.findAllByRole("button", { name: "Mark as read" });
  },
  refreshButton(view: RenderResult) {
    return view.getByRole("button", { name: "Refresh" });
  },
  async shortQueryHint(view: RenderResult) {
    return view.findByText(/Type at least \d+ characters to search\./);
  },
  clearSearchLink(view: RenderResult) {
    return view.getByRole("link", { name: "Clear search" });
  },
  async noMatch(view: RenderResult) {
    return view.findByText("No articles match “zzzzzzzz”.");
  },
  showAllLink(view: RenderResult) {
    return view.getByRole("link", { name: "Show all articles" });
  },
  loadingMore(view: RenderResult) {
    return view.queryByRole("status", { name: "Loading more articles" });
  },
  async findLoadingMore(view: RenderResult) {
    return view.findByRole("status", { name: "Loading more articles" });
  },
  pane(view: RenderResult) {
    return view.getByTestId("pane");
  },
  async findSkeleton(view: RenderResult) {
    return view.findByRole("status", { name: "Loading articles" });
  },
  skeleton(view: RenderResult) {
    return view.queryByRole("status", { name: "Loading articles" });
  },
  queryEmptyState(view: RenderResult) {
    return view.queryByText("Nothing to read here.");
  },
  leadingCard(view: RenderResult) {
    return view.getByTestId("leading");
  },
  links(view: RenderResult) {
    return view.getAllByRole("link");
  },
  firstEntry(view: RenderResult) {
    return view.container.querySelector<HTMLElement>("[data-entry-id]");
  },
};

const newQueryClient = () => new QueryClient({ defaultOptions: { queries: { retry: false } } });

// jsdom has no IntersectionObserver; the grid only uses it to page in more entries.
class NoIntersectionObserver {
  observe(): void {}
  disconnect(): void {}
}

const setup = ({
  client,
  observer = NoIntersectionObserver,
  query,
  pane = false,
  readerOpen = false,
  leading,
}: {
  client: QueryClient;
  observer?: unknown;
  query?: string;
  pane?: boolean;
  readerOpen?: boolean;
  leading?: ReactNode;
}) => {
  vi.stubGlobal("IntersectionObserver", observer);
  const rootRoute = createRootRoute();
  const streamRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: "/",
    component: function StreamView() {
      const { unread } = useViewPrefs();
      return (
        <MosaicGrid
          streamKey="all"
          unreadOnly={unread}
          ranked="newest"
          query={query}
          readerOpen={readerOpen}
          leading={leading}
        />
      );
    },
  });
  const router = createRouter({
    routeTree: rootRoute.addChildren([streamRoute]),
    history: createMemoryHistory({ initialEntries: ["/"] }),
  });
  const view = render(
    <QueryClientProvider client={client}>
      {pane ? (
        <div className="scroll-pane" data-testid="pane">
          <RouterProvider router={router} />
        </div>
      ) : (
        <RouterProvider router={router} />
      )}
    </QueryClientProvider>,
  );
  const card = (entryId: string) =>
    view.container.querySelector(`[data-entry-id="${CSS.escape(entryId)}"]`);
  return { view, card, router };
};

// jsdom reports every layout box as 0, so the bottom edge needs the numbers planted.
const atBottom = (view: RenderResult) => {
  const pane = ui.pane(view);
  const scrollTo = vi.fn<() => void>();
  for (const [key, value] of Object.entries({
    scrollTop: 500,
    clientHeight: 500,
    scrollHeight: 1000,
    scrollTo,
  })) {
    Object.defineProperty(pane, key, { value, writable: true, configurable: true });
  }
  return { pane, scrollTo };
};

const touch = ({ type, y }: { type: string; y: number }): Event => {
  const event = new Event(type, { bubbles: true, cancelable: true });
  const list = type === "touchend" ? [] : [{ clientX: 0, clientY: y }];
  Object.defineProperty(event, "touches", { value: list });
  return event;
};

// A last page and a first page before it, in a cache that never goes stale on its own.
const seedTwoPages = async ({
  client,
  count,
  more = false,
}: {
  client: QueryClient;
  count: number | undefined;
  more?: boolean;
}) => {
  const params = { streamKey: "all", unreadOnly: true, order: "newest", count } as const;
  const first = await getStreamEntries(params);
  const second = await getStreamEntries({ ...params, cursor: first.cursor });
  client.setQueryData<InfiniteData<EntryPage, string | undefined>>(keys.stream(params), {
    pages: [first, { ...second, cursor: more ? "next" : undefined }],
    pageParams: [undefined, first.cursor],
  });
  return { total: first.items.length + second.items.length };
};

const firstUnreadCard = async (view: RenderResult) => {
  const [toggle] = await ui.unreadToggles(view);
  const entryId = toggle.closest<HTMLElement>("[data-entry-id]")?.dataset.entryId;
  if (entryId === undefined) throw new Error("no unread card to mark");
  return { toggle, entryId };
};

const closed = async (card: (entryId: string) => Element | null, entryId: string) => {
  await waitFor(() => {
    expect(card(entryId)).toBeNull();
  });
  return true;
};

describe("MosaicGrid", () => {
  beforeEach(async () => {
    await markQueue.setUser({ userId: FAKE_USER_ID });
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  it("asks for more characters, and clears the search, when the query is too short", async () => {
    vi.stubEnv("VITE_API_MODE", "mock");
    resetFixtureState();
    const { view, router } = setup({ client: newQueryClient(), query: "a" });

    expect(await ui.shortQueryHint(view)).toBeInTheDocument();
    const clear = ui.clearSearchLink(view);
    expect(clear).toHaveAttribute("href", "/");
    expect(router.state.location.pathname).toBe("/");
  });

  it("offers to clear the search and show all articles when nothing matches", async () => {
    vi.stubEnv("VITE_API_MODE", "mock");
    resetFixtureState();
    const { view } = setup({ client: newQueryClient(), query: "zzzzzzzz" });

    await ui.noMatch(view);
    expect(ui.clearSearchLink(view)).toHaveAttribute("href", "/");
    expect(ui.showAllLink(view)).toHaveAttribute("href", "/stream/all?unread=false");
  });

  it("closes a card marked read, and keeps it gone after the grid remounts", async () => {
    vi.stubEnv("VITE_API_MODE", "mock");
    resetFixtureState();
    const client = newQueryClient();

    const first = setup({ client });
    const { toggle, entryId } = await firstUnreadCard(first.view);
    fireEvent.click(toggle);
    await closed(first.card, entryId);
    first.view.unmount();

    const second = setup({ client });
    await ui.unreadToggles(second.view);
    expect(second.card(entryId)).toBeNull();
  });

  it("closes a card marked read outside the grid", async () => {
    vi.stubEnv("VITE_API_MODE", "mock");
    resetFixtureState();
    const client = newQueryClient();
    const { view, card } = setup({ client });
    const { entryId } = await firstUnreadCard(view);

    const wrapper = ({ children }: { children: ReactNode }) => (
      <QueryClientProvider client={client}>{children}</QueryClientProvider>
    );
    const { result } = renderHook(() => useMark(), { wrapper });
    act(() => {
      result.current.mutate({ entryIds: [entryId], read: true });
    });

    expect(await closed(card, entryId)).toBe(true);
  });

  it("keeps the card when the request to mark it read fails", async () => {
    vi.stubEnv("VITE_API_MODE", "real");
    let release = (): void => {};
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    server.use(fixtureBackend);
    server.use(
      http.post("/api/entries/mark", async () => {
        await held;
        return HttpResponse.json({ error: "boom" }, { status: 400 });
      }),
    );
    resetFixtureState();
    const { view, card } = setup({ client: newQueryClient() });
    const { toggle, entryId } = await firstUnreadCard(view);

    fireEvent.click(toggle);
    await closed(card, entryId);
    void markQueue.flush();
    release();

    await waitFor(() => {
      expect(card(entryId)).not.toBeNull();
    });
  });

  it("shows an entry marked unread elsewhere again when the view mounts", async () => {
    vi.stubEnv("VITE_API_MODE", "mock");
    resetFixtureState();
    const client = newQueryClient();

    const first = setup({ client });
    const { toggle, entryId } = await firstUnreadCard(first.view);
    fireEvent.click(toggle);
    await closed(first.card, entryId);
    first.view.unmount();

    const wrapper = ({ children }: { children: ReactNode }) => (
      <QueryClientProvider client={client}>{children}</QueryClientProvider>
    );
    const { result } = renderHook(() => useMark(), { wrapper });
    await act(async () => {
      await result.current.mutateAsync({ entryIds: [entryId], read: false });
    });

    const second = setup({ client });
    await waitFor(() => {
      expect(second.card(entryId)).not.toBeNull();
    });
  });

  it("keeps the entry in the all-articles cache when unread-only is toggled off mid-leave", async () => {
    vi.stubEnv("VITE_API_MODE", "mock");
    resetFixtureState();
    const client = newQueryClient();

    const { view, card } = setup({ client });
    const { toggle, entryId } = await firstUnreadCard(view);
    fireEvent.click(toggle);

    act(() => {
      setViewPrefs({ unread: false });
    });
    await waitFor(() => {
      expect(card(entryId)).not.toBeNull();
    });
    const all = client.getQueryData<InfiniteData<EntryPage>>(
      keys.stream({
        streamKey: "all",
        unreadOnly: false,
        order: "newest",
        count: 24,
      }),
    );
    expect(all?.pages.flatMap((page) => page.items).some((item) => item.id === entryId)).toBe(true);
    expect(card(entryId)).not.toBeNull();
  });

  it("pages past a first page read before mount to the unread entries after it", async () => {
    vi.stubEnv("VITE_API_MODE", "mock");
    resetFixtureState();
    // No refetch on mount, or the first page would come back unread from the fixtures.
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false, staleTime: Number.POSITIVE_INFINITY } },
    });
    const queryKey = keys.stream({
      streamKey: "all",
      unreadOnly: true,
      order: "newest",
      count: 24,
    });
    const firstPage = await getStreamEntries({
      streamKey: "all",
      unreadOnly: true,
      order: "newest",
      count: 24,
    });
    expect(firstPage.cursor).toBeDefined();
    client.setQueryData<InfiniteData<EntryPage, string | undefined>>(queryKey, {
      pages: [{ ...firstPage, items: firstPage.items.map((item) => ({ ...item, unread: false })) }],
      pageParams: [undefined],
    });

    // The sentinel never reports in view, as below a skeleton taller than the pane: the grid pages
    // on its own.
    const { view, card } = setup({ client });
    const { entryId } = await firstUnreadCard(view);
    expect(firstPage.items.some((item) => item.id === entryId)).toBe(false);
    for (const item of firstPage.items) expect(card(item.id)).toBeNull();
    expect(ui.queryEmptyState(view)).toBeNull();
  });

  it("shows a row of skeleton tiles while the next page loads, and drops it when the page lands", async () => {
    vi.stubEnv("VITE_API_MODE", "real");
    let release = (): void => {};
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    server.use(fixtureBackend);
    server.use(
      http.get("/api/streams/:streamKey/entries", async ({ request }) => {
        // Returning nothing falls through to the fixture backend once released.
        if (new URL(request.url).searchParams.has("cursor")) await held;
      }),
    );
    resetFixtureState();
    const callbacks: Array<(records: Array<{ isIntersecting: boolean }>) => void> = [];
    class ReportingIntersectionObserver {
      constructor(callback: (records: Array<{ isIntersecting: boolean }>) => void) {
        callbacks.push(callback);
      }
      observe(): void {}
      disconnect(): void {}
    }
    const { view } = setup({ client: newQueryClient(), observer: ReportingIntersectionObserver });
    await ui.unreadToggles(view);
    expect(ui.loadingMore(view)).toBeNull();

    act(() => {
      callbacks.at(-1)?.([{ isIntersecting: true }]);
    });
    expect(await ui.findLoadingMore(view)).toBeInTheDocument();

    release();
    await waitFor(() => {
      expect(ui.loadingMore(view)).toBeNull();
    });
  });

  it("pages in more when the end sentinel comes into view, and a refresh trims back to one page", async () => {
    vi.stubEnv("VITE_API_MODE", "mock");
    resetFixtureState();
    const callbacks: Array<(records: Array<{ isIntersecting: boolean }>) => void> = [];
    class ReportingIntersectionObserver {
      constructor(callback: (records: Array<{ isIntersecting: boolean }>) => void) {
        callbacks.push(callback);
      }
      observe(): void {}
      disconnect(): void {}
    }
    const { items } = await getStreamEntries({
      streamKey: "all",
      unreadOnly: true,
      order: "newest",
      count: 24,
    });
    const { view } = setup({ client: newQueryClient(), observer: ReportingIntersectionObserver });
    const cards = () => view.container.querySelectorAll("[data-entry-id]").length;
    await waitFor(() => {
      expect(cards()).toBe(items.length);
    });

    act(() => {
      callbacks.at(-1)?.([{ isIntersecting: true }]);
    });
    await waitFor(() => {
      expect(cards()).toBeGreaterThan(items.length);
    });

    fireEvent.click(ui.refreshButton(view));
    await waitFor(() => {
      expect(cards()).toBe(items.length);
    });
  });

  describe("when the list is pulled up at its end", () => {
    let hold = false;
    const setupAtEnd = async () => {
      vi.stubEnv("VITE_API_MODE", "real");
      server.use(
        fixtureBackend,
        http.get("/api/streams/:streamKey/entries", async () => {
          if (!hold) return;
          await new Promise(() => {});
        }),
      );
      resetFixtureState();
      hold = false;
      const client = new QueryClient({
        defaultOptions: { queries: { retry: false, staleTime: Number.POSITIVE_INFINITY } },
      });
      const { total } = await seedTwoPages({ client, count: 24 });
      const { view } = setup({ client, pane: true });
      const { pane, scrollTo } = atBottom(view);
      const cards = () => view.container.querySelectorAll("[data-entry-id]").length;
      await waitFor(() => {
        expect(cards()).toBe(total);
      });
      return { view, pane, scrollTo, cards, total };
    };

    it("refreshes like the top pull: trims to the first page and scrolls to the top", async () => {
      const { pane, scrollTo, cards, total } = await setupAtEnd();

      fireEvent(pane, touch({ type: "touchstart", y: 300 }));
      const move = touch({ type: "touchmove", y: 100 });
      fireEvent(pane, move);
      expect(move.defaultPrevented).toBe(true);
      fireEvent(pane, touch({ type: "touchend", y: 100 }));

      await waitFor(() => {
        expect(cards()).toBeGreaterThan(0);
        expect(cards()).toBeLessThan(total);
      });
      expect(scrollTo).toHaveBeenCalledWith({ top: 0 });
    });

    it("does not arm the pull while a refresh is fetching", async () => {
      const { view, pane } = await setupAtEnd();
      hold = true;
      fireEvent.click(ui.refreshButton(view));
      await waitFor(() => {
        expect(ui.refreshButton(view)).toHaveAttribute("aria-busy", "true");
      });

      fireEvent(pane, touch({ type: "touchstart", y: 300 }));
      const move = touch({ type: "touchmove", y: 100 });
      fireEvent(pane, move);
      expect(move.defaultPrevented).toBe(false);
    });
  });

  it("refreshes from a bottom pull when nothing matches", async () => {
    vi.stubEnv("VITE_API_MODE", "real");
    server.use(fixtureBackend);
    resetFixtureState();
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false, staleTime: Number.POSITIVE_INFINITY } },
    });
    const { view } = setup({ client, query: "zzzzzzzz", pane: true });
    await ui.noMatch(view);
    const { pane } = atBottom(view);

    let requests = 0;
    const count = ({ request }: { request: Request }) => {
      if (new URL(request.url).pathname.endsWith("/entries")) requests += 1;
    };
    server.events.on("request:start", count);
    try {
      fireEvent(pane, touch({ type: "touchstart", y: 300 }));
      const move = touch({ type: "touchmove", y: 100 });
      fireEvent(pane, move);
      expect(move.defaultPrevented).toBe(true);
      fireEvent(pane, touch({ type: "touchend", y: 100 }));
      await waitFor(() => {
        expect(requests).toBeGreaterThan(0);
      });
    } finally {
      server.events.removeListener("request:start", count);
    }
  });

  describe("when the first page is refetched", () => {
    let release = () => {};
    let requests: URL[] = [];
    const hold = () => {
      const gate = new Promise<void>((resolve) => {
        release = resolve;
      });
      server.use(
        http.get("/api/streams/:streamKey/entries", async ({ request }) => {
          requests.push(new URL(request.url));
          await gate;
        }),
        fixtureBackend,
      );
    };
    const open = async ({
      readerOpen = false,
      more = false,
    }: { readerOpen?: boolean; more?: boolean } = {}) => {
      // The phone tier asks for the server's default page size.
      const count = readerOpen ? undefined : 24;
      vi.stubEnv("VITE_API_MODE", "real");
      server.use(fixtureBackend);
      resetFixtureState();
      requests = [];
      const client = new QueryClient({
        defaultOptions: { queries: { retry: false, staleTime: Number.POSITIVE_INFINITY } },
      });
      const { total } = await seedTwoPages({ client, count, more });
      const callbacks: Array<(records: Array<{ isIntersecting: boolean }>) => void> = [];
      class ReportingIntersectionObserver {
        callback: (records: Array<{ isIntersecting: boolean }>) => void;
        constructor(callback: (records: Array<{ isIntersecting: boolean }>) => void) {
          this.callback = callback;
          callbacks.push(callback);
        }
        observe(): void {}
        disconnect(): void {
          const index = callbacks.indexOf(this.callback);
          if (index !== -1) callbacks.splice(index, 1);
        }
      }
      const grid = setup({
        client,
        pane: true,
        readerOpen,
        observer: ReportingIntersectionObserver,
      });
      const cards = () => grid.view.container.querySelectorAll("[data-entry-id]").length;
      await waitFor(() => {
        expect(cards()).toBe(total);
      });
      return { ...grid, client, cards, total, callbacks };
    };
    // Hidden for over a minute, then visible again.
    const returnToTheApp = () => {
      const now = Date.now();
      let clock = now;
      const show = (next: DocumentVisibilityState) => {
        stubGetter({ target: document, key: "visibilityState", value: next });
      };
      stubMethod({ target: Date, key: "now", impl: () => clock });
      show("hidden");
      document.dispatchEvent(new Event("visibilitychange"));
      clock = now + 61_000;
      show("visible");
      document.dispatchEvent(new Event("visibilitychange"));
    };

    // jsdom has no Element.scrollTo.
    beforeEach(() => {
      Object.defineProperty(Element.prototype, "scrollTo", {
        value: () => {},
        configurable: true,
        writable: true,
      });
    });

    afterEach(() => {
      release();
      vi.restoreAllMocks();
      Reflect.deleteProperty(Element.prototype, "scrollTo");
    });

    it("shows the skeleton in place of the grid, then the new first page", async () => {
      const { view, cards, total } = await open();
      hold();

      fireEvent.click(ui.refreshButton(view));

      expect(await ui.findSkeleton(view)).toBeInTheDocument();
      expect(cards()).toBe(0);
      expect(ui.pane(view)).toHaveAttribute("data-skeleton");
      expect(ui.refreshButton(view)).toBeInTheDocument();

      release();
      await waitFor(() => {
        expect(cards()).toBeGreaterThan(0);
      });
      expect(cards()).toBeLessThan(total);
      expect(ui.skeleton(view)).toBeNull();
      expect(ui.pane(view)).not.toHaveAttribute("data-skeleton");
    });

    it("hides the pane's scrollbar during the first load too, and not after", async () => {
      vi.stubEnv("VITE_API_MODE", "real");
      resetFixtureState();
      hold();
      const { view } = setup({ client: newQueryClient(), pane: true });

      expect(await ui.findSkeleton(view)).toBeInTheDocument();
      expect(ui.pane(view)).toHaveAttribute("data-skeleton");

      server.use(fixtureBackend);
      release();
      await ui.unreadToggles(view);
      expect(ui.pane(view)).not.toHaveAttribute("data-skeleton");
    });

    it("keeps the skeleton until a second refresh that joined the first one is done", async () => {
      const { view, cards } = await open();
      hold();

      fireEvent.click(ui.refreshButton(view));
      await ui.findSkeleton(view);
      fireEvent.click(ui.refreshButton(view));
      await new Promise((resolve) => setTimeout(resolve, 100));

      expect(ui.skeleton(view)).toBeInTheDocument();
      expect(ui.pane(view)).toHaveAttribute("data-skeleton");
      expect(requests.filter((url) => !url.searchParams.has("cursor"))).toHaveLength(1);

      release();
      await waitFor(() => {
        expect(cards()).toBeGreaterThan(0);
      });
      expect(ui.skeleton(view)).toBeNull();
    });

    it("does not fetch the next page when the sentinel reports during the swap", async () => {
      const { view, callbacks, cards } = await open();
      hold();

      fireEvent.click(ui.refreshButton(view));
      await ui.findSkeleton(view);
      act(() => {
        for (const callback of callbacks) callback([{ isIntersecting: true }]);
      });
      await new Promise((resolve) => setTimeout(resolve, 100));
      expect(requests.some((url) => url.searchParams.has("cursor"))).toBe(false);

      release();
      await waitFor(() => {
        expect(cards()).toBeGreaterThan(0);
      });
    });

    it("reconciles in place when the app returns to the foreground", async () => {
      const { view, cards, total } = await open();
      const { scrollTo } = atBottom(view);
      hold();

      returnToTheApp();
      await waitFor(() => {
        expect(requests.length).toBeGreaterThan(0);
      });

      expect(ui.skeleton(view)).toBeNull();
      expect(ui.pane(view)).not.toHaveAttribute("data-skeleton");
      expect(scrollTo).not.toHaveBeenCalled();
      expect(cards()).toBe(total);

      release();
      await new Promise((resolve) => setTimeout(resolve, 100));
      expect(cards()).toBe(total);
      expect(scrollTo).not.toHaveBeenCalled();
    });

    it("refetches the list once when newer counts name more unread than it holds", async () => {
      const { client, cards, total } = await open();
      await new Promise((resolve) => setTimeout(resolve, 100));
      requests = [];
      hold();
      release();
      server.use(
        http.get("/api/counts", () => HttpResponse.json({ all: 1000, feeds: {}, categories: {} })),
      );

      await client.invalidateQueries({ queryKey: keys.counts });
      await waitFor(() => {
        expect(requests.length).toBeGreaterThan(0);
      });
      await new Promise((resolve) => setTimeout(resolve, 200));

      expect(requests.filter((url) => !url.searchParams.has("cursor"))).toHaveLength(1);
      expect(cards()).toBe(total);
    });

    it("refetches the list once, not in a loop, when that refetch fails", async () => {
      const { client } = await open();
      await new Promise((resolve) => setTimeout(resolve, 100));
      requests = [];
      let fail = () => {};
      const failing = new Promise<void>((resolve) => {
        fail = resolve;
      });
      server.use(
        http.get("/api/streams/:streamKey/entries", async ({ request }) => {
          requests.push(new URL(request.url));
          await failing;
          return HttpResponse.json({}, { status: 500 });
        }),
        http.get("/api/counts", () => HttpResponse.json({ all: 1000, feeds: {}, categories: {} })),
      );

      await client.invalidateQueries({ queryKey: keys.counts });
      await waitFor(() => {
        expect(requests.length).toBeGreaterThan(0);
      });
      await new Promise((resolve) => setTimeout(resolve, 100));
      fail();
      await new Promise((resolve) => setTimeout(resolve, 300));

      expect(requests.filter((url) => !url.searchParams.has("cursor"))).toHaveLength(1);
    });

    it("leaves the list alone for newer counts when unread-only is off", async () => {
      const { client } = await open();
      const params = { streamKey: "all", unreadOnly: false, order: "newest", count: 24 } as const;
      const first = await getStreamEntries(params);
      client.setQueryData<InfiniteData<EntryPage, string | undefined>>(keys.stream(params), {
        pages: [{ ...first, cursor: undefined }],
        pageParams: [undefined],
      });
      requests = [];
      act(() => {
        setViewPrefs({ unread: false });
      });
      await new Promise((resolve) => setTimeout(resolve, 100));

      requests = [];
      server.use(
        http.get("/api/streams/:streamKey/entries", ({ request }) => {
          requests.push(new URL(request.url));
        }),
      );
      client.setQueryData(keys.counts, { all: 1000, feeds: {}, categories: {} });
      await new Promise((resolve) => setTimeout(resolve, 200));

      expect(requests).toHaveLength(0);
    });

    it("does not fetch the next page when the sentinel reports during the foreground refetch", async () => {
      const { view, callbacks, cards, total } = await open({ more: true });
      hold();

      returnToTheApp();
      await waitFor(() => {
        expect(requests.length).toBeGreaterThan(0);
      });
      const before = requests.length;
      act(() => {
        for (const callback of callbacks) callback([{ isIntersecting: true }]);
      });
      await new Promise((resolve) => setTimeout(resolve, 100));
      expect(requests.length).toBe(before);
      expect(requests.some((url) => url.searchParams.has("cursor"))).toBe(false);
      expect(ui.skeleton(view)).toBeNull();

      release();
      await new Promise((resolve) => setTimeout(resolve, 100));
      expect(cards()).toBe(total);
    });

    it("makes a user refresh wait for the foreground reconcile, then run with the skeleton", async () => {
      const { view, cards } = await open();
      hold();

      returnToTheApp();
      await waitFor(() => {
        expect(requests).toHaveLength(1);
      });
      fireEvent.click(ui.refreshButton(view));
      await new Promise((resolve) => setTimeout(resolve, 100));
      expect(requests).toHaveLength(1);
      expect(ui.skeleton(view)).toBeNull();

      release();
      server.use(fixtureBackend);
      expect(await ui.findSkeleton(view)).toBeInTheDocument();
      await waitFor(() => {
        expect(cards()).toBeGreaterThan(0);
      });
      expect(ui.skeleton(view)).toBeNull();
      expect(requests.length).toBeGreaterThanOrEqual(1);
    });

    it("skips the foreground refetch while a user refresh runs", async () => {
      const { view, cards } = await open();
      hold();

      fireEvent.click(ui.refreshButton(view));
      await ui.findSkeleton(view);
      returnToTheApp();
      await new Promise((resolve) => setTimeout(resolve, 100));

      expect(requests.filter((url) => !url.searchParams.has("cursor"))).toHaveLength(1);

      release();
      await waitFor(() => {
        expect(cards()).toBeGreaterThan(0);
      });
    });

    it("keeps the pages and the skeleton away when the reader covers the list", async () => {
      vi.stubGlobal("matchMedia", (media: string) => ({
        media,
        matches: false,
        addEventListener() {},
        removeEventListener() {},
      }));
      const { view, cards, total } = await open({ readerOpen: true });
      hold();

      returnToTheApp();
      await waitFor(() => {
        expect(requests.length).toBeGreaterThan(0);
      });

      expect(ui.skeleton(view)).toBeNull();
      expect(ui.pane(view)).not.toHaveAttribute("data-skeleton");
      expect(cards()).toBe(total);

      release();
      await new Promise((resolve) => setTimeout(resolve, 100));
      expect(cards()).toBe(total);
    });
  });

  describe("when a card image fails to load", () => {
    it("resizes the card slot to a text card", async () => {
      vi.stubEnv("VITE_API_MODE", "mock");
      resetFixtureState();
      const { view } = setup({ client: newQueryClient() });
      await ui.unreadToggles(view);
      const img = view.container.querySelector("[data-entry-id] img");
      const card = img?.closest<HTMLElement>("[data-entry-id]");
      if (!img || !card) throw new Error("no image card");
      const before = card.style.height;

      fireEvent.error(img);

      await waitFor(() => {
        expect(card.style.height).not.toBe(before);
      });
      expect(card.querySelector("img")).toBeNull();
    });
  });

  describe("when a card is navigated from the keyboard", () => {
    it("moves focus with the arrows, Home and End, and ignores other keys", async () => {
      vi.stubEnv("VITE_API_MODE", "mock");
      resetFixtureState();
      const { view } = setup({ client: newQueryClient() });
      await ui.unreadToggles(view);
      const links = () =>
        [...view.container.querySelectorAll("[data-entry-id]")].map((card) =>
          card.querySelector("a"),
        );
      const first = links().at(0);
      const last = links().at(-1);
      if (!first || !last) throw new Error("no cards");
      act(() => {
        first.focus();
      });

      fireEvent.keyDown(first, { key: "End" });
      expect(last).toHaveFocus();
      fireEvent.keyDown(last, { key: "Home" });
      expect(first).toHaveFocus();
      fireEvent.keyDown(first, { key: "ArrowDown" });
      fireEvent.keyDown(document.activeElement ?? first, { key: "ArrowRight" });
      fireEvent.keyDown(document.activeElement ?? first, { key: "ArrowUp" });
      fireEvent.keyDown(document.activeElement ?? first, { key: "ArrowLeft" });
      expect(fireEvent.keyDown(first, { key: "x" })).toBe(true);
    });
  });

  describe("when a leading card is passed in", () => {
    const card = <p data-testid="leading">Checklist</p>;

    afterEach(() => {
      vi.restoreAllMocks();
    });

    it("places it as the first tile, above the entries, at its measured height", async () => {
      vi.stubEnv("VITE_API_MODE", "mock");
      resetFixtureState();
      stubGetter({ target: HTMLElement.prototype, key: "offsetHeight", value: 120 });
      const { view } = setup({ client: newQueryClient(), leading: card });
      await ui.unreadToggles(view);
      const leading = ui.leadingCard(view);
      const slot = leading.parentElement;
      const tile = ui.firstEntry(view);
      expect(slot?.style.translate).toBe("0px");
      expect(slot?.style.width).toBe(tile?.style.width);
      expect(leading.compareDocumentPosition(ui.links(view)[0])).toBe(
        Node.DOCUMENT_POSITION_FOLLOWING,
      );
    });

    it("steps over the card with the arrow keys", async () => {
      vi.stubEnv("VITE_API_MODE", "mock");
      resetFixtureState();
      stubGetter({ target: HTMLElement.prototype, key: "offsetHeight", value: 120 });
      const { view } = setup({ client: newQueryClient(), leading: card });
      await ui.unreadToggles(view);
      const first = ui.links(view)[0];
      act(() => {
        first.focus();
      });
      fireEvent.keyDown(first, { key: "ArrowUp" });
      expect(first).toHaveFocus();
      fireEvent.keyDown(first, { key: "ArrowLeft" });
      expect(document.activeElement).not.toBe(first);
      expect(ui.leadingCard(view).contains(document.activeElement)).toBe(false);
      expect(document.activeElement?.closest("[data-entry-id]")).not.toBeNull();
    });

    it("shows above the skeleton while the first page loads", async () => {
      vi.stubEnv("VITE_API_MODE", "mock");
      resetFixtureState();
      const { view } = setup({ client: newQueryClient(), leading: card });
      await ui.findSkeleton(view);
      expect(ui.leadingCard(view)).toBeInTheDocument();
    });

    it("keeps the card when a search matches nothing", async () => {
      vi.stubEnv("VITE_API_MODE", "mock");
      resetFixtureState();
      const { view } = setup({
        client: newQueryClient(),
        query: "zzzzzzzz",
        leading: card,
      });
      await ui.noMatch(view);
      expect(ui.leadingCard(view)).toBeInTheDocument();
    });
  });

  describe("when a card is marked from the keyboard", () => {
    // `fireEvent.click` moves no focus, so the card is focused first and M marks it.
    const markFocused = async (view: RenderResult) => {
      const { toggle, entryId } = await firstUnreadCard(view);
      const link = toggle.closest("[data-entry-id]")?.querySelector("a");
      if (!link) throw new Error("no card link");
      act(() => {
        link.focus();
      });
      fireEvent.keyDown(link, { key: "m" });
      return { entryId };
    };

    it("moves focus to the next card when M marks the focused card", async () => {
      vi.stubEnv("VITE_API_MODE", "mock");
      resetFixtureState();
      const { view, card } = setup({ client: newQueryClient() });
      const { entryId } = await markFocused(view);
      await closed(card, entryId);
      const focused = document.activeElement?.closest<HTMLElement>("[data-entry-id]");
      expect(focused).not.toBeNull();
      expect(focused?.dataset.entryId).not.toBe(entryId);
    });
  });
});
