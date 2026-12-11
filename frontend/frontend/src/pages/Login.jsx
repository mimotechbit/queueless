import { useEffect, useRef, useState } from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import { authAPI, isSuperuserAccount, saveTokens, saveUserSession } from "../api";

const styles = {
  page: {
    flex: 1,
    width: "100%",
    minHeight: "calc(100vh - 72px)",
    display: "flex",
    alignItems: "center",
    justifyContent: "center",
    padding: "clamp(20px, 4vw, 48px)",
    background: "linear-gradient(135deg, #ecfdf5 0%, #f0fdf4 55%, #dcfce7 100%)",
    color: "#0f291e",
  },
  shell: {
    width: "100%",
    maxWidth: "1020px",
    display: "grid",
    gridTemplateColumns: "repeat(auto-fit, minmax(320px, 1fr))",
    backgroundColor: "#ffffff",
    borderRadius: "24px",
    overflow: "hidden",
    border: "1px solid #bbf7d0",
    boxShadow: "0 24px 60px rgba(20, 83, 45, 0.12)",
  },
  brandPanel: {
    background: "linear-gradient(160deg, #14532d 0%, #15803d 55%, #16a34a 100%)",
    color: "#ffffff",
    padding: "40px 34px",
    display: "flex",
    flexDirection: "column",
    justifyContent: "space-between",
    gap: "24px",
  },
  badge: {
    display: "inline-flex",
    alignSelf: "flex-start",
    padding: "6px 12px",
    borderRadius: "999px",
    backgroundColor: "rgba(255, 255, 255, 0.16)",
    fontSize: "0.78rem",
    fontWeight: 700,
    letterSpacing: "0.04em",
    textTransform: "uppercase",
  },
  brandTitle: {
    margin: "14px 0 10px",
    fontSize: "1.9rem",
    fontWeight: 800,
    lineHeight: 1.15,
  },
  brandCopy: {
    margin: 0,
    fontSize: "0.95rem",
    lineHeight: 1.55,
    color: "#dcfce7",
  },
  heroPhoto: {
    width: "100%",
    height: "200px",
    objectFit: "cover",
    borderRadius: "16px",
    border: "1px solid rgba(255, 255, 255, 0.24)",
    display: "block",
  },
  formPanel: {
    padding: "40px 34px",
    backgroundColor: "#ffffff",
    display: "flex",
    flexDirection: "column",
    justifyContent: "center",
  },
  title: {
    margin: "0 0 6px",
    fontSize: "1.75rem",
    fontWeight: 800,
    color: "#14532d",
  },
  subtitle: {
    margin: "0 0 22px",
    fontSize: "0.93rem",
    color: "#4b6b58",
  },
  fieldGroup: {
    marginBottom: "16px",
  },
  label: {
    display: "block",
    marginBottom: "6px",
    fontSize: "0.88rem",
    fontWeight: 700,
    color: "#14532d",
  },
  input: {
    width: "100%",
    padding: "12px 14px",
    fontSize: "0.95rem",
    color: "#0f291e",
    backgroundColor: "#f9fefb",
    border: "1.5px solid #bbf7d0",
    borderRadius: "12px",
    outline: "none",
  },
  submitButton: {
    width: "100%",
    padding: "13px 20px",
    fontSize: "0.98rem",
    fontWeight: 700,
    color: "#ffffff",
    background: "linear-gradient(135deg, #16a34a 0%, #15803d 100%)",
    border: "none",
    borderRadius: "12px",
    cursor: "pointer",
  },
  secondaryButton: {
    padding: "9px 14px",
    fontSize: "0.84rem",
    fontWeight: 700,
    color: "#15803d",
    backgroundColor: "#f0fdf4",
    border: "1px solid #86efac",
    borderRadius: "10px",
    cursor: "pointer",
  },
  otpBox: {
    padding: "16px",
    borderRadius: "14px",
    border: "1.5px solid #86efac",
    backgroundColor: "#f8fdf9",
    marginBottom: "14px",
  },
  feedbackError: {
    marginTop: "14px",
    padding: "12px 14px",
    borderRadius: "12px",
    backgroundColor: "#fef2f2",
    border: "1px solid #fecaca",
    color: "#b91c1c",
    fontSize: "0.88rem",
  },
  feedbackSuccess: {
    marginTop: "14px",
    padding: "12px 14px",
    borderRadius: "12px",
    backgroundColor: "#f0fdf4",
    border: "1px solid #86efac",
    color: "#15803d",
    fontSize: "0.88rem",
    fontWeight: 600,
  },
  footerText: {
    marginTop: "20px",
    textAlign: "center",
    fontSize: "0.88rem",
    color: "#4b6b58",
  },
};

export default function Login({ onLoginSuccess }) {
  const navigate = useNavigate();
  const location = useLocation();
  const mountedRef = useRef(true);

  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [remember, setRemember] = useState(true);
  const [showPassword, setShowPassword] = useState(false);
  const [capsLockOn, setCapsLockOn] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState("");
  const [successMsg, setSuccessMsg] = useState("");

  // Email OTP state when login requires email verification
  const [otpRequired, setOtpRequired] = useState(false);
  const [otpIdentifier, setOtpIdentifier] = useState("");
  const [otpCode, setOtpCode] = useState("");
  const [verifyingOtp, setVerifyingOtp] = useState(false);
  const [resendingOtp, setResendingOtp] = useState(false);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const completeLogin = async (parsed) => {
    if (!parsed?.access) {
      throw new Error("Login succeeded but no access token was returned.");
    }

    saveTokens({ access: parsed.access, refresh: parsed.refresh }, remember);

    let profile = parsed.user || null;
    try {
      const meData = await authAPI.me();
      profile = { ...(profile || {}), ...(meData || {}) };
    } catch {
      // Fallback to user object returned by token view
    }
    if (profile) {
      saveUserSession(profile);
    }

    onLoginSuccess?.(profile);

    const superuser = isSuperuserAccount(profile);
    const roleRoute = superuser
      ? "/dashboard"
      : profile?.role === "assistant"
      ? "/assistant-tasks"
      : "/orders";
    const requestedFrom = location.state?.from?.pathname;
    const redirectTo = superuser ? "/dashboard" : requestedFrom || roleRoute;

    if (mountedRef.current) {
      navigate(redirectTo, { replace: true });
    }
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (submitting) return;

    const trimmedUsername = username.trim();
    if (!trimmedUsername || !password) {
      setErrorMsg("Please enter both your username and password.");
      return;
    }

    setSubmitting(true);
    setErrorMsg("");
    setSuccessMsg("");

    try {
      const parsed = await authAPI.login({
        username: trimmedUsername,
        password,
      });

      if (parsed?.requires_email_otp) {
        setOtpRequired(true);
        setOtpIdentifier(parsed.email || parsed.username || trimmedUsername);
        setSuccessMsg(
          parsed.detail ||
            "A 6-digit verification OTP was sent to your email. Enter it below."
        );
        return;
      }

      await completeLogin(parsed);
    } catch (err) {
      const errData = err?.data || err?.response?.data;
      if (mountedRef.current) {
        if (errData?.requires_email_otp) {
          setOtpRequired(true);
          setOtpIdentifier(errData.email || errData.username || trimmedUsername);
          setSuccessMsg(
            errData.detail || "Enter the 6-digit OTP sent to your email to verify."
          );
        } else {
          setErrorMsg(
            err?.message ||
              "Unable to reach the server. Verify Django and CORS settings."
          );
        }
      }
    } finally {
      if (mountedRef.current) {
        setSubmitting(false);
      }
    }
  };

  const handleVerifyOtp = async (e) => {
    e.preventDefault();
    if (verifyingOtp || !otpIdentifier) return;
    setVerifyingOtp(true);
    setErrorMsg("");
    setSuccessMsg("");

    try {
      const res = await authAPI.verifyOtp({
        email: otpIdentifier,
        otp: otpCode.trim(),
      });
      setOtpRequired(false);
      setOtpCode("");
      setSuccessMsg(
        res?.message || "Email verified! Signing you in..."
      );
      const parsed = await authAPI.login({
        username: username.trim() || otpIdentifier,
        password,
      });
      if (parsed?.access) {
        await completeLogin(parsed);
      }
    } catch (err) {
      if (mountedRef.current) {
        setErrorMsg(err?.message || "Invalid or expired OTP.");
      }
    } finally {
      if (mountedRef.current) {
        setVerifyingOtp(false);
      }
    }
  };

  const handleResendOtp = async () => {
    if (resendingOtp || !otpIdentifier) return;
    setResendingOtp(true);
    setErrorMsg("");
    setSuccessMsg("");
    try {
      const res = await authAPI.sendOtp({ email: otpIdentifier });
      if (mountedRef.current) {
        setSuccessMsg(res?.message || "A new OTP has been sent to your email.");
      }
    } catch (err) {
      if (mountedRef.current) {
        setErrorMsg(err?.message || "Could not resend OTP.");
      }
    } finally {
      if (mountedRef.current) {
        setResendingOtp(false);
      }
    }
  };

  return (
    <div style={styles.page}>
      <div style={styles.shell}>
        <aside style={styles.brandPanel}>
          <div>
            <span style={styles.badge}>QueueLess Kenya</span>
            <h2 style={styles.brandTitle}>Pick up right where your queue left off.</h2>
            <p style={styles.brandCopy}>
              Sign in as a Client to hire assistants and track live errands, as an Assistant to
              handle assigned queue tasks, or as an Admin to dispatch runners.
            </p>
          </div>

          <img
            src="https://images.unsplash.com/photo-1556742049-0cfed4f6a45d?auto=format&fit=crop&w=900&q=80"
            alt="QueueLess Kenya login"
            style={styles.heroPhoto}
          />
        </aside>

        <div style={styles.formPanel}>
          <h1 style={styles.title}>Welcome back</h1>
          <p style={styles.subtitle}>Sign in to access your QueueLess Kenya account.</p>

          {otpRequired ? (
            <div style={styles.otpBox}>
              <form onSubmit={handleVerifyOtp}>
                <div style={styles.fieldGroup}>
                  <label htmlFor="loginOtp" style={styles.label}>
                    Email Verification OTP ({otpIdentifier})
                  </label>
                  <input
                    id="loginOtp"
                    type="text"
                    inputMode="numeric"
                    maxLength={6}
                    placeholder="Enter 6-digit OTP"
                    value={otpCode}
                    onChange={(e) => setOtpCode(e.target.value.replace(/\D/g, ""))}
                    style={{ ...styles.input, letterSpacing: "0.22em", fontWeight: 700 }}
                    required
                  />
                </div>
                <button
                  type="submit"
                  disabled={verifyingOtp}
                  style={styles.submitButton}
                >
                  {verifyingOtp ? "Verifying..." : "Verify & Sign In"}
                </button>
              </form>
              <div
                style={{
                  display: "flex",
                  justifyContent: "space-between",
                  alignItems: "center",
                  marginTop: "10px",
                  gap: "8px",
                }}
              >
                <button
                  type="button"
                  onClick={handleResendOtp}
                  disabled={resendingOtp}
                  style={styles.secondaryButton}
                >
                  {resendingOtp ? "Sending..." : "Resend OTP"}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setOtpRequired(false);
                    setOtpCode("");
                  }}
                  style={{
                    background: "transparent",
                    border: "none",
                    color: "#4b6b58",
                    fontWeight: 700,
                    fontSize: "0.82rem",
                    cursor: "pointer",
                  }}
                >
                  Back to Login
                </button>
              </div>
            </div>
          ) : (
            <form onSubmit={handleSubmit} noValidate>
              <div style={styles.fieldGroup}>
                <label htmlFor="username" style={styles.label}>
                  Username
                </label>
                <input
                  id="username"
                  type="text"
                  autoComplete="username"
                  placeholder="Enter your username"
                  value={username}
                  onChange={(e) => {
                    setUsername(e.target.value);
                    if (errorMsg) setErrorMsg("");
                  }}
                  disabled={submitting}
                  style={styles.input}
                  required
                />
              </div>

              <div style={styles.fieldGroup}>
                <label htmlFor="password" style={styles.label}>
                  Password
                </label>
                <div style={{ position: "relative", display: "flex", alignItems: "center" }}>
                  <input
                    id="password"
                    type={showPassword ? "text" : "password"}
                    autoComplete="current-password"
                    placeholder="Enter your password"
                    value={password}
                    onChange={(e) => {
                      setPassword(e.target.value);
                      if (errorMsg) setErrorMsg("");
                    }}
                    onKeyDown={(e) => {
                      if (typeof e.getModifierState === "function") {
                        setCapsLockOn(e.getModifierState("CapsLock"));
                      }
                    }}
                    onKeyUp={(e) => {
                      if (typeof e.getModifierState === "function") {
                        setCapsLockOn(e.getModifierState("CapsLock"));
                      }
                    }}
                    disabled={submitting}
                    style={{ ...styles.input, paddingRight: "68px" }}
                    required
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword((prev) => !prev)}
                    style={{
                      position: "absolute",
                      right: "10px",
                      padding: "5px 10px",
                      fontSize: "0.78rem",
                      fontWeight: 700,
                      color: "#15803d",
                      backgroundColor: "#dcfce7",
                      border: "1px solid #86efac",
                      borderRadius: "8px",
                      cursor: "pointer",
                    }}
                  >
                    {showPassword ? "Hide" : "Show"}
                  </button>
                </div>
                {capsLockOn && (
                  <span
                    style={{
                      display: "block",
                      marginTop: "5px",
                      fontSize: "0.8rem",
                      color: "#b45309",
                    }}
                  >
                    Caps Lock is on
                  </span>
                )}
              </div>

              <label
                style={{
                  display: "flex",
                  alignItems: "center",
                  gap: "8px",
                  marginBottom: "18px",
                  fontSize: "0.88rem",
                  cursor: "pointer",
                }}
              >
                <input
                  type="checkbox"
                  checked={remember}
                  onChange={(e) => setRemember(e.target.checked)}
                />
                <span>Keep me signed in</span>
              </label>

              <button type="submit" disabled={submitting} style={styles.submitButton}>
                {submitting ? "Signing in..." : "Sign In"}
              </button>
            </form>
          )}

          {successMsg && <div style={styles.feedbackSuccess}>{successMsg}</div>}
          {errorMsg && <div style={styles.feedbackError}>{errorMsg}</div>}

          <p style={styles.footerText}>
            New to QueueLess Kenya?{" "}
            <Link to="/signup" style={{ color: "#15803d", fontWeight: 700 }}>
              Create an account
            </Link>
          </p>
        </div>
      </div>
    </div>
  );
}