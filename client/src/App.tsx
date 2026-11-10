import { useEffect, useState } from "react";
import { LockKeyhole, LogOut, ShieldCheck, LoaderCircle } from "lucide-react";
import { Toaster } from "@/components/ui/sonner";
import { TooltipProvider } from "@/components/ui/tooltip";
import { useAuth } from "@/_core/hooks/useAuth";
import { startGoogleLogin } from "@/const";
import NotFound from "@/pages/NotFound";
import { Route, Switch, useLocation } from "wouter";
import ErrorBoundary from "./components/ErrorBoundary";
import { ThemeProvider } from "./contexts/ThemeContext";
import Home from "./pages/Home";

function AuthGate() {
  const { user, loading, logout } = useAuth();
  const [location, setLocation] = useLocation();
  const authError = new URLSearchParams(window.location.search).get("error");

  useEffect(() => {
    if (user?.role === "admin" && location === "/login") setLocation("/");
  }, [location, setLocation, user?.role]);

  const signOut = async () => {
    try {
      await logout();
    } finally {
      window.location.replace("/login");
    }
  };

  if (loading) {
    return (
      <main className="app-shell auth-shell" aria-live="polite">
        <div className="auth-loading"><LoaderCircle size={19} className="spin" /> Verifying private session…</div>
      </main>
    );
  }

  if (!user) {
    return (
      <main className="app-shell auth-shell">
        <section className="auth-card">
          <div className="auth-brand"><img src="/tickwise-mark.svg" alt="" /><span>tickwise<span>.</span></span></div>
          <div className="auth-kicker"><LockKeyhole size={13} /> PRIVATE ADMIN WORKSPACE</div>
          <h1 className="auth-heading">Sign in to<br /><span>your market lab.</span></h1>
          <p className="auth-copy">Continue with the configured Google account to access the live market monitor and paper-testing tools.</p>
          {authError === "not_authorized" && <div className="auth-warning" role="alert">That account is not authorized for this private site.</div>}
          {authError === "google_unavailable" && <div className="auth-warning" role="alert">Google sign-in is unavailable. Check the Supabase and Google provider configuration.</div>}
          <button type="button" className="button-primary auth-submit" onClick={startGoogleLogin}>
            <svg aria-hidden="true" viewBox="0 0 48 48" width="17" height="17"><path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5Z" transform="translate(0 4)" /><path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94a11.1 11.1 0 0 1-4.8 7.28l7.73 6C44.38 38.05 47 31.96 47 24.55Z" /><path fill="#FBBC05" d="M10.53 28.59a14.4 14.4 0 0 1-.76-4.59c0-1.59.27-3.13.76-4.59l-7.98-6.19A23.9 23.9 0 0 0 0 24c0 3.87.93 7.53 2.56 10.78l7.97-6.19Z" transform="translate(0 0)" /><path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.91-5.8l-7.73-6c-2.14 1.43-4.89 2.3-8.18 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48Z" transform="translate(0 -2)" /></svg>
            <span>Continue with Google</span>
          </button>
          <div className="auth-security-note"><LockKeyhole size={14} /><span>Only the configured administrator Google account is allowed. Tickwise does not access your Google password.</span></div>
          <p className="auth-footnote">Google verifies your identity; Tickwise checks the account email against its private admin allowlist.</p>
        </section>
      </main>
    );
  }

  if (user.role !== "admin") {
    return (
      <main className="app-shell auth-shell">
        <section className="auth-card">
          <div className="auth-kicker"><LockKeyhole size={13} /> ACCESS RESTRICTED</div>
          <h1 className="auth-heading">This account<br /><span>is not authorized.</span></h1>
          <p className="auth-copy">Tickwise is limited to its single configured admin account.</p>
          <button type="button" className="button-quiet auth-signout" onClick={() => void signOut()}><LogOut size={15} /> Sign out</button>
        </section>
      </main>
    );
  }

  return (
    <Switch>
      <Route path="/" component={Home} />
      <Route path="/login" component={Home} />
      <Route path="/404" component={NotFound} />
      <Route component={NotFound} />
    </Switch>
  );
}

function GoogleAuthCallback() {
  const [error, setError] = useState("");

  useEffect(() => {
    let active = true;
    const callback = async () => {
      const params = new URLSearchParams(window.location.hash.slice(1));
      const accessToken = params.get("access_token");
      const providerError = params.get("error_description") || params.get("error");
      window.history.replaceState({}, "", "/auth/callback");
      if (providerError || !accessToken) {
        if (active) setError(providerError ? "Google sign-in was cancelled or could not be completed." : "Google did not return a sign-in token. Please try again.");
        return;
      }

      try {
        const response = await fetch("/api/auth/google/callback", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          credentials: "include",
          body: JSON.stringify({ accessToken }),
        });
        const result = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(result.error || "Could not verify the Google sign-in.");
        window.location.replace("/");
      } catch (callbackError) {
        if (active) setError(callbackError instanceof Error ? callbackError.message : "Could not verify the Google sign-in.");
      }
    };
    void callback();
    return () => { active = false; };
  }, []);

  return (
    <main className="app-shell auth-shell" aria-live="polite">
      <section className="auth-card">
        <div className="auth-brand"><img src="/tickwise-mark.svg" alt="" /><span>tickwise<span>.</span></span></div>
        {error ? (
          <>
            <div className="auth-warning" role="alert">{error}</div>
            <a className="auth-toggle auth-link" href="/login">Back to sign in</a>
          </>
        ) : <div className="auth-loading"><LoaderCircle size={19} className="spin" /> Verifying your Google sign-in…</div>}
      </section>
    </main>
  );
}

function App() {
  return (
    <ErrorBoundary>
      <ThemeProvider defaultTheme="dark">
        <TooltipProvider>
          <Toaster />
          {window.location.pathname === "/auth/callback" ? <GoogleAuthCallback /> : <AuthGate />}
        </TooltipProvider>
      </ThemeProvider>
    </ErrorBoundary>
  );
}

export default App;
