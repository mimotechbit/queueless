import { useEffect, useRef, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { authAPI, saveTokens, saveUserSession } from "../api";

const styles = {
  page: {
    minHeight: "calc(100vh - 72px)",
    display: "flex",
    alignItems: "center",
    justifyContent: "center",
    padding: "28px 16px",
    background: "linear-gradient(135deg, #ecfdf5 0%, #f0fdf4 55%, #dcfce7 100%)",
    color: "#0f291e",
  },
  shell: {
    width: "100%",
    maxWidth: "980px",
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
    padding: "36px 32px",
    display: "flex",
    flexDirection: "column",
    justifyContent: "space-between",
    gap: "22px",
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
    height: "190px",
    objectFit: "cover",
    borderRadius: "16px",
    border: "1px solid rgba(255, 255, 255, 0.22)",
    display: "block",
  },
  highlights: {
    display: "grid",
    gap: "10px",
    fontSize: "0.88rem",
    color: "#ecfdf5",
  },
  highlightItem: {
    backgroundColor: "rgba(255, 255, 255, 0.1)",
    padding: "10px 12px",
    borderRadius: "12px",
  },
  formPanel: {
    padding: "36px 32px",
    backgroundColor: "#ffffff",
  },
  title: {
    margin: "0 0 6px",
    fontSize: "1.75rem",
    fontWeight: 800,
    color: "#14532d",
  },
  subtitle: {
    margin: "0 0 20px",
    fontSize: "0.93rem",
    color: "#4b6b58",
  },
  roleGrid: {
    display: "grid",
    gridTemplateColumns: "repeat(2, minmax(0, 1fr))",
    gap: "12px",
    marginBottom: "18px",
  },
  roleButton: {
    textAlign: "left",
    padding: "14px",
    borderRadius: "14px",
    border: "1.5px solid #bbf7d0",
    backgroundColor: "#f8fdf9",
    color: "#14532d",
    cursor: "pointer",
  },
  roleButtonActive: {
    backgroundColor: "#15803d",
    border: "1.5px solid #15803d",
    color: "#ffffff",
    boxShadow: "0 8px 20px rgba(21, 128, 61, 0.22)",
  },
  fieldGroup: {
    marginBottom: "14px",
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
    padding: "11px 14px",
    fontSize: "0.94rem",
    color: "#0f291e",
    backgroundColor: "#f9fefb",
    border: "1.5px solid #bbf7d0",
    borderRadius: "12px",
    outline: "none",
  },
  termsRow: {
    display: "flex",
    alignItems: "center",
    gap: "10px",
    marginBottom: "18px",
    fontSize: "0.88rem",
    color: "#334e3f",
    cursor: "pointer",
  },
  submitButton: {
    width: "100%",
    padding: "13px 18px",
    fontSize: "0.98rem",
    fontWeight: 700,
    color: "#ffffff",
    background: "linear-gradient(135deg, #16a34a 0%, #15803d 100%)",
    border: "none",
    borderRadius: "12px",
    cursor: "pointer",
  },
  secondaryButton: {
    padding: "10px 14px",
    fontSize: "0.86rem",
    fontWeight: 700,
    color: "#15803d",
    backgroundColor: "#f0fdf4",
    border: "1px solid #86efac",
    borderRadius: "10px",
    cursor: "pointer",
  },
  otpBox: {
    padding: "18px",
    borderRadius: "16px",
    border: "1.5px solid #86efac",
    backgroundColor: "#f8fdf9",
    marginBottom: "14px",
  },
  errorAlert: {
    marginBottom: "14px",
    padding: "11px 14px",
    borderRadius: "12px",
    backgroundColor: "#fef2f2",
    border: "1px solid #fecaca",
    color: "#b91c1c",
    fontSize: "0.88rem",
  },
  successAlert: {
    marginBottom: "14px",
    padding: "11px 14px",
    borderRadius: "12px",
    backgroundColor: "#f0fdf4",
    border: "1px solid #86efac",
    color: "#15803d",
    fontSize: "0.88rem",
    fontWeight: 600,
  },
  fieldError: {
    display: "block",
    marginTop: "4px",
    fontSize: "0.8rem",
    color: "#b91c1c",
  },
  footerText: {
    marginTop: "18px",
    textAlign: "center",
    fontSize: "0.88rem",
    color: "#4b6b58",
  },
};

function firstError(value) {
  if (!value) return "";
  if (Array.isArray(value)) return value[0];
  if (typeof value === "string") return value;
  return "";
}

function normalizeKenyanPhone(phone) {
  const cleaned = phone.replace(/\s+/g, "");
  if (cleaned.startsWith("0") && cleaned.length === 10) {
    return `+254${cleaned.slice(1)}`;
  }
  if (cleaned.startsWith("254") && cleaned.length === 12) {
    return `+${cleaned}`;
  }
  return cleaned;
}

export default function Signup({ onSignupSuccess }) {
  const [role, setRole] = useState("client");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [fieldErrors, setFieldErrors] = useState({});
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");
  const [submitting, setSubmitting] = useState(false);

  // Email OTP state
  const [otpStep, setOtpStep] = useState(false);
  const [otpIdentifier, setOtpIdentifier] = useState("");
  const [otpCode, setOtpCode] = useState("");
  const [verifyingOtp, setVerifyingOtp] = useState(false);
  const [resendingOtp, setResendingOtp] = useState(false);

  const navigate = useNavigate();
  const redirectTimerRef = useRef(null);

  useEffect(() => {
    return () => {
      if (redirectTimerRef.current) {
        clearTimeout(redirectTimerRef.current);
      }
    };
  }, []);

  const clearField = (name) => {
    setFieldErrors((prev) => {
      if (!prev[name]) return prev;
      const next = { ...prev };
      delete next[name];
      return next;
    });
  };

  const handleVerifyOtp = async (e) => {
    e.preventDefault();
    if (verifyingOtp) return;
    setError("");
    setSuccess("");

    const trimmedOtp = otpCode.trim();
    if (!trimmedOtp || trimmedOtp.length < 4) {
      setError("Enter the verification OTP sent to your email.");
      return;
    }

    setVerifyingOtp(true);
    try {
      const res = await authAPI.verifyOtp({
        email: otpIdentifier,
        otp: trimmedOtp,
      });
      setSuccess(res?.message || "Email verified! Redirecting to login...");
      redirectTimerRef.current = setTimeout(
        () => navigate("/login", { replace: true }),
        900
      );
    } catch (err) {
      setError(err?.message || "Invalid or expired OTP.");
    } finally {
      setVerifyingOtp(false);
    }
  };

  const handleResendOtp = async () => {
    if (resendingOtp || !otpIdentifier) return;
    setResendingOtp(true);
    setError("");
    setSuccess("");
    try {
      const res = await authAPI.sendOtp({ email: otpIdentifier });
      setSuccess(res?.message || "A new OTP has been sent to your email.");
    } catch (err) {
      setError(err?.message || "Could not resend OTP.");
    } finally {
      setResendingOtp(false);
    }
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (submitting) return;
    setError("");
    setSuccess("");
    setFieldErrors({});

    const form = e.currentTarget;
    const raw = Object.fromEntries(new FormData(form));

    const payload = {
      role,
      username: raw.username?.trim() || "",
      phone_number: normalizeKenyanPhone(raw.phone || ""),
      email: raw.email?.trim().toLowerCase() || "",
      password,
      confirm_password: confirmPassword,
      terms: form.terms.checked,
    };

    if (!payload.username || !payload.password) {
      setError("Username and password are required.");
      return;
    }
    if (payload.password !== payload.confirm_password) {
      setError("Passwords do not match.");
      return;
    }
    if (!payload.terms) {
      setError("You must agree to the Terms and Conditions.");
      return;
    }

    setSubmitting(true);
    try {
      const result = await authAPI.register(payload);
      const accessToken = result?.access || result?.token;
      if (accessToken) {
        saveTokens({ access: accessToken, refresh: result?.refresh }, true);
        let resolvedUser = result?.user || {
          username: payload.username,
          email: payload.email,
          phone_number: payload.phone_number,
          role,
          is_superuser: false,
        };
        try {
          const meData = await authAPI.me();
          resolvedUser = { ...resolvedUser, ...(meData || {}), is_superuser: false };
        } catch {
          // Keep registered profile details if /me/ is unavailable
        }
        saveUserSession(resolvedUser);
        onSignupSuccess?.(resolvedUser);
        navigate(role === "assistant" ? "/assistant-tasks" : "/orders", {
          replace: true,
        });
        return;
      }

      form.reset();
      setPassword("");
      setConfirmPassword("");

      if (result?.requires_email_otp && payload.email) {
        setOtpIdentifier(payload.email);
        setOtpStep(true);
        setSuccess(
          result?.message ||
            `Account created! Enter the 6-digit OTP sent to ${payload.email}.`
        );
      } else {
        setSuccess(result?.message || "Account created! Redirecting to login...");
        redirectTimerRef.current = setTimeout(
          () => navigate("/login", { replace: true }),
          1000
        );
      }
    } catch (err) {
      const data = err?.response?.data || err?.data;
      if (data && typeof data === "object") {
        setFieldErrors(data);
      }
      setError(
        firstError(data?.detail) ||
          firstError(data?.non_field_errors) ||
          err.message ||
          "Could not reach the server. Check that Django is running and CORS is enabled."
      );
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div style={styles.page}>
      <div style={styles.shell}>
        <aside style={styles.brandPanel}>
          <div>
            <span style={styles.badge}>QueueLess Kenya</span>
            <h2 style={styles.brandTitle}>Skip the wait or earn for your time.</h2>
            <p style={styles.brandCopy}>
              Register as a Client to hire queue assistants, or as a Queue Assistant to accept
              queue tasks and get paid.
            </p>
          </div>

          <img
            src="https://images.unsplash.com/photo-1573497019940-1c28c88b4f3e?auto=format&fit=crop&w=900&q=80"
            alt="QueueLess Kenya signup"
            style={styles.heroPhoto}
          />

          <div style={styles.highlights}>
            <div style={styles.highlightItem}>
              Clients book queue runs, pay via M-Pesa, add comments, and file complaints
            </div>
            <div style={styles.highlightItem}>
              Assistants browse open queues, share live GPS & stage progress, and mark tasks completed
            </div>
          </div>
        </aside>

        <div style={styles.formPanel}>
          <h1 style={styles.title}>
            {otpStep ? "Verify your email" : "Create your account"}
          </h1>
          <p style={styles.subtitle}>
            {otpStep
              ? `Enter the 6-digit code sent to ${otpIdentifier}.`
              : "Select your role to get started."}
          </p>

          {error && <div style={styles.errorAlert}>{error}</div>}
          {success && <div style={styles.successAlert}>{success}</div>}

          {otpStep ? (
            <div style={styles.otpBox}>
              <form onSubmit={handleVerifyOtp}>
                <div style={styles.fieldGroup}>
                  <label htmlFor="otpCode" style={styles.label}>
                    Email Verification OTP
                  </label>
                  <input
                    id="otpCode"
                    name="otpCode"
                    type="text"
                    inputMode="numeric"
                    maxLength={6}
                    placeholder="Enter 6-digit OTP"
                    value={otpCode}
                    onChange={(e) => setOtpCode(e.target.value.replace(/\D/g, ""))}
                    style={{
                      ...styles.input,
                      letterSpacing: "0.25em",
                      fontWeight: 700,
                    }}
                    required
                  />
                </div>

                <button
                  type="submit"
                  disabled={verifyingOtp}
                  style={styles.submitButton}
                >
                  {verifyingOtp ? "Verifying OTP..." : "Verify Email OTP"}
                </button>
              </form>

              <div
                style={{
                  display: "flex",
                  justifyContent: "space-between",
                  alignItems: "center",
                  marginTop: "12px",
                  gap: "8px",
                  flexWrap: "wrap",
                }}
              >
                <button
                  type="button"
                  onClick={handleResendOtp}
                  disabled={resendingOtp}
                  style={styles.secondaryButton}
                >
                  {resendingOtp ? "Resending..." : "Resend OTP"}
                </button>
                <Link
                  to="/login"
                  style={{ color: "#15803d", fontWeight: 700, fontSize: "0.86rem" }}
                >
                  Go to Login →
                </Link>
              </div>
            </div>
          ) : (
            <>
              <div style={styles.roleGrid}>
                <button
                  type="button"
                  onClick={() => {
                    setRole("client");
                    clearField("role");
                  }}
                  aria-pressed={role === "client"}
                  style={{
                    ...styles.roleButton,
                    ...(role === "client" ? styles.roleButtonActive : {}),
                  }}
                >
                  <strong style={{ display: "block", marginBottom: "4px" }}>
                    Hire an Assistant
                  </strong>
                  <span style={{ fontSize: "0.8rem", opacity: 0.92 }}>
                    Client — Request queue help & skip lines
                  </span>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    setRole("assistant");
                    clearField("role");
                  }}
                  aria-pressed={role === "assistant"}
                  style={{
                    ...styles.roleButton,
                    ...(role === "assistant" ? styles.roleButtonActive : {}),
                  }}
                >
                  <strong style={{ display: "block", marginBottom: "4px" }}>
                    Be an Assistant
                  </strong>
                  <span style={{ fontSize: "0.8rem", opacity: 0.92 }}>
                    Assistant — Stand in queues & earn
                  </span>
                </button>
              </div>
              {fieldErrors.role && (
                <span style={styles.fieldError}>{firstError(fieldErrors.role)}</span>
              )}

              <form onSubmit={handleSubmit}>
                <div style={styles.fieldGroup}>
                  <label htmlFor="username" style={styles.label}>
                    Username
                  </label>
                  <input
                    id="username"
                    name="username"
                    type="text"
                    autoComplete="username"
                    placeholder="e.g. queue_user"
                    style={styles.input}
                    onChange={() => clearField("username")}
                    required
                  />
                  {fieldErrors.username && (
                    <span style={styles.fieldError}>{firstError(fieldErrors.username)}</span>
                  )}
                </div>

                <div style={styles.fieldGroup}>
                  <label htmlFor="phone" style={styles.label}>
                    Phone Number
                  </label>
                  <input
                    id="phone"
                    name="phone"
                    type="tel"
                    autoComplete="tel"
                    placeholder="0712 345 678"
                    style={styles.input}
                    onChange={() => clearField("phone_number")}
                    required
                  />
                  {fieldErrors.phone_number && (
                    <span style={styles.fieldError}>
                      {firstError(fieldErrors.phone_number)}
                    </span>
                  )}
                </div>

                <div style={styles.fieldGroup}>
                  <label htmlFor="email" style={styles.label}>
                    Email
                  </label>
                  <input
                    id="email"
                    name="email"
                    type="email"
                    autoComplete="email"
                    placeholder="you@example.com"
                    style={styles.input}
                    onChange={() => clearField("email")}
                    required
                  />
                  {fieldErrors.email && (
                    <span style={styles.fieldError}>{firstError(fieldErrors.email)}</span>
                  )}
                </div>

                <div style={styles.fieldGroup}>
                  <label htmlFor="password" style={styles.label}>
                    Password
                  </label>
                  <div style={{ position: "relative", display: "flex", alignItems: "center" }}>
                    <input
                      id="password"
                      name="password"
                      type={showPassword ? "text" : "password"}
                      autoComplete="new-password"
                      placeholder="At least 6 characters"
                      value={password}
                      onChange={(e) => {
                        setPassword(e.target.value);
                        clearField("password");
                      }}
                      style={{ ...styles.input, paddingRight: "64px" }}
                      required
                    />
                    <button
                      type="button"
                      onClick={() => setShowPassword((prev) => !prev)}
                      style={{
                        position: "absolute",
                        right: "10px",
                        border: "none",
                        background: "transparent",
                        color: "#15803d",
                        fontWeight: 700,
                        fontSize: "0.8rem",
                        cursor: "pointer",
                      }}
                    >
                      {showPassword ? "Hide" : "Show"}
                    </button>
                  </div>
                  {fieldErrors.password && (
                    <span style={styles.fieldError}>{firstError(fieldErrors.password)}</span>
                  )}
                </div>

                <div style={styles.fieldGroup}>
                  <label htmlFor="confirmPassword" style={styles.label}>
                    Confirm Password
                  </label>
                  <input
                    id="confirmPassword"
                    name="confirmPassword"
                    type={showPassword ? "text" : "password"}
                    autoComplete="new-password"
                    placeholder="Re-enter password"
                    value={confirmPassword}
                    onChange={(e) => {
                      setConfirmPassword(e.target.value);
                      clearField("confirm_password");
                    }}
                    style={styles.input}
                    required
                  />
                  {fieldErrors.confirm_password && (
                    <span style={styles.fieldError}>
                      {firstError(fieldErrors.confirm_password)}
                    </span>
                  )}
                </div>

                <label style={styles.termsRow}>
                  <input
                    type="checkbox"
                    name="terms"
                    onChange={() => clearField("terms")}
                    required
                  />
                  <span>I agree to the Terms and Conditions</span>
                </label>
                {fieldErrors.terms && (
                  <span style={styles.fieldError}>{firstError(fieldErrors.terms)}</span>
                )}

                <button type="submit" disabled={submitting} style={styles.submitButton}>
                  {submitting ? "Creating account..." : "Create Account"}
                </button>
              </form>
            </>
          )}

          <p style={styles.footerText}>
            Already have an account?{" "}
            <Link to="/login" style={{ color: "#15803d", fontWeight: 700 }}>
              Login
            </Link>
          </p>
        </div>
      </div>
    </div>
  );
}