"use client";

import { FormEvent, useEffect, useState } from "react";
import type { Session } from "@supabase/supabase-js";
import { supabase } from "@/lib/supabase";

/**
 * Wraps the app in a login gate. Uses Supabase email magic links — no
 * passwords to manage. supabase-js persists the session in localStorage,
 * so you stay signed in across refreshes on both phone and laptop.
 */
export default function AuthGate({ children }: { children: React.ReactNode }) {
  const [session, setSession] = useState<Session | null>(null);
  const [loading, setLoading] = useState(true);
  const [email, setEmail] = useState("");
  const [sent, setSent] = useState(false);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    supabase.auth.getSession().then(({ data }) => {
      setSession(data.session);
      setLoading(false);
    });

    const { data: sub } = supabase.auth.onAuthStateChange((_event, next) => {
      setSession(next);
    });

    return () => sub.subscription.unsubscribe();
  }, []);

  const sendLink = async (event: FormEvent) => {
    event.preventDefault();
    setError(null);
    setSending(true);

    // Free-tier Supabase projects pause when idle; the first request after a
    // wake-up can fail with a transient 5xx while the database restarts.
    // Retry a couple of times with a short backoff before giving up.
    let lastError: string | null = null;
    for (let attempt = 0; attempt < 3; attempt++) {
      if (attempt > 0) await new Promise((r) => setTimeout(r, 2000 * attempt));

      const { error } = await supabase.auth.signInWithOtp({
        email,
        options: { emailRedirectTo: window.location.origin },
      });

      if (!error) {
        setSending(false);
        setSent(true);
        return;
      }

      lastError = error.message;
      const status = (error as { status?: number }).status ?? 0;
      const transient = status >= 500 || status === 0;
      if (!transient) break;
    }

    setSending(false);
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
          onSubmit={sendLink}
          className="w-full max-w-sm space-y-4 rounded-2xl border border-white/10 bg-slate-900/60 p-6 shadow-2xl backdrop-blur"
        >
          <div>
            <h1 className="text-lg font-semibold text-white">PhotoMap</h1>
            <p className="text-sm text-slate-400">
              Enter your email and we&apos;ll send you a sign-in link.
            </p>
          </div>

          {sent ? (
            <p className="text-sm text-emerald-400">
              Check your inbox — click the link to sign in.
            </p>
          ) : (
            <>
              <input
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="you@example.com"
                className="w-full rounded-lg border border-white/10 bg-slate-950 px-3 py-2 text-sm text-white outline-none focus:border-white/30"
              />
              {error && <p className="text-sm text-rose-400">{error}</p>}
              <button
                type="submit"
                disabled={sending}
                className="w-full rounded-lg bg-white px-3 py-2 text-sm font-medium text-slate-950 transition hover:bg-slate-200 disabled:cursor-not-allowed disabled:opacity-60"
              >
                {sending ? "Sending…" : "Send sign-in link"}
              </button>
            </>
          )}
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
