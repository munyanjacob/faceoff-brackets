import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Issue #125: what happens to a visitor's sign-in on the older pages when its
// access token has expired and Supabase doesn't renew it. Runs the real proxy,
// the real `castVote`/`logout` and Supabase's real client one after the other,
// as for a real request. Only the network, the database and `next/headers` are
// replaced.

const SESSION_COOKIE = "sb-stub-auth-token";

/** The cookies that the Server Action sees, and the ones it changes. */
let actionCookies = new Map<string, string>();

vi.mock("next/headers", () => ({
  cookies: vi.fn(async () => ({
    getAll: () => [...actionCookies].map(([name, value]) => ({ name, value })),
    get: (name: string) => {
      const value = actionCookies.get(name);
      return value === undefined ? undefined : { name, value };
    },
    set: (name: string, value: string) => void actionCookies.set(name, value),
    delete: (name: string) => void actionCookies.delete(name),
  })),
}));

const castVoteCore = vi.fn();
vi.mock("@/lib/vote/cast-vote-core", () => ({ castVoteCore }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));

vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://stub.supabase.co");
vi.stubEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY", "stub");

const { proxy } = await import("./proxy");
const { castVote } = await import("./app/brackets/[id]/vote-actions");
const { initialVoteFormState, UNEXPECTED_ERROR } = await import(
  "./app/brackets/[id]/vote-form-state"
);
const { logout } = await import("./app/dashboard/actions");

function session(secondsLeft: number, token: string) {
  return {
    access_token: token,
    refresh_token: `refresh-${token}`,
    token_type: "bearer",
    expires_in: 3600,
    expires_at: Math.floor(Date.now() / 1000) + secondsLeft,
    user: { id: "user-1" },
  };
}

function encode(value: object): string {
  return `base64-${Buffer.from(JSON.stringify(value)).toString("base64url")}`;
}

function decode(cookie: string | undefined) {
  const encoded = (cookie ?? "").replace("base64-", "");
  return JSON.parse(Buffer.from(encoded, "base64url").toString() || "null");
}

const json = (status: number, body: unknown) => () =>
  Response.json(body, { status });
const html = (status: number) => () => new Response("<h1>x</h1>", { status });

const renewed = () => Response.json(session(3600, "new"));
const userFound = () => Response.json({ id: "user-1" });

const fetchStub = vi.fn<typeof fetch>();

function supabaseAnswers(answers: {
  renewal?: () => Response;
  user?: () => Response;
}) {
  fetchStub.mockImplementation(async (input) => {
    const url = String(input);
    if (url.includes("/token?grant_type=refresh_token")) {
      return (answers.renewal ?? renewed)();
    }
    if (url.includes("/user")) return (answers.user ?? userFound)();
    return new Response(null, { status: 204 });
  });
}

const renewals = () =>
  fetchStub.mock.calls.filter(([url]) => String(url).includes("/token")).length;

/**
 * Sends a request with this sign-in through the proxy. Returns the cookies the
 * browser is told to store, and passes the request's cookies on to the action.
 */
async function throughProxy(signIn: object) {
  const request = new NextRequest("https://app.example/brackets/b", {
    headers: { cookie: `${SESSION_COOKIE}=${encode(signIn)}; other=1` },
  });
  const response = await proxy(request);
  const forwarded = response.headers.get("x-middleware-request-cookie");
  actionCookies = new Map(
    (forwarded ?? request.headers.get("cookie") ?? "")
      .split("; ")
      .map((pair) => {
        const at = pair.indexOf("=");
        return [pair.slice(0, at), pair.slice(at + 1)] as const;
      })
      .filter(([, value]) => value !== "")
  );
  return response.cookies;
}

const vote = () =>
  castVote("matchup-1", "item-a", initialVoteFormState, new FormData());

async function logOut() {
  await expect(logout()).rejects.toMatchObject({
    digest: expect.stringContaining("/login"),
  });
}

beforeEach(() => {
  vi.stubGlobal("fetch", fetchStub);
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.spyOn(console, "warn").mockImplementation(() => {});
  castVoteCore.mockResolvedValue({
    outcome: { kind: "ok", bracketId: "b", votedItemId: "item-a" },
  });
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  fetchStub.mockReset();
  castVoteCore.mockReset();
});

/** Answers that neither renew the sign-in nor say that it is no longer valid. */
const UNDECIDED: [string, () => Response][] = [
  // Renewals of the same sign-in that collide (issue #135).
  ["409", json(409, { error_code: "conflict", msg: "x" })],
  ["409 with a web page", html(409)],
  ["429", json(429, { error_code: "over_request_rate_limit" })],
  ["429 with a web page", html(429)],
  ["408", json(408, { msg: "timeout" })],
  ["403 with a web page", html(403)],
  ["400 without content", () => new Response(null, { status: 400 })],
  ["507", json(507, { msg: "x" })],
  ["200 with an empty object", json(200, {})],
  ["200 with null", json(200, null)],
  ["200 with a web page", html(200)],
];

describe.each(UNDECIDED)("the renewal is answered with %s", (_, renewal) => {
  it("keeps the sign-in and stores no vote, without trying again", async () => {
    supabaseAnswers({ renewal });
    const signIn = session(-60, "old");

    const stored = await throughProxy(signIn);
    expect(stored.getAll()).toEqual([]);
    expect(decode(actionCookies.get(SESSION_COOKIE))).toEqual(signIn);

    expect(await vote()).toEqual({ error: UNEXPECTED_ERROR, votedItemId: null });
    expect(castVoteCore).not.toHaveBeenCalled();
    expect(console.error).toHaveBeenLastCalledWith(
      "[castVote] vote not stored:",
      expect.anything()
    );
    expect(decode(actionCookies.get(SESSION_COOKIE))).toEqual(signIn);
    // One attempt by the proxy and one by the action.
    expect(renewals()).toBe(2);
  });

  it("stores the vote for the account once the renewal works", async () => {
    supabaseAnswers({ renewal });
    await throughProxy(session(-60, "old"));

    supabaseAnswers({});
    expect((await vote()).error).toBeNull();
    expect(castVoteCore.mock.calls[0][0]).toMatchObject({ userId: "user-1" });
    expect(decode(actionCookies.get(SESSION_COOKIE)).access_token).toBe("new");
  });

  it("goes on with an access token that is still valid", async () => {
    supabaseAnswers({ renewal });
    const stored = await throughProxy(session(60, "old"));
    expect(stored.getAll()).toEqual([]);
    expect((await vote()).error).toBeNull();
    expect(castVoteCore.mock.calls[0][0]).toMatchObject({ userId: "user-1" });
  });

  it("logging out still removes the sign-in", async () => {
    supabaseAnswers({ renewal });
    await throughProxy(session(-60, "old"));
    await logOut();
    expect([...actionCookies.keys()]).toEqual(["other"]);
  });
});

it("keeps the sign-in and stores no vote if every attempt gets a 500", async () => {
  vi.useFakeTimers();
  supabaseAnswers({ renewal: json(500, { msg: "x" }) });
  const proxied = throughProxy(session(-60, "old"));
  await vi.runAllTimersAsync();
  expect((await proxied).getAll()).toEqual([]);

  const voted = vote();
  await vi.runAllTimersAsync();
  expect((await voted).error).toBe(UNEXPECTED_ERROR);
  expect(castVoteCore).not.toHaveBeenCalled();
  expect(actionCookies.has(SESSION_COOKIE)).toBe(true);
});

it("saves a renewed sign-in, for the action and for the browser", async () => {
  supabaseAnswers({});
  const stored = await throughProxy(session(-60, "old"));
  expect(decode(stored.get(SESSION_COOKIE)?.value).access_token).toBe("new");
  expect((await vote()).error).toBeNull();
  expect(castVoteCore.mock.calls[0][0]).toMatchObject({ userId: "user-1" });
  expect(renewals()).toBe(1);
});

it.each([400, 401, 403])("signs out after a renewal rejected with %i", async (status) => {
  supabaseAnswers({
    renewal: json(status, { error_code: "refresh_token_not_found", msg: "x" }),
  });
  const stored = await throughProxy(session(-60, "old"));
  expect(stored.get(SESSION_COOKIE)).toMatchObject({ value: "", maxAge: 0 });
  expect(actionCookies.has(SESSION_COOKIE)).toBe(false);

  expect((await vote()).error).toBeNull();
  expect(castVoteCore.mock.calls[0][0]).toMatchObject({ userId: null });
});

it("signs out if the session is gone, also after an undecided renewal", async () => {
  supabaseAnswers({
    renewal: json(429, { msg: "x" }),
    user: json(403, { error_code: "session_not_found", msg: "x" }),
  });
  const stored = await throughProxy(session(60, "old"));
  expect(stored.get(SESSION_COOKIE)).toMatchObject({ value: "", maxAge: 0 });
});

it("doesn't fail if the user check is answered with null", async () => {
  supabaseAnswers({ user: json(200, null) });
  const stored = await throughProxy(session(3000, "old"));
  expect(stored.getAll()).toEqual([]);
  expect((await vote()).error).toBe(UNEXPECTED_ERROR);
  expect(castVoteCore).not.toHaveBeenCalled();
});
