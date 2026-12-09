import React, { useEffect, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { getAccessToken, getStoredUser, isSuperuserAccount } from "../api";

const SLIDES = [
  {
    badge: "QueueLess Kenya • Skip the Queue",
    title: "Your time matters. Let a vetted assistant hold your spot.",
    desc: "Book a queue assistant or register to work as one. Sign up or log in first to create orders, pay via M-Pesa, and track progress.",
    img: "https://images.unsplash.com/photo-1521791136064-7986c2920216?auto=format&fit=crop&w=1600&q=80",
    primaryTo: "/request",
    primaryLabel: "Request a Service",
  },
  {
    badge: "Offices, Errands & Live Updates",
    title: "Queue holding, document runs, and errands—all tracked.",
    desc: "Follow orders from Awaiting Payment to completion, add client comments, or raise a complaint whenever needed.",
    img: "https://images.unsplash.com/photo-1497366216548-37526070297c?auto=format&fit=crop&w=1600&q=80",
    primaryTo: "/request",
    primaryLabel: "Book Queue Help",
  },
];

const SERVICES = [
  {
    title: "Queue Holding & Line Standing",
    desc: "Have a queue assistant hold your place at busy service counters or offices while you handle other tasks.",
    img: "https://images.unsplash.com/photo-1554224155-6726b3ff858f?auto=format&fit=crop&w=900&q=80",
  },
  {
    title: "Document Submission & Collection",
    desc: "Reliable drop-offs and pick-ups with client comments, status tracking, and M-Pesa confirmation.",
    img: "https://images.unsplash.com/photo-1573164713988-8665fc963095?auto=format&fit=crop&w=900&q=80",
  },
  {
    title: "Business Errand Packages",
    desc: "Routine office and shop errands with clear KES pricing, instant order alerts, and complaint support.",
    img: "https://images.unsplash.com/photo-1586528116311-ad8dd3c8310d?auto=format&fit=crop&w=900&q=80",
  },
];

const STEPS = [
  {
    step: "1",
    title: "Sign Up or Log In",
    desc: "Choose Client (Hire an Assistant) or Assistant (Be an Assistant) to unlock ordering and your role workspace.",
  },
  {
    step: "2",
    title: "Submit Order & Pay via M-Pesa",
    desc: "Pick or save a location, enter KES amount and notes. Orders start in Awaiting Payment and alert operations.",
  },
  {
    step: "3",
    title: "Comment, Complete & Track",
    desc: "Clients post comments or complaints; assistants accept and complete queues; admins monitor activity.",
  },
];

export default function Home({ isAuthenticated: propAuth }) {
  const [slideIdx, setSlideIdx] = useState(0);
  const [paused, setPaused] = useState(false);
  const navigate = useNavigate();

  const isAuthed = typeof propAuth === "boolean" ? propAuth : Boolean(getAccessToken());
  const user = getStoredUser();
  const isSuperuser = isAuthed && isSuperuserAccount(user);
  const isAssistant = isAuthed && !isSuperuser && user?.role === "assistant";

  useEffect(() => {
    if (paused) return;
    const id = setInterval(() => {
      setSlideIdx((prev) => (prev + 1) % SLIDES.length);
    }, 5000);
    return () => clearInterval(id);
  }, [paused]);

  const handleOrderAction = (e, targetPath = "/request") => {
    if (!isAuthed) {
      e.preventDefault();
      navigate("/login", { state: { from: { pathname: targetPath } } });
    }
  };

  const active = SLIDES[slideIdx];
  const workspaceLink = isSuperuser
    ? "/dashboard"
    : isAssistant
    ? "/assistant-tasks"
    : "/orders";
  const workspaceLabel = isSuperuser ? "Open Admin Dashboard" : "Go to Workspace";

  return (
    <div style={{ width: "100%", padding: "28px clamp(16px, 4vw, 48px) 64px" }}>
      <section
        onMouseEnter={() => setPaused(true)}
        onMouseLeave={() => setPaused(false)}
        style={{
          position: "relative",
          borderRadius: "24px",
          overflow: "hidden",
          minHeight: "450px",
          display: "flex",
          alignItems: "center",
          marginBottom: "52px",
          border: "1px solid var(--border)",
          boxShadow: "var(--shadow-lg)",
        }}
      >
        {SLIDES.map((s, idx) => (
          <div
            key={s.title}
            style={{
              position: "absolute",
              inset: 0,
              backgroundImage: `linear-gradient(95deg, rgba(5, 46, 22, 0.92) 0%, rgba(6, 78, 59, 0.78) 55%, rgba(0, 0, 0, 0.35) 100%), url("${s.img}")`,
              backgroundSize: "cover",
              backgroundPosition: "center",
              opacity: idx === slideIdx ? 1 : 0,
              transition: "opacity 0.7s ease-in-out",
              zIndex: 0,
            }}
          />
        ))}

        <div
          style={{
            position: "relative",
            zIndex: 2,
            maxWidth: "660px",
            padding: "48px clamp(20px, 4vw, 44px)",
            color: "#ffffff",
          }}
        >
          <span
            style={{
              display: "inline-block",
              background: "rgba(34, 197, 94, 0.22)",
              border: "1px solid rgba(134, 239, 172, 0.45)",
              color: "#bbf7d0",
              fontSize: "0.78rem",
              fontWeight: 700,
              padding: "5px 14px",
              borderRadius: "999px",
              marginBottom: "14px",
              textTransform: "uppercase",
            }}
          >
            {active.badge}
          </span>

          <h1
            style={{
              fontSize: "clamp(1.9rem, 4vw, 2.85rem)",
              lineHeight: 1.15,
              fontWeight: 800,
              margin: "0 0 14px",
            }}
          >
            {active.title}
          </h1>

          <p
            style={{
              fontSize: "1.02rem",
              color: "#e2e8f0",
              lineHeight: 1.6,
              margin: "0 0 26px",
            }}
          >
            {active.desc}
          </p>

          <div style={{ display: "flex", gap: "12px", flexWrap: "wrap" }}>
            {isSuperuser ? (
              <Link to="/dashboard" className="ql-btn-primary" style={{ padding: "13px 24px" }}>
                Open Admin Dashboard
              </Link>
            ) : isAssistant ? (
              <Link to="/assistant-tasks" className="ql-btn-primary" style={{ padding: "13px 24px" }}>
                Open Assistant Tasks
              </Link>
            ) : (
              <Link
                to={active.primaryTo}
                onClick={(e) => handleOrderAction(e, active.primaryTo)}
                className="ql-btn-primary"
                style={{ padding: "13px 24px" }}
              >
                {isAuthed ? active.primaryLabel : "Login to Order"}
              </Link>
            )}

            {isAuthed ? (
              <Link
                to={workspaceLink}
                style={{
                  textDecoration: "none",
                  color: "#ffffff",
                  background: "rgba(255, 255, 255, 0.14)",
                  border: "1px solid rgba(255, 255, 255, 0.3)",
                  padding: "13px 22px",
                  borderRadius: "10px",
                  fontWeight: 600,
                }}
              >
                {workspaceLabel}
              </Link>
            ) : (
              <Link
                to="/signup"
                style={{
                  textDecoration: "none",
                  color: "#ffffff",
                  background: "rgba(255, 255, 255, 0.14)",
                  border: "1px solid rgba(255, 255, 255, 0.3)",
                  padding: "13px 22px",
                  borderRadius: "10px",
                  fontWeight: 600,
                }}
              >
                Create Account
              </Link>
            )}
          </div>
        </div>
      </section>

      <section id="services" style={{ marginBottom: "56px" }}>
        <h2
          style={{
            fontSize: "1.6rem",
            fontWeight: 800,
            color: "var(--text-main)",
            margin: "0 0 8px",
          }}
        >
          Services
        </h2>
        <p style={{ margin: "0 0 22px", color: "var(--text-muted)" }}>
          {isAuthed
            ? "Choose a service below to place a new order."
            : "Log in or sign up first before ordering any service."}
        </p>

        <div
          style={{
            display: "grid",
            gridTemplateColumns: "repeat(auto-fit, minmax(280px, 1fr))",
            gap: "24px",
          }}
        >
          {SERVICES.map((item) => (
            <div
              key={item.title}
              style={{
                background: "var(--bg-surface)",
                borderRadius: "16px",
                overflow: "hidden",
                border: "1px solid var(--border)",
                boxShadow: "var(--shadow-lg)",
              }}
            >
              <img
                src={item.img}
                alt={item.title}
                style={{ width: "100%", height: "185px", objectFit: "cover", display: "block" }}
              />
              <div style={{ padding: "20px" }}>
                <h3
                  style={{
                    margin: "0 0 8px",
                    fontSize: "1.12rem",
                    color: "var(--text-main)",
                  }}
                >
                  {item.title}
                </h3>
                <p
                  style={{
                    margin: "0 0 14px",
                    fontSize: "0.92rem",
                    color: "var(--text-muted)",
                    lineHeight: 1.5,
                  }}
                >
                  {item.desc}
                </p>
                <Link
                  to={isSuperuser ? "/dashboard" : isAssistant ? "/assistant-tasks" : "/request"}
                  onClick={(e) => {
                    if (!isSuperuser && !isAssistant) {
                      handleOrderAction(e, "/request");
                    }
                  }}
                  style={{
                    color: "var(--primary)",
                    fontWeight: 700,
                    textDecoration: "none",
                    fontSize: "0.9rem",
                  }}
                >
                  {isSuperuser
                    ? "Manage in Dashboard →"
                    : isAssistant
                    ? "View Assistant Tasks →"
                    : isAuthed
                    ? "Order Service →"
                    : "Login / Signup to Order →"}
                </Link>
              </div>
            </div>
          ))}
        </div>
      </section>

      <section id="how-it-works">
        <h2
          style={{
            fontSize: "1.6rem",
            fontWeight: 800,
            color: "var(--text-main)",
            margin: "0 0 8px",
          }}
        >
          How It Works
        </h2>
        <p style={{ margin: "0 0 22px", color: "var(--text-muted)" }}>
          Simple role-based workflows for clients, assistants, and operations.
        </p>

        <div
          style={{
            display: "grid",
            gridTemplateColumns: "repeat(auto-fit, minmax(260px, 1fr))",
            gap: "24px",
          }}
        >
          {STEPS.map((s) => (
            <div
              key={s.step}
              style={{
                background: "var(--bg-surface)",
                borderRadius: "16px",
                padding: "22px",
                border: "1px solid var(--border)",
              }}
            >
              <span
                style={{
                  display: "inline-flex",
                  alignItems: "center",
                  justifyContent: "center",
                  width: "32px",
                  height: "32px",
                  borderRadius: "9px",
                  background: "var(--primary-light)",
                  color: "var(--primary)",
                  fontWeight: 800,
                  marginBottom: "12px",
                }}
              >
                {s.step}
              </span>
              <h3
                style={{
                  margin: "0 0 8px",
                  fontSize: "1.1rem",
                  color: "var(--text-main)",
                }}
              >
                {s.title}
              </h3>
              <p
                style={{
                  margin: 0,
                  fontSize: "0.92rem",
                  color: "var(--text-muted)",
                  lineHeight: 1.55,
                }}
              >
                {s.desc}
              </p>
            </div>
          ))}
        </div>
      </section>
    </div>
  );
}