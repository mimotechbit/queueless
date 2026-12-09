import React, { useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { getStoredUser, ordersAPI } from "../api";

const SAVED_LOCATIONS_KEY = "ql_saved_locations";

const DEFAULT_LOCATIONS = [
  "Huduma Centre GPO, Nairobi",
  "KRA Times Tower, Nairobi",
  "NTSA Thika Road / Industrial Area",
];

const styles = {
  wrap: {
    maxWidth: "780px",
    width: "100%",
    margin: "0 auto",
    padding: "40px clamp(16px, 4vw, 32px)",
  },
  card: {
    backgroundColor: "var(--bg-surface)",
    border: "1px solid var(--border)",
    borderRadius: "20px",
    padding: "32px 28px",
    boxShadow: "var(--shadow-lg)",
  },
  chipsRow: {
    display: "flex",
    flexWrap: "wrap",
    gap: "8px",
    marginBottom: "18px",
  },
  chip: {
    padding: "7px 12px",
    borderRadius: "999px",
    border: "1px solid var(--border)",
    backgroundColor: "var(--primary-light)",
    color: "var(--primary)",
    fontSize: "0.82rem",
    fontWeight: 700,
    cursor: "pointer",
  },
  group: { marginBottom: "16px" },
  label: {
    display: "block",
    marginBottom: "6px",
    fontWeight: 700,
    fontSize: "0.88rem",
    color: "var(--text-main)",
  },
  hint: {
    margin: "5px 0 0",
    fontSize: "0.78rem",
    color: "var(--text-muted)",
  },
  input: {
    width: "100%",
    padding: "11px 14px",
    borderRadius: "12px",
    border: "1.5px solid var(--border)",
    backgroundColor: "var(--bg-page)",
    color: "var(--text-main)",
    fontSize: "0.95rem",
  },
  btn: {
    width: "100%",
    padding: "13px 18px",
    borderRadius: "12px",
    border: "none",
    background: "linear-gradient(135deg, #16a34a 0%, #15803d 100%)",
    color: "#ffffff",
    fontWeight: 700,
    fontSize: "0.98rem",
    cursor: "pointer",
  },
};

export default function Requestservice() {
  const navigate = useNavigate();
  const user = getStoredUser();
  const redirectTimerRef = useRef(null);

  const [serviceType, setServiceType] = useState("queue_holding");
  const [locationOrOffice, setLocationOrOffice] = useState("");
  const [estimatedBudgetKes, setEstimatedBudgetKes] = useState("");
  const [clientComment, setClientComment] = useState("");
  const [saveLocation, setSaveLocation] = useState(true);
  const [savedLocations, setSavedLocations] = useState(DEFAULT_LOCATIONS);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");

  useEffect(() => {
    try {
      const raw = localStorage.getItem(SAVED_LOCATIONS_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed) && parsed.length > 0) {
          setSavedLocations(parsed);
        }
      }
    } catch {
      // Ignore storage error
    }

    return () => {
      if (redirectTimerRef.current) {
        clearTimeout(redirectTimerRef.current);
      }
    };
  }, []);

  const persistLocation = (loc) => {
    const cleaned = loc.trim();
    if (!cleaned) return;
    setSavedLocations((prev) => {
      const next = [
        cleaned,
        ...prev.filter((item) => item.toLowerCase() !== cleaned.toLowerCase()),
      ].slice(0, 8);
      try {
        localStorage.setItem(SAVED_LOCATIONS_KEY, JSON.stringify(next));
      } catch {
        // Ignore storage error
      }
      return next;
    });
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (submitting) return;
    setError("");
    setSuccess("");

    if (!locationOrOffice.trim()) {
      setError("Please enter a valid office or location.");
      return;
    }

    const numericEstimate = Number(estimatedBudgetKes);
    const payload = {
      service_type: serviceType,
      location_or_office: locationOrOffice.trim(),
      amount_kes: numericEstimate > 0 ? numericEstimate : 0,
      client_comment: clientComment.trim(),
    };

    setSubmitting(true);
    try {
      await ordersAPI.create(payload);
      if (saveLocation) {
        persistLocation(locationOrOffice);
      }
      setSuccess(
        "Request submitted for admin quote. You will be able to pay once your KES quote is posted. Redirecting..."
      );
      redirectTimerRef.current = setTimeout(() => navigate("/orders"), 900);
    } catch (err) {
      setError(err?.message || "Failed to submit request.");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div style={styles.wrap}>
      <div style={styles.card}>
        <h1
          style={{
            margin: "0 0 6px",
            fontSize: "1.7rem",
            fontWeight: 800,
            color: "var(--primary)",
          }}
        >
          Request Queue Assistance
        </h1>
        <p style={{ margin: "0 0 18px", color: "var(--text-muted)", fontSize: "0.94rem" }}>
          {user?.username ? `Booking as ${user.username} • ` : ""}
          Submit your errand details first; an admin will send your exact KES quote before you pay.
        </p>

        <div
          style={{
            marginBottom: "6px",
            fontSize: "0.82rem",
            fontWeight: 700,
            color: "var(--text-muted)",
          }}
        >
          Frequent Locations (Click to fill):
        </div>
        <div style={styles.chipsRow}>
          {savedLocations.map((loc) => (
            <button
              key={loc}
              type="button"
              onClick={() => setLocationOrOffice(loc)}
              style={styles.chip}
            >
              {loc}
            </button>
          ))}
        </div>

        {error && (
          <div
            style={{
              marginBottom: "14px",
              padding: "12px",
              borderRadius: "10px",
              background: "#fef2f2",
              color: "#b91c1c",
            }}
          >
            {error}
          </div>
        )}
        {success && (
          <div
            style={{
              marginBottom: "14px",
              padding: "12px",
              borderRadius: "10px",
              background: "#f0fdf4",
              color: "#15803d",
              fontWeight: 600,
            }}
          >
            {success}
          </div>
        )}

        <form onSubmit={handleSubmit}>
          <div style={styles.group}>
            <label htmlFor="serviceType" style={styles.label}>
              Service Type
            </label>
            <select
              id="serviceType"
              value={serviceType}
              onChange={(e) => setServiceType(e.target.value)}
              style={styles.input}
            >
              <option value="queue_holding">Queue Holding</option>
              <option value="document_run">Document Submission / Collection</option>
              <option value="business_errand">Business Errand Package</option>
            </select>
          </div>

          <div style={styles.group}>
            <label htmlFor="locationOrOffice" style={styles.label}>
              Location / Service Office
            </label>
            <input
              id="locationOrOffice"
              type="text"
              placeholder="e.g. Huduma Centre GPO, Nairobi"
              value={locationOrOffice}
              onChange={(e) => setLocationOrOffice(e.target.value)}
              style={styles.input}
              required
            />
          </div>

          <div style={styles.group}>
            <label htmlFor="estimatedBudgetKes" style={styles.label}>
              Estimated Budget / Note (Optional KES)
            </label>
            <input
              id="estimatedBudgetKes"
              type="number"
              min="0"
              step="50"
              placeholder="Leave blank — admin sets final KES quote"
              value={estimatedBudgetKes}
              onChange={(e) => setEstimatedBudgetKes(e.target.value)}
              style={styles.input}
            />
            <p style={styles.hint}>
              Final payable amount is confirmed by an admin in your orders list before M-Pesa payment.
            </p>
          </div>

          <div style={styles.group}>
            <label htmlFor="clientComment" style={styles.label}>
              Client Comment / Instructions
            </label>
            <textarea
              id="clientComment"
              placeholder="Add queue arrival details, counter number, or instructions..."
              value={clientComment}
              onChange={(e) => setClientComment(e.target.value)}
              style={{ ...styles.input, minHeight: "90px" }}
            />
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
              checked={saveLocation}
              onChange={(e) => setSaveLocation(e.target.checked)}
            />
            <span>Save this location to my frequent locations</span>
          </label>

          <button type="submit" disabled={submitting} style={styles.btn}>
            {submitting ? "Submitting Request..." : "Submit for Admin Quote"}
          </button>
        </form>
      </div>
    </div>
  );
}