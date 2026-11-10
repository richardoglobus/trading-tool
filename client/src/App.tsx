import { useEffect, useState, type FormEvent } from "react";
import { ArrowRight, KeyRound, LockKeyhole, LogOut, Mail, ShieldCheck, LoaderCircle } from "lucide-react";
import { Toaster } from "@/components/ui/sonner";
import { TooltipProvider } from "@/components/ui/tooltip";
import { useAuth } from "@/_core/hooks/useAuth";
import { startGoogleLogin } from "@/const";
import NotFound from "@/pages/NotFound";
import { Route, Switch, useLocation } from "wouter";
import ErrorBoundary from "./components/ErrorBoundary";
import { ThemeProvider } from "./contexts/ThemeContext";
import Home from "./pages/Home";

type AuthMode = "login" | "signup" | "forgot";

function ResetPasswordPage() {
  const [password, setPassword] = useState("");
  const [confirmation, setConfirmation] = useState("");
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const accessToken = new URLSearchParams(window.location.hash.replace(/^#/, "")).get("access_token") ?? "";

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setError("");
    setMessage("");
    if (!accessToken) {
      setError("This reset link is missing or expired. Request a new link.");
      return;
    }
    if (password.length < 8 || password !== confirmation) {
      setError("Use at least 8 characters and make both passwords match.");
      return;
    }
    setSubmitting(true);
    try {
      const response = await fetch("/api/auth/reset-password", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ accessToken, password }),
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(result.error || "Could not update password.");
      setPassword("");
      setConfirmation("");
      setMessage("Password updated. You can now sign in.");
      window.history.replaceState({}, "", "/login");
    } catch (resetError) {
      setError(resetError instanceof Error ? resetError.message : "Could not update password.");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <main className="app-shell auth-shell">
      <section className="auth-card">
        <div className="auth-brand"><img src="/tickwise-mark.svg" alt="" /><span>tickwise<span>.</span></span></div>
        <div className="auth-kicker"><KeyRound size={13} /> PASSWORD RECOVERY</div>
        <h1 className="auth-heading">Set a new<br /><span>account password.</span></h1>
        <p className="auth-copy">Choose a new password for the authorized Tickwise administrator account.</p>
        {error && <div className="auth-warning" role="alert">{error}</div>}
        {message && <div className="auth-success" role="status">{message}</div>}
        <form onSubmit={submit}>
          <label className="auth-field"><span><KeyRound size={13} /> New password</span><input type="password" autoComplete="new-password" value={password} onChange={event => setPassword(event.target.value)} minLength={8} required /></label>
          <label className="auth-field"><span><KeyRound size={13} /> Confirm password</span><input type="password" autoComplete="new-password" value={confirmation} onChange={event => setConfirmation(event.target.value)} minLength={8} required /></label>
          <button type="submit" className="button-primary auth-submit" disabled={submitting}>{submitting ? <LoaderCircle size={16} className="spin" /> : <ShieldCheck size={16} />} {submitting ? "Updating…" : "Update password"} <ArrowRight size={15} /></button>
        </form>
        <a className="auth-toggle auth-link" href="/login">Back to sign in</a>
      </section>
    </main>
  );
}

function AuthGate() {
  const { user, loading, logout } = useAuth();
  const [location, setLocation] = useLocation();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [authMode, setAuthMode] = useState<AuthMode>("login");
  const [authMessage, setAuthMessage] = useState("");
  const [authMessageIsError, setAuthMessageIsError] = useState(true);
  const [submitting, setSubmitting] = useState(false);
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

  const submitPasswordAuth = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setAuthMessage("");
    setSubmitting(true);
    try {
      const endpoint = authMode === "login" ? "login" : authMode === "signup" ? "signup" : "forgot-password";
      const response = await fetch(`/api/auth/${endpoint}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({ email, ...(authMode === "forgot" ? {} : { password }) }),
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(result.error || "Authentication failed.");
      if (authMode === "forgot") {
        setAuthMessageIsError(false);
        setAuthMessage("If this email is registered, a password-reset link has been sent. Check your inbox.");
        setAuthMode("login");
      } else if (result.confirmationRequired) {
        setPassword("");
        setAuthMessageIsError(false);
        setAuthMessage("Account created. Check your email to confirm it, then sign in here.");
        setAuthMode("login");
      } else {
        window.location.replace("/");
      }
    } catch (error) {
      setAuthMessageIsError(true);
      setAuthMessage(error instanceof Error ? error.message : "Authentication failed. Please try again.");
    } finally {
      setSubmitting(false);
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
          <p className="auth-copy">Sign in with the configured administrator account to access the live market monitor and paper-testing tools.</p>
          {authError === "not_authorized" && <div className="auth-warning" role="alert">That account is not authorized for this private site.</div>}
          {authError === "google_unavailable" && <div className="auth-warning" role="alert">Google sign-in is unavailable. Check the Supabase and Google provider configuration.</div>}
          <button type="button" className="button-primary auth-submit" onClick={startGoogleLogin}>
            <svg aria-hidden="true" viewBox="0 0 48 48" width="17" height="17"><path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5Z" transform="translate(0 4)" /><path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94a11.1 11.1 0 0 1-4.8 7.28l7.73 6C44.38 38.05 47 31.96 47 24.55Z" /><path fill="#FBBC05" d="M10.53 28.59a14.4 14.4 0 0 1-.76-4.59c0-1.59.27-3.13.76-4.59l-7.98-6.19A23.9 23.9 0 0 0 0 24c0 3.87.93 7.53 2.56 10.78l7.97-6.19Z" transform="translate(0 0)" /><path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.91-5.8l-7.73-6c-2.14 1.43-4.89 2.3-8.18 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48Z" transform="translate(0 -2)" /></svg>
            <span>Continue with Google</span>
          </button>
          <div className="auth-divider"><span>OR USE EMAIL</span></div>
          {authMessage && <div className={authMessageIsError ? "auth-warning" : "auth-success"} role={authMessageIsError ? "alert" : "status"}>{authMessage}</div>}
          <form onSubmit={submitPasswordAuth}>
            <label className="auth-field"><span><Mail size={13} /> Email</span><input type="email" autoComplete="email" value={email} onChange={event => setEmail(event.target.value)} required /></label>
            {authMode !== "forgot" && <label className="auth-field"><span><KeyRound size={13} /> Password</span><input type="password" autoComplete={authMode === "login" ? "current-password" : "new-password"} value={password} onChange={event => setPassword(event.target.value)} minLength={8} required /></label>}
            <button type="submit" className="button-primary auth-submit" disabled={submitting}>
              {submitting ? <LoaderCircle size={16} className="spin" /> : <ShieldCheck size={16} />}
              {submitting ? "Please wait…" : authMode === "login" ? "Sign in with email" : authMode === "signup" ? "Create admin account" : "Send reset link"}
              <ArrowRight size={15} />
            </button>
          </form>
          <button type="button" className="button-quiet auth-toggle" onClick={() => { setAuthMessage(""); setAuthMode(authMode === "signup" ? "login" : "signup"); }}>
            {authMode === "signup" ? "Already registered? Sign in" : "First time? Create the admin account"}
          </button>
          {authMode === "login" && <button type="button" className="button-quiet auth-toggle" onClick={() => { setAuthMessage(""); setAuthMode("forgot"); }}>Forgot password?</button>}
          {authMode === "forgot" && <button type="button" className="button-quiet auth-toggle" onClick={() => { setAuthMessage(""); setAuthMode("login"); }}>Back to sign in</button>}
          <div className="auth-security-note"><LockKeyhole size={14} /><span>Only the configured administrator email is allowed. Google and Supabase securely handle authentication; Tickwise never sees your Google password.</span></div>
          <p className="auth-footnote">Google or email must match the private administrator allowlist.</p>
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
          {window.location.pathname === "/auth/callback"
            ? <GoogleAuthCallback />
            : window.location.pathname === "/reset-password"
              ? <ResetPasswordPage />
              : <AuthGate />}
        </TooltipProvider>
      </ThemeProvider>
    </ErrorBoundary>
  );
}

export default App;
