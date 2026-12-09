import React, { useState, useEffect, useCallback } from "react";
import { Routes, Route, Link, Navigate, useLocation, useNavigate } from "react-router-dom";
import {
  authAPI,
  clearTokens,
  clearUserSession,
  getAccessToken,
  getStoredUser,
  isSuperuserAccount,
} from "./api";
import Home from "./pages/Home";
import Login from "./pages/login";
import Signup from "./pages/signup";
import Requestservice from "./pages/Requestservice";
import ClientHub from "./pages/ClientHub";
import AssistantTasks from "./pages/AssistantTasks";
import Dashboard from "./pages/Dashboard";
import FloatingSupportWidgets from "./pages/FloatingSupportWidgets";

const globalStyles = `
  :root {
    --primary: #15803d;
    --primary-light: #f0fdf4;
    --dark: #064e3b;
    --bg-page: #f9fafb;
    --bg-surface: #ffffff;
    --bg-subtle: #f3f4f6;
    --text-main: #111827;
    --text-muted: #4b5563;
    --border: #e5e7eb;
    --header-bg: rgba(255, 255, 255, 0.94);
    --shadow-lg: 0 10px 25px -5px rgba(21, 128, 61, 0.12);
  }

  [data-theme="dark"] {
    --primary: #22c55e;
    --primary-light: rgba(34, 197, 94, 0.14);
    --dark: #ecfdf5;
    --bg-page: #07130d;
    --bg-surface: #0d1f16;
    --bg-subtle: #132a1e;
    --text-main: #f0fdf4;
    --text-muted: #a7f3d0;
    --border: #1e3a2b;
    --header-bg: rgba(7, 19, 13, 0.92);
    --shadow-lg: 0 12px 30px rgba(0, 0, 0, 0.45);
  }

  *, *::before, *::after { box-sizing: border-box; }
  html { scroll-behavior: smooth; }
  html, body, #root { margin: 0; padding: 0; width: 100%; min-height: 100vh; overflow-x: hidden; }
  body { font-family: 'Inter', system-ui, -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; }

  .ql-app {
    min-height: 100vh;
    width: 100%;
    display: flex;
    flex-direction: column;
    background-color: var(--bg-page);
    color: var(--text-main);
  }

  .ql-header {
    width: 100%;
    background: var(--header-bg);
    backdrop-filter: blur(12px);
    border-bottom: 1px solid var(--border);
    position: sticky;
    top: 0;
    z-index: 50;
  }

  .ql-header-inner {
    width: 100%;
    padding: 0 clamp(16px, 4vw, 48px);
    height: 72px;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 16px;
  }

  .ql-brand {
    display: flex;
    align-items: center;
    gap: 10px;
    text-decoration: none;
    color: var(--dark);
    font-weight: 800;
    font-size: 1.35rem;
  }

  .ql-brand-badge {
    font-size: 0.65rem;
    font-weight: 700;
    text-transform: uppercase;
    background: var(--primary-light);
    color: var(--primary);
    padding: 2px 7px;
    border-radius: 999px;
  }

  .ql-nav-center { display: flex; align-items: center; gap: 8px; }

  .ql-nav-link {
    text-decoration: none;
    color: var(--text-muted);
    font-size: 0.925rem;
    font-weight: 600;
    padding: 8px 14px;
    border-radius: 8px;
  }

  .ql-nav-link:hover, .ql-nav-link.active {
    color: var(--primary);
    background-color: var(--primary-light);
  }

  .ql-nav-actions { display: flex; align-items: center; gap: 10px; }

  .ql-theme-btn {
    padding: 8px 12px;
    border-radius: 10px;
    border: 1px solid var(--border);
    background: var(--bg-surface);
    color: var(--text-main);
    font-size: 0.85rem;
    font-weight: 600;
    cursor: pointer;
  }

  .ql-btn-ghost {
    text-decoration: none;
    color: var(--text-main);
    font-size: 0.925rem;
    font-weight: 600;
    padding: 9px 16px;
    border-radius: 10px;
    background: transparent;
    border: 1px solid var(--border);
    cursor: pointer;
  }

  .ql-btn-primary {
    text-decoration: none;
    color: #ffffff;
    background: linear-gradient(135deg, #16a34a 0%, #15803d 100%);
    font-size: 0.925rem;
    font-weight: 700;
    padding: 9px 18px;
    border-radius: 10px;
    border: none;
    cursor: pointer;
  }

  .ql-mobile-toggle {
    display: none;
    background: var(--bg-surface);
    border: 1px solid var(--border);
    border-radius: 8px;
    padding: 8px 12px;
    cursor: pointer;
    color: var(--text-main);
    font-weight: 600;
  }

  .ql-mobile-drawer {
    display: none;
    width: 100%;
    background: var(--bg-surface);
    border-bottom: 1px solid var(--border);
    padding: 16px 24px 24px;
    flex-direction: column;
    gap: 10px;
  }

  @media (max-width: 900px) {
    .ql-nav-center, .ql-nav-actions { display: none; }
    .ql-mobile-toggle { display: inline-flex; }
    .ql-mobile-drawer.open { display: flex; }
  }

  .ql-main { flex: 1; width: 100%; display: flex; flex-direction: column; }

  .ql-footer {
    width: 100%;
    background-color: #052e16;
    color: #d1fae5;
    padding: 36px clamp(16px, 4vw, 48px);
    margin-top: auto;
  }
`;

class ErrorBoundary extends React.Component {
  constructor(props) {
    super(props);
    this.state = { error: null };
  }

  static getDerivedStateFromError(error) {
    return { error };
  }

  render() {
    if (this.state.error) {
      return (
        <div
          role="alert"
          style={{
            maxWidth: "820px",
            width: "100%",
            margin: "32px auto",
            padding: "24px",
            borderRadius: "16px",
            backgroundColor: "#fef2f2",
            border: "1px solid #fecaca",
            color: "#991b1b",
          }}
        >
          <h2 style={{ margin: "0 0 8px", fontSize: "1.25rem" }}>Page Render Error</h2>
          <pre
            style={{
              margin: "0 0 16px",
              padding: "12px",
              borderRadius: "10px",
              backgroundColor: "#ffffff",
              border: "1px solid #fee2e2",
              whiteSpace: "pre-wrap",
              fontSize: "0.85rem",
              color: "#7f1d1d",
            }}
          >
            {this.state.error?.message || String(this.state.error)}
          </pre>
          <button
            type="button"
            onClick={() => this.setState({ error: null })}
            style={{
              padding: "9px 16px",
              borderRadius: "10px",
              border: "none",
              backgroundColor: "#15803d",
              color: "#ffffff",
              fontWeight: 700,
              cursor: "pointer",
            }}
          >
            Try Again
          </button>
        </div>
      );
    }
    return this.props.children;
  }
}

function RequireAuth({ children }) {
  const location = useLocation();
  if (!getAccessToken()) {
    return <Navigate to="/login" state={{ from: location }} replace />;
  }
  return children;
}

function RequireSuperuser({ children, currentUser }) {
  const location = useLocation();
  const user = currentUser || getStoredUser();

  if (!getAccessToken()) {
    return <Navigate to="/login" state={{ from: location }} replace />;
  }

  if (!isSuperuserAccount(user)) {
    const fallbackPath = user?.role === "assistant" ? "/assistant-tasks" : "/orders";
    return <Navigate to={fallbackPath} replace />;
  }

  return children;
}

function BrandLogo() {
  return (
    <svg width="32" height="32" viewBox="0 0 36 36" fill="none" aria-hidden="true">
      <rect width="36" height="36" rx="10" fill="#15803d" />
      <path
        d="M11 18.5L15.5 23L25 13.5"
        stroke="#ffffff"
        strokeWidth="3.2"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <circle cx="25.5" cy="23.5" r="2.5" fill="#86efac" />
    </svg>
  );
}

export default function App() {
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [isAuthenticated, setIsAuthenticated] = useState(() => Boolean(getAccessToken()));
  const [currentUser, setCurrentUser] = useState(() => getStoredUser());
  const [theme, setTheme] = useState(() => localStorage.getItem("ql_theme") || "light");
  const location = useLocation();
  const navigate = useNavigate();

  const syncAuthState = useCallback((userObj = null) => {
    const authed = Boolean(getAccessToken());
    const resolvedUser = userObj || getStoredUser();
    setIsAuthenticated(authed);
    setCurrentUser(resolvedUser);
  }, []);

  useEffect(() => {
    setMobileMenuOpen(false);
    syncAuthState();
  }, [location.pathname, syncAuthState]);

  const toggleTheme = () => {
    setTheme((prev) => {
      const next = prev === "light" ? "dark" : "light";
      localStorage.setItem("ql_theme", next);
      return next;
    });
  };

  const handleLogout = async () => {
    try {
      if (getAccessToken()) {
        await authAPI.logout();
      }
    } catch {
      // Clear local session even if backend logout fails
    }
    clearTokens();
    clearUserSession();
    setIsAuthenticated(false);
    setCurrentUser(null);
    navigate("/", { replace: true });
  };

  const isActive = (path) => (location.pathname === path ? "ql-nav-link active" : "ql-nav-link");
  const isSuperuser = isSuperuserAccount(currentUser);
  const role = isSuperuser ? "admin" : currentUser?.role || "client";

  return (
    <div className="ql-app" data-theme={theme}>
      <style>{globalStyles}</style>

      <header className="ql-header">
        <div className="ql-header-inner">
          <Link to="/" className="ql-brand">
            <BrandLogo />
            <span>QueueLess</span>
            <span className="ql-brand-badge">Kenya</span>
          </Link>

          <nav aria-label="Main navigation" className="ql-nav-center">
            {!isAuthenticated ? (
              <>
                <a href="/#services" className="ql-nav-link">
                  Services
                </a>
                <a href="/#how-it-works" className="ql-nav-link">
                  How It Works
                </a>
              </>
            ) : isSuperuser ? (
              <>
                <Link to="/dashboard" className={isActive("/dashboard")}>
                  Admin Dashboard
                </Link>
                <Link to="/orders" className={isActive("/orders")}>
                  All Orders & Tracking
                </Link>
              </>
            ) : role === "assistant" ? (
              <Link to="/assistant-tasks" className={isActive("/assistant-tasks")}>
                Assistant Tasks
              </Link>
            ) : (
              <>
                <Link to="/request" className={isActive("/request")}>
                  Request a Service
                </Link>
                <Link to="/orders" className={isActive("/orders")}>
                  My Orders & Live Tracking
                </Link>
              </>
            )}
          </nav>

          <div className="ql-nav-actions">
            <button type="button" onClick={toggleTheme} className="ql-theme-btn">
              {theme === "light" ? "Dark Mode" : "Light Mode"}
            </button>

            {isAuthenticated ? (
              <button type="button" onClick={handleLogout} className="ql-btn-ghost">
                Log out
              </button>
            ) : (
              <>
                <Link to="/login" className="ql-btn-ghost">
                  Login
                </Link>
                <Link to="/signup" className="ql-btn-primary">
                  Signup
                </Link>
              </>
            )}
          </div>

          <button
            type="button"
            className="ql-mobile-toggle"
            onClick={() => setMobileMenuOpen((prev) => !prev)}
          >
            {mobileMenuOpen ? "Close" : "Menu"}
          </button>
        </div>

        <div className={`ql-mobile-drawer ${mobileMenuOpen ? "open" : ""}`}>
          {!isAuthenticated ? (
            <>
              <a href="/#services" className="ql-nav-link" onClick={() => setMobileMenuOpen(false)}>
                Services
              </a>
              <a
                href="/#how-it-works"
                className="ql-nav-link"
                onClick={() => setMobileMenuOpen(false)}
              >
                How It Works
              </a>
            </>
          ) : isSuperuser ? (
            <>
              <Link to="/dashboard" className={isActive("/dashboard")}>
                Admin Dashboard
              </Link>
              <Link to="/orders" className={isActive("/orders")}>
                All Orders & Tracking
              </Link>
            </>
          ) : role === "assistant" ? (
            <Link to="/assistant-tasks" className={isActive("/assistant-tasks")}>
              Assistant Tasks
            </Link>
          ) : (
            <>
              <Link to="/request" className={isActive("/request")}>
                Request a Service
              </Link>
              <Link to="/orders" className={isActive("/orders")}>
                My Orders & Live Tracking
              </Link>
            </>
          )}

          <button type="button" onClick={toggleTheme} className="ql-theme-btn">
            Switch to {theme === "light" ? "Dark Mode" : "Light Mode"}
          </button>

          {isAuthenticated ? (
            <button type="button" onClick={handleLogout} className="ql-btn-ghost">
              Log out
            </button>
          ) : (
            <>
              <Link to="/login" className="ql-btn-ghost" style={{ textAlign: "center" }}>
                Login
              </Link>
              <Link to="/signup" className="ql-btn-primary" style={{ textAlign: "center" }}>
                Signup
              </Link>
            </>
          )}
        </div>
      </header>

      <main className="ql-main">
        <ErrorBoundary>
          <Routes>
            <Route path="/" element={<Home isAuthenticated={isAuthenticated} />} />
            <Route
              path="/login"
              element={<Login onLoginSuccess={(userObj) => syncAuthState(userObj)} />}
            />
            <Route
              path="/signup"
              element={<Signup onSignupSuccess={(userObj) => syncAuthState(userObj)} />}
            />
            <Route
              path="/request"
              element={
                <RequireAuth>
                  <Requestservice />
                </RequireAuth>
              }
            />
            <Route
              path="/orders"
              element={
                <RequireAuth>
                  <ClientHub />
                </RequireAuth>
              }
            />
            <Route
              path="/assistant-tasks"
              element={
                <RequireAuth>
                  <AssistantTasks />
                </RequireAuth>
              }
            />
            <Route
              path="/dashboard"
              element={
                <RequireSuperuser currentUser={currentUser}>
                  <Dashboard />
                </RequireSuperuser>
              }
            />
            <Route path="*" element={<Navigate to="/" replace />} />
          </Routes>
        </ErrorBoundary>
      </main>

      <FloatingSupportWidgets />

      <footer className="ql-footer">
        <div
          style={{
            display: "flex",
            flexWrap: "wrap",
            justifyContent: "space-between",
            gap: "12px",
            fontSize: "0.85rem",
            color: "#6ee7b7",
          }}
        >
          <span>© {new Date().getFullYear()} QueueLess Kenya Ltd. All rights reserved.</span>
          <span>Nairobi, Kenya • M-Pesa Integrated • ID-Vetted Assistants</span>
        </div>
      </footer>
    </div>
  );
}