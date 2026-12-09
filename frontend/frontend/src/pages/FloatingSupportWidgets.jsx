import React, { useState } from "react";
import { chatbotAPI, getAccessToken } from "../api";

const WHATSAPP_NUMBER = (
  import.meta.env?.VITE_WHATSAPP_NUMBER || "254700000000"
).replace(/\D/g, "");

const QUICK_PROMPTS = [
  "How do I pay?",
  "Track my order",
  "How do quotes work?",
  "Assistant commission",
];

function getLocalFallbackReply(text) {
  const q = text.toLowerCase();
  if (q.includes("pay") || q.includes("mpesa") || q.includes("stk")) {
    return "Once an admin sends your KES quote, open Client Orders to pay via M-Pesa STK Push or submit a manual M-Pesa transaction code.";
  }
  if (q.includes("quote") || q.includes("price") || q.includes("cost")) {
    return "When you submit a request, it starts under Pending Quote. An admin reviews your errand and sets the exact KES quote before payment.";
  }
  if (q.includes("track") || q.includes("order") || q.includes("status")) {
    return "Go to Client Orders to see live stage updates, ETA, assistant phone number, and the live OpenStreetMap tracker.";
  }
  if (q.includes("assistant") || q.includes("commission")) {
    return "Approved assistants accept errands, share live GPS/stage updates, and receive commission payouts recorded in the admin dashboard.";
  }
  return "Ask me about price quotes, M-Pesa STK/manual payments, order tracking, or tap WhatsApp to chat directly with QueueLess Kenya support.";
}

export default function FloatingSupportWidgets() {
  const [open, setOpen] = useState(false);
  const [input, setInput] = useState("");
  const [sending, setSending] = useState(false);
  const [messages, setMessages] = useState([
    {
      from: "bot",
      text: "Hi! I'm the QueueLess Kenya assistant. Ask about quotes, M-Pesa payments, or order tracking.",
    },
  ]);

  const sendMessage = async (rawText) => {
    const text = (rawText ?? input).trim();
    if (!text || sending) return;

    setMessages((prev) => [...prev, { from: "user", text }]);
    if (rawText === undefined) setInput("");
    setSending(true);

    try {
      if (getAccessToken()) {
        const res = await chatbotAPI.ask(text);
        setMessages((prev) => [
          ...prev,
          { from: "bot", text: res?.reply || getLocalFallbackReply(text) },
        ]);
      } else {
        setMessages((prev) => [...prev, { from: "bot", text: getLocalFallbackReply(text) }]);
      }
    } catch {
      setMessages((prev) => [...prev, { from: "bot", text: getLocalFallbackReply(text) }]);
    } finally {
      setSending(false);
    }
  };

  const whatsappUrl = `https://wa.me/${WHATSAPP_NUMBER}?text=${encodeURIComponent(
    "Hello QueueLess Kenya support, I need assistance with my queue/errand request."
  )}`;

  return (
    <div
      style={{
        position: "fixed",
        right: "20px",
        bottom: "20px",
        zIndex: 999,
        display: "flex",
        flexDirection: "column",
        alignItems: "flex-end",
        gap: "10px",
      }}
    >
      {open && (
        <div
          style={{
            width: "min(340px, calc(100vw - 32px))",
            backgroundColor: "var(--bg-surface, #ffffff)",
            border: "1px solid var(--border, #e5e7eb)",
            borderRadius: "16px",
            boxShadow: "0 14px 34px rgba(0, 0, 0, 0.16)",
            overflow: "hidden",
          }}
        >
          <div
            style={{
              backgroundColor: "#15803d",
              color: "#ffffff",
              padding: "12px 14px",
              display: "flex",
              justifyContent: "space-between",
              alignItems: "center",
              fontWeight: 700,
              fontSize: "0.9rem",
            }}
          >
            <span>QueueLess Chat Help</span>
            <button
              type="button"
              onClick={() => setOpen(false)}
              style={{
                background: "transparent",
                border: "none",
                color: "#ffffff",
                fontWeight: 800,
                cursor: "pointer",
                fontSize: "1rem",
              }}
              aria-label="Close chat"
            >
              ×
            </button>
          </div>

          <div
            style={{
              maxHeight: "230px",
              overflowY: "auto",
              padding: "12px",
              display: "flex",
              flexDirection: "column",
              gap: "8px",
            }}
          >
            {messages.map((m, idx) => (
              <div
                key={idx}
                style={{
                  alignSelf: m.from === "user" ? "flex-end" : "flex-start",
                  backgroundColor: m.from === "user" ? "#15803d" : "var(--bg-page, #f3f4f6)",
                  color: m.from === "user" ? "#ffffff" : "var(--text-main, #111827)",
                  padding: "8px 11px",
                  borderRadius: "12px",
                  fontSize: "0.82rem",
                  lineHeight: 1.4,
                  maxWidth: "85%",
                  whiteSpace: "pre-line",
                }}
              >
                {m.text}
              </div>
            ))}
          </div>

          <div style={{ padding: "0 12px 8px", display: "flex", gap: "6px", flexWrap: "wrap" }}>
            {QUICK_PROMPTS.map((qp) => (
              <button
                key={qp}
                type="button"
                onClick={() => sendMessage(qp)}
                style={{
                  padding: "4px 8px",
                  borderRadius: "999px",
                  border: "1px solid var(--border, #d1d5db)",
                  backgroundColor: "var(--bg-page, #f9fafb)",
                  color: "var(--text-main, #111827)",
                  fontSize: "0.72rem",
                  fontWeight: 600,
                  cursor: "pointer",
                }}
              >
                {qp}
              </button>
            ))}
          </div>

          <form
            onSubmit={(e) => {
              e.preventDefault();
              sendMessage();
            }}
            style={{
              display: "flex",
              gap: "6px",
              padding: "10px 12px",
              borderTop: "1px solid var(--border, #e5e7eb)",
            }}
          >
            <input
              type="text"
              placeholder="Type a question..."
              value={input}
              onChange={(e) => setInput(e.target.value)}
              style={{
                flex: 1,
                padding: "7px 10px",
                borderRadius: "8px",
                border: "1px solid var(--border, #d1d5db)",
                backgroundColor: "var(--bg-surface, #ffffff)",
                color: "var(--text-main, #111827)",
                fontSize: "0.82rem",
              }}
            />
            <button
              type="submit"
              disabled={sending}
              style={{
                padding: "7px 12px",
                borderRadius: "8px",
                border: "none",
                backgroundColor: "#15803d",
                color: "#ffffff",
                fontWeight: 700,
                fontSize: "0.82rem",
                cursor: "pointer",
              }}
            >
              Send
            </button>
          </form>
        </div>
      )}

      <div style={{ display: "flex", gap: "10px", alignItems: "center" }}>
        <button
          type="button"
          onClick={() => setOpen((prev) => !prev)}
          style={{
            padding: "10px 14px",
            borderRadius: "999px",
            border: "1px solid #15803d",
            backgroundColor: "#ffffff",
            color: "#15803d",
            fontWeight: 800,
            fontSize: "0.84rem",
            boxShadow: "0 8px 20px rgba(0, 0, 0, 0.14)",
            cursor: "pointer",
          }}
        >
          {open ? "Hide Chat" : "Chat Bot"}
        </button>

        <a
          href={whatsappUrl}
          target="_blank"
          rel="noopener noreferrer"
          style={{
            padding: "10px 16px",
            borderRadius: "999px",
            backgroundColor: "#25D366",
            color: "#ffffff",
            fontWeight: 800,
            fontSize: "0.84rem",
            textDecoration: "none",
            boxShadow: "0 8px 20px rgba(37, 211, 102, 0.35)",
          }}
        >
          WhatsApp
        </a>
      </div>
    </div>
  );
}