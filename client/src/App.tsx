import { useEffect, useState } from "react";
import { ArrowRight, KeyRound, LoaderCircle, LogOut, Mail, ShieldCheck, UserX } from "lucide-react";
import { Toaster } from "@/components/ui/sonner";
import { TooltipProvider } from "@/components/ui/tooltip";
import { useAuth } from "@/_core/hooks/useAuth";
import NotFound from "@/pages/NotFound";
import { Route, Switch, useLocation } from "wouter";
import ErrorBoundary from "./components/ErrorBoundary";
import { ThemeProvider } from "./contexts/ThemeContext";
import Home from "./pages/Home";

function AuthGate() {
  const { user, loading, logout, login, loginError, loginPending } = useAuth();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [formError, setFormError] = useState("");
  const [location, setLocation] = useLocation();

  useEffect(() => {
    if (user?.role === "admin") {
      setFormError("");
      setPassword("");
      // Clean the URL after a successful sign-in (e.g. /login?error=not_authorized).
      if (location !== "/") setLocation("/", { replace: true });
    }
  }, [user?.role, location, setLocation]);

  const signIn = async (event: React.FormEvent) => {
    event.preventDefault();
    setFormError("");
    try {
      await login(email, password);
    } catch {
      // Error surfaces via loginError; nothing else to do here.
    }
  };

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
    const errorMessage = loginError
      ? loginError.message.replace(/\(\d+\)\s*$/, "").trim()
      : "";
    const notConfigured = errorMessage.includes("Login is not configured");
    return (
      <main className="app-shell auth-shell">
        <section className="auth-card">
          <div className="auth-brand"><img src="/tickwise-mark.svg" alt="" /><span>tickwise<span>.</span></span></div>
          <div className="auth-kicker"><KeyRound size={13} /> PRIVATE ADMIN WORKSPACE</div>
          <h1 className="auth-heading">Sign in to<br /><span>your market lab.</span></h1>
          <p className="auth-copy">This Tickwise dashboard is private. Sign in with the admin account configured on the server.</p>

          <form className="auth-form" onSubmit={(event) => void signIn(event)}>
            <label htmlFor="login-email">Email
              <span className="auth-input-wrap"><Mail size={14} /><input id="login-email" type="email" autoComplete="username" required value={email} onChange={(event) => setEmail(event.target.value)} placeholder="admin@example.com" /></span>
            </label>
            <label htmlFor="login-password">Password
              <span className="auth-input-wrap"><KeyRound size={14} /><input id="login-password" type="password" autoComplete="current-password" required value={password} onChange={(event) => setPassword(event.target.value)} placeholder="••••••••" /></span>
            </label>
            {formError && <div className="auth-warning" role="alert">{formError}</div>}
            {loginError && !formError && (
              <div className="auth-warning" role="alert">{errorMessage || "Sign-in failed. Please try again."}</div>
            )}
            {notConfigured && (
              <div className="auth-note">Server settings needed: TICKWISE_ADMIN_EMAIL and TICKWISE_ADMIN_PASSWORD (or TICKWISE_ADMIN_PASSWORD_HASH).</div>
            )}
            <button type="submit" className="button-primary auth-submit" disabled={loginPending || email.length < 3 || password.length < 1}>
              {loginPending ? <LoaderCircle size={16} className="spin" /> : <ShieldCheck size={16} />}
              {loginPending ? "Signing in…" : "Sign in"} <ArrowRight size={15} />
            </button>
          </form>

          <div className="auth-security-note"><ShieldCheck size={14} /><span>Sessions are signed server-side and stored in an HttpOnly cookie. Tickwise does not request or store your Deriv password or API token here.</span></div>
        </section>
      </main>
    );
  }

  if (user.role !== "admin") {
    return (
      <main className="app-shell auth-shell">
        <section className="auth-card">
          <div className="auth-kicker"><UserX size={13} /> ACCESS RESTRICTED</div>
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

function App() {
  return (
    <ErrorBoundary>
      <ThemeProvider defaultTheme="dark">
        <TooltipProvider>
          <Toaster />
          <AuthGate />
        </TooltipProvider>
      </ThemeProvider>
    </ErrorBoundary>
  );
}

export default App;
