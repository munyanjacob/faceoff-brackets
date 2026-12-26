import { createClient } from "@supabase/supabase-js";
import {
  checkAnswer,
  isCheck,
  isRenewal,
  rejectedAccount,
  renewalAnswer,
  requestLimit,
  unneededRenewal,
} from "@/lib/signInRenewal";
import { noteRejection, type SignInStore } from "@/lib/storedSignIn";
import type { Database } from "./types";

function isNewSupabaseApiKey(value: string): boolean {
  return value.startsWith("sb_publishable_") || value.startsWith("sb_secret_");
}

function createSupabaseFetch(supabaseKey: string, storedSignIn: () => string | null): typeof fetch {
  return async (input, init) => {
    const headers = new Headers(
      typeof Request !== "undefined" && input instanceof Request ? input.headers : undefined,
    );

    if (init?.headers) {
      new Headers(init.headers).forEach((value, key) => headers.set(key, value));
    }

    // New Supabase API keys are opaque strings, not bearer JWTs.
    if (
      isNewSupabaseApiKey(supabaseKey) &&
      headers.get("Authorization") === `Bearer ${supabaseKey}`
    ) {
      headers.delete("Authorization");
    }

    headers.set("apikey", supabaseKey);
    const url = input instanceof Request ? input.url : String(input);
    if (isRenewal(url)) {
      const answer = unneededRenewal(init?.body, storedSignIn(), Date.now());
      if (answer) return answer;
    }
    const limit = requestLimit(url);
    const response = await fetch(input, {
      ...init,
      headers,
      ...(limit !== undefined && { signal: AbortSignal.timeout(limit) }),
    });
    if (isCheck(url) && (init?.method ?? "GET") === "GET") {
      return checkAnswer(response, headers.get("Authorization"), storedSignIn());
    }
    if (!isRenewal(url)) return response;
    const rejected = await rejectedAccount(response, init?.body, storedSignIn());
    if (rejected !== null) noteRejection(rejected);
    return renewalAnswer(response, storedSignIn(), Date.now());
  };
}

// Use import.meta.env for client-side (Vite build-time replacement)
// Fall back to process.env for SSR (server-side rendering)
function supabaseUrl(): string | undefined {
  return import.meta.env["VITE_SUPABASE_URL"] || process.env["SUPABASE_URL"];
}

/**
 * The client's own default. With another name, everyone would have to sign in
 * again. The client's channel to the other tabs has the same name.
 */
function storageKeyFor(url: string): string {
  return `sb-${new URL(url).hostname.split(".")[0]}-auth-token`;
}

// The browser's localStorage is the session store; there is none during SSR.
function browserStorage(): Storage | undefined {
  return typeof window === "undefined" ? undefined : localStorage;
}

function createSupabaseClient() {
  const SUPABASE_URL = supabaseUrl();
  const SUPABASE_PUBLISHABLE_KEY =
    import.meta.env["VITE_SUPABASE_PUBLISHABLE_KEY"] || process.env["SUPABASE_PUBLISHABLE_KEY"];

  if (!SUPABASE_URL || !SUPABASE_PUBLISHABLE_KEY) {
    const missing = [
      ...(!SUPABASE_URL ? ["SUPABASE_URL"] : []),
      ...(!SUPABASE_PUBLISHABLE_KEY ? ["SUPABASE_PUBLISHABLE_KEY"] : []),
    ];
    const message = `Missing Supabase environment variable(s): ${missing.join(", ")}. See frontend/.env.example.`;
    console.error(`[Supabase] ${message}`);
    throw new Error(message);
  }

  const storage = browserStorage();
  const storageKey = storageKeyFor(SUPABASE_URL);

  return createClient<Database>(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, {
    global: {
      fetch: createSupabaseFetch(
        SUPABASE_PUBLISHABLE_KEY,
        () => storage?.getItem(storageKey) ?? null,
      ),
    },
    auth: {
      storage,
      storageKey,
      persistSession: true,
      autoRefreshToken: true,
    },
  });
}

/** The stored sign-in, for when the client can't be asked because it is busy renewing it. */
export const signInStore: SignInStore = {
  read() {
    const url = supabaseUrl();
    return url ? (browserStorage()?.getItem(storageKeyFor(url)) ?? null) : null;
  },
  remove() {
    const url = supabaseUrl();
    if (url) browserStorage()?.removeItem(storageKeyFor(url));
  },
  arriving() {
    return typeof window !== "undefined" && /[#&]access_token=/.test(window.location.hash);
  },
  announce(event, session) {
    const url = supabaseUrl();
    if (!url) return;
    // The client in every tab, including this one, passes this on to its listeners.
    const channel = new BroadcastChannel(storageKeyFor(url));
    channel.postMessage({ event, session });
    channel.close();
  },
};

let _supabase: ReturnType<typeof createSupabaseClient> | undefined;

// Import the supabase client like this:
// import { supabase } from "@/integrations/supabase/client";
export const supabase = new Proxy({} as ReturnType<typeof createSupabaseClient>, {
  get(_, prop, receiver) {
    if (!_supabase) _supabase = createSupabaseClient();
    return Reflect.get(_supabase, prop, receiver);
  },
});
