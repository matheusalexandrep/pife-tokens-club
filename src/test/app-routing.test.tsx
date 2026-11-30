import { QueryClient } from "@tanstack/react-query";
import { createRouter, rootRouteId } from "@tanstack/react-router";
import { describe, expect, it } from "vitest";

import { routeTree } from "@/routeTree.gen";

// Match routes without running loaders or rendering: loaders may need a server or
// network the test run lacks, and jsdom never loads the stylesheets React waits on.
describe("App routing", () => {
  const createTestRouter = () =>
    createRouter({ routeTree, context: { queryClient: new QueryClient() } });

  it("matches /, /regras, /sala/$roomId, /poker, /poker/historico, and /poker/sala/$roomId", () => {
    const router = createTestRouter();

    expect(router.matchRoutes("/").at(-1)?.routeId).not.toBe(rootRouteId);
    expect(router.matchRoutes("/regras").at(-1)?.routeId).not.toBe(rootRouteId);
    expect(
      router.matchRoutes("/sala/00000000-0000-0000-0000-000000000000").at(-1)?.routeId,
    ).not.toBe(rootRouteId);
    expect(router.matchRoutes("/poker").at(-1)?.routeId).not.toBe(rootRouteId);
    expect(router.matchRoutes("/poker/historico").at(-1)?.routeId).not.toBe(rootRouteId);
    expect(
      router.matchRoutes("/poker/sala/00000000-0000-0000-0000-000000000000").at(-1)?.routeId,
    ).not.toBe(rootRouteId);
  });

  it("no longer exposes removed auth, ranking, and history routes", () => {
    const router = createTestRouter();

    expect(router.matchRoutes("/ranking").at(-1)?.routeId).toBe(rootRouteId);
    expect(router.matchRoutes("/historico").at(-1)?.routeId).toBe(rootRouteId);
    expect(router.matchRoutes("/reset-password").at(-1)?.routeId).toBe(rootRouteId);
  });
});
