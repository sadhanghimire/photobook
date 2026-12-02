"use client";

import { FormEvent, useEffect, useState } from "react";
import type { Session } from "@supabase/supabase-js";
import { supabase } from "@/lib/supabase";

/**
 * Wraps the app in a login gate: email + password, no emails sent. Accounts
 * are created in the Supabase dashboard (public sign-ups are off while the
 * app is private). supabase-js persists the session in localStorage, so you
 * sign in once per device and stay signed in.
 */
export default function AuthGate({ children }: { children: React.ReactNode }) {
  const [session, setSession] = useState<Session | null>(null);
  const [loading, setLoading] = useState(true);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [signingIn, setSigningIn] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    // Redirect-based sign-ins (magic links, and OAuth providers later) report
    // failures as ...#error=...&error_description=... in the URL. Surface them
    // instead of silently showing the login form again.
    const params = new URLSearchParams(
      window.location.hash.slice(1) || window.location.search
    );
    const redirectError = params.get("error_description") ?? params.get("error");
    if (redirectError) window.history.replaceState(null, "", window.location.pathname);

    supabase.auth.getSession().then(({ data, error }) => {
      if (redirectError) setError(`Sign-in failed: ${redirectError.replace(/\+/g, " ")}`);
      else if (error) setError(`Sign-in failed: ${error.message}`);
      setSession(data.session);
      setLoading(false);
    });

    const { data: sub } = supabase.auth.onAuthStateChange((_event, next) => {
      setSession(next);
    });

    return () => sub.subscription.unsubscribe();
  }, []);

  const signIn = async (event: FormEvent) => {
    event.preventDefault();
    setError(null);
    setSigningIn(true);

    // Free-tier Supabase projects pause when idle; the first request after a
    // wake-up can fail with a transient 5xx while the database restarts.
    // Retry a couple of times with a short backoff before giving up.
    let lastError: string | null = null;
    for (let attempt = 0; attempt < 3; attempt++) {
      if (attempt > 0) await new Promise((r) => setTimeout(r, 2000 * attempt));

      const { error } = await supabase.auth.signInWithPassword({ email, password });

      if (!error) {
        // onAuthStateChange sets the session and the app renders.
        setSigningIn(false);
        return;
      }

      lastError = error.message;
      const status = (error as { status?: number }).status ?? 0;
      const transient = status >= 500 || status === 0;
      if (!transient) break;
    }

    setSigningIn(false);
    setError(
      lastError && !/50\d|fetch|network/i.test(lastError)
        ? lastError
        : "The server is waking up — please wait a few seconds and try again."
    );
  };

  if (loading) {
    return (
      <div className="flex min-h-[100dvh] items-center justify-center text-slate-400">
        Loading…
      </div>
    );
  }

  if (!session) {
    return (
      <div className="flex min-h-[100dvh] items-center justify-center p-6">
        <form
          onSubmit={signIn}
          className="w-full max-w-sm space-y-4 rounded-2xl border border-white/10 bg-slate-900/60 p-6 shadow-2xl backdrop-blur"
        >
          <div>
            <h1 className="text-lg font-semibold text-white">PhotoMap</h1>
            <p className="text-sm text-slate-400">Sign in to see your photos.</p>
          </div>

          <input
            type="email"
            required
            autoComplete="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            placeholder="you@example.com"
            className="w-full rounded-lg border border-white/10 bg-slate-950 px-3 py-2 text-sm text-white outline-none focus:border-white/30"
          />
          <input
            type="password"
            required
            autoComplete="current-password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            placeholder="Password"
            className="w-full rounded-lg border border-white/10 bg-slate-950 px-3 py-2 text-sm text-white outline-none focus:border-white/30"
          />
          {error && <p className="text-sm text-rose-400">{error}</p>}
          <button
            type="submit"
            disabled={signingIn}
            className="w-full rounded-lg bg-white px-3 py-2 text-sm font-medium text-slate-950 transition hover:bg-slate-200 disabled:cursor-not-allowed disabled:opacity-60"
          >
            {signingIn ? "Signing in…" : "Sign in"}
          </button>
        </form>
      </div>
    );
  }

  return <>{children}</>;
}

/** Sign the current user out. */
export async function signOut() {
  await supabase.auth.signOut();
}
