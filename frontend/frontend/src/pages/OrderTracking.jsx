import React, { useState, useEffect } from "react";
import { useParams, Link } from "react-router-dom";

const API_BASE = "http://127.0.0.1:8000/api";

const STAGES = [
  { key: "pending", label: "Order Received" },
  { key: "assigned", label: "Assistant Assigned" },
  { key: "en_route", label: "Heading to Location" },
  { key: "in_queue", label: "Standing in Queue" },
  { key: "completed", label: "Errand Completed" },
];

export default function OrderTracking() {
  const { id } = useParams();
  const [order, setOrder] = useState(null);
  const [error, setError] = useState("");
  const token = localStorage.getItem("access_token");

  useEffect(() => {
    const fetchOrderTracking = async () => {
      try {
        const res = await fetch(`${API_BASE}/orders/${id}/tracking/`, {
          headers: { Authorization: `Bearer ${token}` },
        });
        if (!res.ok) throw new Error("Unable to load tracking info");
        const data = await res.json();
        setOrder(data);
      } catch (err) {
        setError(err.message);
      }
    };

    fetchOrderTracking();
    // Poll every 8 seconds for live client tracking updates
    const interval = setInterval(fetchOrderTracking, 8000);
    return () => clearInterval(interval);
  }, [id, token]);

  if (error) return <div style={{ padding: "40px", textAlign: "center" }}>{error}</div>;
  if (!order) return <div style={{ padding: "40px", textAlign: "center" }}>Loading live tracker...</div>;

  const currentStageIndex = STAGES.findIndex((s) => s.key === order.status);
  const lat = order.lat || -1.286389;
  const lng = order.lng || 36.817223;

  return (
    <div style={{ maxWidth: "900px", margin: "0 auto", padding: "36px 20px", width: "100%" }}>
      <Link to="/orders" style={{ color: "#15803d", fontWeight: 600, textDecoration: "none" }}>
        ← Back to My Orders
      </Link>

      <div style={{ background: "#ffffff", borderRadius: "20px", padding: "28px", marginTop: "16px", border: "1px solid #e5e7eb" }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: "12px", marginBottom: "24px" }}>
          <div>
            <span className="ql-pill">Live Errand Tracker</span>
            <h1 style={{ margin: 0, fontSize: "1.65rem" }}>Order #{order.id}: {order.service_type}</h1>
          </div>
          <div style={{ textAlign: "right" }}>
            <div style={{ fontSize: "0.85rem", color: "#4b5563" }}>Estimated Completion</div>
            <strong style={{ fontSize: "1.2rem", color: "#15803d" }}>{order.eta_minutes || 20} mins</strong>
          </div>
        </div>

        {/* Visual Progress Stepper */}
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(130px, 1fr))", gap: "10px", marginBottom: "28px" }}>
          {STAGES.map((stage, idx) => {
            const done = idx <= currentStageIndex;
            return (
              <div
                key={stage.key}
                style={{
                  padding: "12px",
                  borderRadius: "10px",
                  background: done ? "#dcfce7" : "#f3f4f6",
                  border: done ? "1px solid #86efac" : "1px solid #e5e7eb",
                  color: done ? "#14532d" : "#6b7280",
                  fontWeight: done ? 700 : 500,
                  fontSize: "0.85rem",
                  textAlign: "center",
                }}
              >
                {done ? "✓ " : ""}{stage.label}
              </div>
            );
          })}
        </div>

        {/* Assigned Runner Card */}
        {order.assistant_name ? (
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", padding: "16px", background: "#f8fafc", borderRadius: "12px", marginBottom: "20px", border: "1px solid #e2e8f0" }}>
            <div>
              <div style={{ fontSize: "0.8rem", color: "#64748b" }}>Assigned QueueLess Assistant</div>
              <strong style={{ fontSize: "1.05rem" }}>{order.assistant_name}</strong>
            </div>
            <a href={`tel:${order.assistant_phone}`} className="ql-btn-primary">
              Call Runner
            </a>
          </div>
        ) : (
          <div style={{ padding: "16px", background: "#fef3c7", borderRadius: "12px", marginBottom: "20px", color: "#92400e" }}>
            Matching your errand with a free QueueLess assistant...
          </div>
        )}

        {/* Live Map */}
        <iframe
          title="Live Assistant Map"
          width="100%"
          height="340"
          style={{ border: "1px solid #e5e7eb", borderRadius: "14px" }}
          src={`https://www.openstreetmap.org/export/embed.html?bbox=${lng - 0.008}%2C${lat - 0.008}%2C${lng + 0.008}%2C${lat + 0.008}&layer=mapnik&marker=${lat}%2C${lng}`}
        />
      </div>
    </div>
  );
}