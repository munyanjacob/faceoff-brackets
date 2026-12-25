import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getAuthenticatedUserId } from "@/lib/api/auth";
import { uploadBracketItemImage } from "@/app/dashboard/brackets/[id]/edit/image-upload";

// Issue #133: a timer left running by a Supabase client keeps that client in
// memory, so the server grew with every request. Runs the real clients; only
// the network and the clock are replaced.
describe("the server's Supabase clients", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "placeholder-service-role-key");
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string | URL | Request) =>
        Response.json(
          String(input).includes("/auth/v1/user")
            ? { id: "user-1" }
            : { Id: "object-1", Key: "key" }
        )
      )
    );
  });

  afterEach(() => {
    vi.clearAllTimers();
    vi.useRealTimers();
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  it("leave no timer running after a sign-in check and an image upload", async () => {
    const request = new Request("http://localhost/api/brackets/mine", {
      headers: { authorization: "Bearer token" },
    });
    const image = new File(["x"], "x.png", { type: "image/png" });

    await expect(getAuthenticatedUserId(request)).resolves.toBe("user-1");
    await expect(uploadBracketItemImage("bracket-1", image)).resolves.toContain(
      "/bracket-item-images/bracket-1/"
    );
    // A client starts its timers in the background, after its first call.
    await vi.advanceTimersByTimeAsync(0);

    expect(vi.getTimerCount()).toBe(0);
  });
});
