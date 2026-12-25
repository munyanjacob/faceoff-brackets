import { QueryClient } from "@tanstack/react-query";
import { createRouter } from "@tanstack/react-router";
import { shouldRetryRequest } from "./lib/loadProblem";
import { routeTree } from "./routeTree.gen";

/** The pages that anyone can open from a link in the app, or be sent to. */
const PUBLIC_PAGES = [
  "/auth",
  "/discover",
  "/brackets/$bracketId/",
  "/brackets/$bracketId/tree",
  "/brackets/$bracketId/matchups/$matchupId/",
  "/brackets/$bracketId/matchups/$matchupId/result",
] as const;

export const getRouter = () => {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: shouldRetryRequest } },
  });

  const router = createRouter({
    routeTree,
    context: { queryClient },
    scrollRestoration: true,
    defaultPreloadStaleTime: 0,
  });

  // Download the public pages' code once the first page is up. A visitor who
  // loses the connection can then still open them, and is told what's wrong.
  const unsubscribe = router.subscribe("onRendered", () => {
    unsubscribe();
    for (const id of PUBLIC_PAGES) void router.loadRouteChunk(router.routesById[id]);
    // Tells a creator who loses the connection that the sign-in can't be checked.
    void router.loadRouteChunk(router.routesById["/_authenticated"], "errorComponent");
  });

  return router;
};
