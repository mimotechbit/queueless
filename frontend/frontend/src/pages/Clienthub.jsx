import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { complaintsAPI, getStoredUser, ordersAPI } from "../api";
import Payment from "./Payment";

const SERVICE_LABELS = {
  queue_holding: "Queue Holding",
  document_run: "Document Submission / Collection",
  business_errand: "Business Errand Package",
};

const STATUS_META = {
  pending_quote: { label: "Pending Quote", bg: "#f3e8ff", color: "#6b21a8" },
  awaiting_payment: { label: "Awaiting Payment", bg: "#fef3c7", color: "#92400e" },
  paid: { label: "Paid", bg: "#dcfce7", color: "#166534" },
  assigned: { label: "Assigned", bg: "#e0f2fe", color: "#075985" },
  en_route: { label: "En Route", bg: "#ede9fe", color: "#5b21b6" },
  in_progress: { label: "In Progress", bg: "#dbeafe", color: "#1e40af" },
  in_queue: { label: "In Queue", bg: "#fef9c3", color: "#854d0e" },
  completed: { label: "Completed", bg: "#d1fae5", color: "#065f46" },
  cancelled: { label: "Cancelled", bg: "#fee2e2", color: "#991b1b" },
};

const styles = {
  wrap: {
    maxWidth: "1200px",
    width: "100%",
    margin: "0 auto",
    padding: "36px clamp(16px, 4vw, 32px) 64px",
    display: "grid",
    gap: "24px",
  },
  topBar: {
    display: "flex",
    flexWrap: "wrap",
    justifyContent: "space-between",
    alignItems: "center",
    gap: "16px",
  },
  title: {
    margin: "0 0 4px",
    fontSize: "1.8rem",
    fontWeight: 800,
    color: "var(--primary, #15803d)",
  },
  sub: {
    margin: 0,
    color: "var(--text-muted, #4b5563)",
    fontSize: "0.94rem",
  },
  primaryCta: {
    textDecoration: "none",
    padding: "11px 18px",
    borderRadius: "12px",
    background: "linear-gradient(135deg, #16a34a 0%, #15803d 100%)",
    color: "#ffffff",
    fontWeight: 700,
    fontSize: "0.92rem",
  },
  paymentNav: {
    display: "flex",
    flexWrap: "wrap",
    justifyContent: "space-between",
    alignItems: "center",
    gap: "12px",
    padding: "14px 18px",
    borderRadius: "16px",
    background: "linear-gradient(135deg, #fffbeb 0%, #fef3c7 100%)",
    border: "1.5px solid #f59e0b",
    boxShadow: "0 4px 14px rgba(245, 158, 11, 0.14)",
  },
  paymentNavLeft: {
    display: "flex",
    flexWrap: "wrap",
    alignItems: "center",
    gap: "10px",
  },
  paymentBadge: {
    padding: "4px 10px",
    borderRadius: "999px",
    backgroundColor: "#b45309",
    color: "#ffffff",
    fontSize: "0.75rem",
    fontWeight: 800,
    letterSpacing: "0.03em",
  },
  paymentChip: {
    padding: "6px 12px",
    borderRadius: "10px",
    border: "1px solid #d97706",
    backgroundColor: "#ffffff",
    color: "#92400e",
    fontSize: "0.82rem",
    fontWeight: 700,
    cursor: "pointer",
  },
  paymentChipActive: {
    padding: "6px 12px",
    borderRadius: "10px",
    border: "1.5px solid #15803d",
    backgroundColor: "#dcfce7",
    color: "#166534",
    fontSize: "0.82rem",
    fontWeight: 800,
    cursor: "pointer",
  },
  statsGrid: {
    display: "grid",
    gridTemplateColumns: "repeat(auto-fit, minmax(210px, 1fr))",
    gap: "16px",
  },
  statCard: {
    backgroundColor: "var(--bg-surface, #ffffff)",
    border: "1px solid var(--border, #e5e7eb)",
    borderRadius: "16px",
    padding: "18px",
    boxShadow: "var(--shadow-lg)",
  },
  mainGrid: {
    display: "grid",
    gridTemplateColumns: "repeat(auto-fit, minmax(340px, 1fr))",
    gap: "24px",
    alignItems: "start",
  },
  panel: {
    backgroundColor: "var(--bg-surface, #ffffff)",
    border: "1px solid var(--border, #e5e7eb)",
    borderRadius: "18px",
    padding: "22px",
  },
  orderCard: {
    border: "1px solid var(--border, #e5e7eb)",
    backgroundColor: "var(--bg-page, #f9fafb)",
    borderRadius: "14px",
    padding: "16px",
    marginBottom: "14px",
  },
  trackingBox: {
    border: "1.5px solid #86efac",
    backgroundColor: "var(--primary-light, #f0fdf4)",
    borderRadius: "14px",
    padding: "16px",
    marginBottom: "18px",
  },
  input: {
    width: "100%",
    padding: "10px 12px",
    borderRadius: "10px",
    border: "1.5px solid var(--border, #e5e7eb)",
    backgroundColor: "var(--bg-surface, #ffffff)",
    color: "var(--text-main, #111827)",
    fontSize: "0.9rem",
    marginBottom: "10px",
  },
  btnGreen: {
    padding: "8px 14px",
    borderRadius: "10px",
    border: "none",
    backgroundColor: "#15803d",
    color: "#ffffff",
    fontWeight: 700,
    fontSize: "0.84rem",
    cursor: "pointer",
  },
  btnOutline: {
    padding: "8px 14px",
    borderRadius: "10px",
    border: "1px solid var(--border, #e5e7eb)",
    backgroundColor: "transparent",
    color: "var(--text-main, #111827)",
    fontWeight: 600,
    fontSize: "0.84rem",
    cursor: "pointer",
  },
  btnDanger: {
    padding: "8px 14px",
    borderRadius: "10px",
    border: "1px solid #fecaca",
    backgroundColor: "#fef2f2",
    color: "#b91c1c",
    fontWeight: 700,
    fontSize: "0.84rem",
    cursor: "pointer",
  },
};

export function ClientHub() {
  const user = getStoredUser();
  const [orders, setOrders] = useState([]);
  const [complaints, setComplaints] = useState([]);
  const [statusFilter, setStatusFilter] = useState("all");
  const [loading, setLoading] = useState(true);
  const [trackedOrderId, setTrackedOrderId] = useState(null);
  const trackedOrderIdRef = useRef(trackedOrderId);
  const [liveTracking, setLiveTracking] = useState(null);
  const [trackingLoading, setTrackingLoading] = useState(false);
  const [activePaymentOrder, setActivePaymentOrder] = useState(null);
  const [commentDrafts, setCommentDrafts] = useState({});
  const [mpesaPhones, setMpesaPhones] = useState({});
  const [paymentModeByOrder, setPaymentModeByOrder] = useState({});
  const [manualReceiptByOrder, setManualReceiptByOrder] = useState({});
  const [complaintOrderId, setComplaintOrderId] = useState("");
  const [subject, setSubject] = useState("");
  const [message, setMessage] = useState("");
  const [banner, setBanner] = useState("");
  const [busyId, setBusyId] = useState(null);

  useEffect(() => {
    trackedOrderIdRef.current = trackedOrderId;
  }, [trackedOrderId]);

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const [ordData, compData] = await Promise.all([
        ordersAPI.list(),
        complaintsAPI.list(),
      ]);
      const list = Array.isArray(ordData) ? ordData : ordData?.results || [];
      setOrders(list);
      setComplaints(Array.isArray(compData) ? compData : compData?.results || []);

      if (!trackedOrderIdRef.current && list.length > 0) {
        const active =
          list.find((o) =>
            ["assigned", "en_route", "in_progress", "in_queue", "paid"].includes(
              o.status
            )
          ) || list[0];
        if (active) {
          setTrackedOrderId(active.id);
        }
      }
    } catch (err) {
      setBanner(err?.message || "Could not load your client account data.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadData();
  }, [loadData]);

  useEffect(() => {
    if (!trackedOrderId) {
      setLiveTracking(null);
      return;
    }

    let cancelled = false;
    const fetchLive = async (showSpinner = false) => {
      if (showSpinner && !cancelled) setTrackingLoading(true);
      try {
        const data = await ordersAPI.getTracking(trackedOrderId);
        if (!cancelled) {
          setLiveTracking(data);
        }
      } catch {
        // Ignore transient polling errors
      } finally {
        if (!cancelled && showSpinner) setTrackingLoading(false);
      }
    };

    fetchLive(true);
    const interval = setInterval(() => fetchLive(false), 8000);
    return () => {
      cancelled = true;
      clearInterval(interval);
    };
  }, [trackedOrderId]);

  const quotedOrders = useMemo(
    () =>
      orders.filter(
        (o) => o.status === "awaiting_payment" && Number(o.amount_kes || 0) > 0
      ),
    [orders]
  );

  const metrics = useMemo(() => {
    const completed = orders.filter((o) => o.status === "completed");
    const openComplaints = complaints.filter((c) => c.status !== "resolved");
    const totalSpentKes = orders
      .filter((o) => o.status !== "cancelled")
      .reduce((sum, o) => sum + Number(o.amount_kes || 0), 0);

    return {
      totalOrders: orders.length,
      awaitingCount: quotedOrders.length,
      completedCount: completed.length,
      openComplaintsCount: openComplaints.length,
      totalSpentKes,
    };
  }, [orders, complaints, quotedOrders]);

  const visibleOrders = useMemo(() => {
    if (statusFilter === "all") return orders;
    return orders.filter((o) => o.status === statusFilter);
  }, [orders, statusFilter]);

  const openPaymentPrompt = (order) => {
    if (!order) return;
    setTrackedOrderId(order.id);
    setActivePaymentOrder(order);
  };

  const handleSaveComment = async (orderId) => {
    const text = (commentDrafts[orderId] || "").trim();
    if (!text) return;
    setBusyId(`comment-${orderId}`);
    setBanner("");
    try {
      await ordersAPI.addComment(orderId, text);
      setCommentDrafts((prev) => ({ ...prev, [orderId]: "" }));
      setBanner(`Comment updated on Order #${orderId}.`);
      await loadData();
    } catch (err) {
      setBanner(err?.message || "Failed to save comment.");
    } finally {
      setBusyId(null);
    }
  };

  const handleManualPay = async (order) => {
    const receipt = (manualReceiptByOrder[order.id] || "").trim().toUpperCase();
    const phone = (mpesaPhones[order.id] ?? user?.phone_number ?? "").trim();
    if (receipt.length < 6) {
      setBanner("Enter a valid M-Pesa transaction code (e.g. UCD81K9L2P).");
      return;
    }
    setBusyId(`manual-${order.id}`);
    setBanner("");
    try {
      const res = await ordersAPI.recordManualPayment(order.id, {
        mpesa_receipt: receipt,
        phone_number: phone,
        amount_kes: Number(order.amount_kes),
      });
      setManualReceiptByOrder((prev) => ({ ...prev, [order.id]: "" }));
      setBanner(
        res?.message || `Manual payment (${receipt}) recorded for Order #${order.id}.`
      );
      await loadData();
    } catch (err) {
      setBanner(err?.message || "Could not record manual M-Pesa payment.");
    } finally {
      setBusyId(null);
    }
  };

  const handleCancelOrder = async (orderId) => {
    setBusyId(`cancel-${orderId}`);
    setBanner("");
    try {
      await ordersAPI.cancel(orderId);
      if (activePaymentOrder?.id === orderId) {
        setActivePaymentOrder(null);
      }
      setBanner(`Order #${orderId} cancelled.`);
      await loadData();
    } catch (err) {
      setBanner(err?.message || "Could not cancel order.");
    } finally {
      setBusyId(null);
    }
  };

  const handleCreateComplaint = async (e) => {
    e.preventDefault();
    if (!subject.trim() || !message.trim()) return;
    setBusyId("complaint");
    setBanner("");
    try {
      await complaintsAPI.create({
        order: complaintOrderId ? Number(complaintOrderId) : null,
        subject: subject.trim(),
        message: message.trim(),
      });
      setComplaintOrderId("");
      setSubject("");
      setMessage("");
      setBanner("Complaint submitted. Our team will review it.");
      await loadData();
    } catch (err) {
      setBanner(err?.message || "Failed to submit complaint.");
    } finally {
      setBusyId(null);
    }
  };

  const latNum = Number(liveTracking?.lat ?? -1.286389);
  const lngNum = Number(liveTracking?.lng ?? 36.817223);
  const lat = Number.isFinite(latNum) ? latNum : -1.286389;
  const lng = Number.isFinite(lngNum) ? lngNum : 36.817223;

  return (
    <div style={styles.wrap}>
      <div style={styles.topBar}>
        <div>
          <h1 style={styles.title}>
            Client Workspace{user?.username ? ` — ${user.username}` : ""}
          </h1>
          <p style={styles.sub}>
            Hire queue assistants, track errands live, pay via M-Pesa STK or manual code, and manage complaints.
          </p>
        </div>
        <Link to="/request" style={styles.primaryCta}>
          + Request Queue Assistance
        </Link>
      </div>

      {/* Payment Navbar: appears automatically when admin sets a quote */}
      {quotedOrders.length > 0 && (
        <nav aria-label="Payment Quotes Navigation" style={styles.paymentNav}>
          <div style={styles.paymentNavLeft}>
            <span style={styles.paymentBadge}>
              {quotedOrders.length} QUOTE{quotedOrders.length > 1 ? "S" : ""} READY
            </span>
            <strong style={{ color: "#78350f", fontSize: "0.92rem" }}>
              M-Pesa Payment Bar:
            </strong>
            {quotedOrders.map((qo) => {
              const isSelected = activePaymentOrder?.id === qo.id;
              return (
                <button
                  key={qo.id}
                  type="button"
                  onClick={() => openPaymentPrompt(qo)}
                  style={isSelected ? styles.paymentChipActive : styles.paymentChip}
                >
                  #{qo.id} • {qo.location_or_office} (KES{" "}
                  {Number(qo.amount_kes).toLocaleString()})
                </button>
              );
            })}
          </div>

          <div style={{ display: "flex", gap: "8px", alignItems: "center" }}>
            <button
              type="button"
              onClick={() => openPaymentPrompt(activePaymentOrder || quotedOrders[0])}
              style={{
                ...styles.btnGreen,
                padding: "9px 16px",
                fontSize: "0.88rem",
              }}
            >
              {activePaymentOrder
                ? `Paying Order #${activePaymentOrder.id}`
                : `Prompt M-Pesa Payment (KES ${Number(
                    quotedOrders[0].amount_kes
                  ).toLocaleString()})`}
            </button>
            {activePaymentOrder && (
              <button
                type="button"
                onClick={() => setActivePaymentOrder(null)}
                style={styles.btnOutline}
              >
                Hide Form
              </button>
            )}
          </div>
        </nav>
      )}

      {banner && (
        <div
          style={{
            padding: "12px 16px",
            borderRadius: "12px",
            backgroundColor: "var(--primary-light, #f0fdf4)",
            color: "var(--primary, #15803d)",
            fontWeight: 600,
          }}
        >
          {banner}
        </div>
      )}

      {/* Interactive M-Pesa STK Push Drawer */}
      {activePaymentOrder && (
        <div
          style={{
            ...styles.panel,
            border: "1.5px solid #16a34a",
            backgroundColor: "var(--primary-light, #f0fdf4)",
          }}
        >
          <Payment
            order={activePaymentOrder}
            onClose={() => setActivePaymentOrder(null)}
            onPaid={async (updatedOrder) => {
              setBanner(
                `Payment confirmed for Order #${updatedOrder.id}${
                  updatedOrder.mpesa_receipt
                    ? ` (Receipt: ${updatedOrder.mpesa_receipt})`
                    : ""
                }.`
              );
              setActivePaymentOrder(null);
              await loadData();
            }}
          />
        </div>
      )}

      <div style={styles.statsGrid}>
        <div style={styles.statCard}>
          <div style={{ fontSize: "0.78rem", fontWeight: 700, color: "var(--text-muted)" }}>
            TOTAL ORDERS
          </div>
          <div style={{ fontSize: "1.6rem", fontWeight: 800, marginTop: "4px" }}>
            {metrics.totalOrders}
          </div>
        </div>
        <div style={styles.statCard}>
          <div style={{ fontSize: "0.78rem", fontWeight: 700, color: "#b45309" }}>
            AWAITING PAYMENT
          </div>
          <div style={{ fontSize: "1.6rem", fontWeight: 800, marginTop: "4px" }}>
            {metrics.awaitingCount}
          </div>
        </div>
        <div style={styles.statCard}>
          <div style={{ fontSize: "0.78rem", fontWeight: 700, color: "#15803d" }}>
            COMPLETED QUEUES
          </div>
          <div style={{ fontSize: "1.6rem", fontWeight: 800, marginTop: "4px" }}>
            {metrics.completedCount}
          </div>
        </div>
        <div style={styles.statCard}>
          <div style={{ fontSize: "0.78rem", fontWeight: 700, color: "var(--text-muted)" }}>
            TOTAL BOOKED (KES)
          </div>
          <div style={{ fontSize: "1.6rem", fontWeight: 800, marginTop: "4px" }}>
            KES {metrics.totalSpentKes.toLocaleString()}
          </div>
        </div>
      </div>

      <div style={styles.mainGrid}>
        <section style={styles.panel}>
          <div
            style={{
              display: "flex",
              flexWrap: "wrap",
              justifyContent: "space-between",
              alignItems: "center",
              gap: "10px",
              marginBottom: "16px",
            }}
          >
            <h2 style={{ margin: 0, fontSize: "1.2rem" }}>My Queue Orders</h2>
            <div style={{ display: "flex", gap: "6px", flexWrap: "wrap" }}>
              {[
                "all",
                "pending_quote",
                "awaiting_payment",
                "paid",
                "in_progress",
                "completed",
              ].map((st) => (
                <button
                  key={st}
                  type="button"
                  onClick={() => setStatusFilter(st)}
                  style={{
                    ...styles.btnOutline,
                    backgroundColor:
                      statusFilter === st ? "var(--primary-light, #f0fdf4)" : "transparent",
                    borderColor: statusFilter === st ? "#15803d" : "var(--border, #e5e7eb)",
                    color: statusFilter === st ? "#15803d" : "var(--text-main)",
                  }}
                >
                  {st === "all" ? "All" : STATUS_META[st]?.label || st}
                </button>
              ))}
            </div>
          </div>

          {loading ? (
            <p style={styles.sub}>Loading your orders...</p>
          ) : visibleOrders.length === 0 ? (
            <div style={styles.orderCard}>
              <p style={{ margin: "0 0 12px", color: "var(--text-muted)" }}>
                No orders match this filter yet.
              </p>
              <Link to="/request" style={styles.primaryCta}>
                Book Your First Assistant
              </Link>
            </div>
          ) : (
            visibleOrders.map((order) => {
              const badge = STATUS_META[order.status] || {
                label: order.status,
                bg: "#e5e7eb",
                color: "#111827",
              };
              const isTracked = trackedOrderId === order.id;
              const payMode = paymentModeByOrder[order.id] || "stk";
              const quotedAmount = Number(order.amount_kes || 0);
              const canPayNow = order.status === "awaiting_payment" && quotedAmount > 0;

              return (
                <div
                  key={order.id}
                  style={{
                    ...styles.orderCard,
                    borderColor: isTracked ? "#16a34a" : "var(--border, #e5e7eb)",
                  }}
                >
                  <div
                    style={{
                      display: "flex",
                      justifyContent: "space-between",
                      alignItems: "center",
                      gap: "8px",
                      flexWrap: "wrap",
                    }}
                  >
                    <strong>
                      #{order.id} • {order.location_or_office}
                    </strong>
                    <div style={{ display: "flex", gap: "8px", alignItems: "center" }}>
                      {canPayNow && (
                        <button
                          type="button"
                          onClick={() => openPaymentPrompt(order)}
                          style={{
                            ...styles.btnGreen,
                            padding: "4px 12px",
                            fontSize: "0.78rem",
                          }}
                        >
                          Pay Now (KES {quotedAmount.toLocaleString()})
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => setTrackedOrderId(order.id)}
                        style={{
                          ...styles.btnOutline,
                          padding: "4px 10px",
                          fontSize: "0.78rem",
                          borderColor: isTracked ? "#16a34a" : "var(--border, #e5e7eb)",
                          backgroundColor: isTracked
                            ? "var(--primary-light, #f0fdf4)"
                            : "transparent",
                        }}
                      >
                        {isTracked ? "Tracking Live" : "Track Live"}
                      </button>
                      <span
                        style={{
                          padding: "4px 10px",
                          borderRadius: "999px",
                          fontSize: "0.76rem",
                          fontWeight: 700,
                          backgroundColor: badge.bg,
                          color: badge.color,
                        }}
                      >
                        {badge.label}
                      </span>
                    </div>
                  </div>

                  <p style={{ margin: "8px 0", fontSize: "0.9rem" }}>
                    Service:{" "}
                    <strong>
                      {SERVICE_LABELS[order.service_type] || order.service_type}
                    </strong>{" "}
                    •{" "}
                    {order.status === "pending_quote" ? (
                      <strong style={{ color: "#6b21a8" }}>Awaiting Admin Quote</strong>
                    ) : (
                      <>
                        Amount: <strong>KES {quotedAmount.toLocaleString()}</strong>
                      </>
                    )}
                    {order.mpesa_receipt ? ` • Receipt: ${order.mpesa_receipt}` : ""}
                  </p>

                  <p
                    style={{
                      margin: "0 0 10px",
                      fontSize: "0.84rem",
                      color: "var(--text-muted)",
                    }}
                  >
                    Assistant:{" "}
                    {order.assistant_username ? (
                      <>
                        <strong>{order.assistant_username}</strong>
                        {order.assistant_phone ? (
                          <>
                            {" "}
                            - Phone:{" "}
                            <a
                              href={`tel:${order.assistant_phone}`}
                              style={{ color: "#15803d", fontWeight: 700 }}
                            >
                              {order.assistant_phone}
                            </a>
                          </>
                        ) : null}
                      </>
                    ) : (
                      "Waiting for an assistant to be assigned"
                    )}
                  </p>

                  {order.client_comment && (
                    <div
                      style={{
                        padding: "10px 12px",
                        borderRadius: "10px",
                        backgroundColor: "var(--bg-surface, #ffffff)",
                        border: "1px solid var(--border, #e5e7eb)",
                        marginBottom: "10px",
                        fontSize: "0.86rem",
                      }}
                    >
                      <strong>Your Comment:</strong> “{order.client_comment}”
                    </div>
                  )}

                  <input
                    type="text"
                    placeholder="Add or update a comment / instruction for this order..."
                    value={commentDrafts[order.id] || ""}
                    onChange={(e) =>
                      setCommentDrafts((prev) => ({
                        ...prev,
                        [order.id]: e.target.value,
                      }))
                    }
                    style={styles.input}
                  />

                  <button
                    type="button"
                    disabled={busyId === `comment-${order.id}`}
                    onClick={() => handleSaveComment(order.id)}
                    style={styles.btnGreen}
                  >
                    Save Comment
                  </button>

                  {order.status === "pending_quote" && (
                    <div
                      style={{
                        marginTop: "12px",
                        padding: "10px 12px",
                        borderRadius: "10px",
                        backgroundColor: "#faf5ff",
                        border: "1px solid #e9d5ff",
                        fontSize: "0.84rem",
                        color: "#6b21a8",
                        display: "flex",
                        justifyContent: "space-between",
                        alignItems: "center",
                        gap: "8px",
                        flexWrap: "wrap",
                      }}
                    >
                      <span>Admin is reviewing your request and setting the KES quote.</span>
                      <button
                        type="button"
                        disabled={busyId === `cancel-${order.id}`}
                        onClick={() => handleCancelOrder(order.id)}
                        style={styles.btnDanger}
                      >
                        Cancel Request
                      </button>
                    </div>
                  )}

                  {order.status === "awaiting_payment" && (
                    <div
                      style={{
                        marginTop: "12px",
                        padding: "12px",
                        borderRadius: "12px",
                        backgroundColor: "var(--bg-surface, #ffffff)",
                        border: "1px solid var(--border, #e5e7eb)",
                      }}
                    >
                      <div
                        style={{
                          display: "flex",
                          gap: "8px",
                          marginBottom: "10px",
                          flexWrap: "wrap",
                        }}
                      >
                        <button
                          type="button"
                          onClick={() =>
                            setPaymentModeByOrder((prev) => ({
                              ...prev,
                              [order.id]: "stk",
                            }))
                          }
                          style={{
                            ...styles.btnOutline,
                            padding: "5px 10px",
                            fontSize: "0.8rem",
                            borderColor: payMode === "stk" ? "#15803d" : "var(--border)",
                            backgroundColor: payMode === "stk" ? "#f0fdf4" : "transparent",
                            color: payMode === "stk" ? "#15803d" : "var(--text-main)",
                          }}
                        >
                          M-Pesa STK Push
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            setPaymentModeByOrder((prev) => ({
                              ...prev,
                              [order.id]: "manual",
                            }))
                          }
                          style={{
                            ...styles.btnOutline,
                            padding: "5px 10px",
                            fontSize: "0.8rem",
                            borderColor: payMode === "manual" ? "#15803d" : "var(--border)",
                            backgroundColor: payMode === "manual" ? "#f0fdf4" : "transparent",
                            color: payMode === "manual" ? "#15803d" : "var(--text-main)",
                          }}
                        >
                          Manual M-Pesa Code
                        </button>
                      </div>

                      {payMode === "manual" && (
                        <>
                          <input
                            type="tel"
                            placeholder="M-Pesa phone (e.g. 0712345678)"
                            value={mpesaPhones[order.id] ?? user?.phone_number ?? ""}
                            onChange={(e) =>
                              setMpesaPhones((prev) => ({
                                ...prev,
                                [order.id]: e.target.value,
                              }))
                            }
                            style={styles.input}
                          />

                          <input
                            type="text"
                            placeholder="M-Pesa Transaction Code (e.g. UCD81K9L2P)"
                            value={manualReceiptByOrder[order.id] || ""}
                            onChange={(e) =>
                              setManualReceiptByOrder((prev) => ({
                                ...prev,
                                [order.id]: e.target.value.toUpperCase(),
                              }))
                            }
                            style={styles.input}
                          />
                        </>
                      )}

                      <div style={{ display: "flex", gap: "8px", flexWrap: "wrap" }}>
                        {payMode === "stk" ? (
                          <button
                            type="button"
                            onClick={() => openPaymentPrompt(order)}
                            style={styles.btnGreen}
                          >
                            Enter Phone &amp; Pay (KES {quotedAmount.toLocaleString()} STK)
                          </button>
                        ) : (
                          <button
                            type="button"
                            disabled={busyId === `manual-${order.id}`}
                            onClick={() => handleManualPay(order)}
                            style={styles.btnGreen}
                          >
                            {busyId === `manual-${order.id}`
                              ? "Recording..."
                              : `Submit M-Pesa Code (KES ${quotedAmount.toLocaleString()})`}
                          </button>
                        )}
                        <button
                          type="button"
                          disabled={busyId === `cancel-${order.id}`}
                          onClick={() => handleCancelOrder(order.id)}
                          style={styles.btnDanger}
                        >
                          Cancel Order
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              );
            })
          )}
        </section>

        <div>
          <section style={{ ...styles.panel, marginBottom: "24px" }}>
            <div
              style={{
                display: "flex",
                justifyContent: "space-between",
                alignItems: "center",
                gap: "8px",
                marginBottom: "10px",
              }}
            >
              <h2 style={{ margin: 0, fontSize: "1.2rem" }}>Live Errand Tracking</h2>
              {trackedOrderId && (
                <span
                  style={{
                    fontSize: "0.75rem",
                    fontWeight: 700,
                    padding: "3px 10px",
                    borderRadius: "999px",
                    backgroundColor: "#dcfce7",
                    color: "#15803d",
                  }}
                >
                  Order #{trackedOrderId}
                </span>
              )}
            </div>

            {!trackedOrderId ? (
              <p style={styles.sub}>
                Select an order to view live errand progress and map.
              </p>
            ) : trackingLoading && !liveTracking ? (
              <p style={styles.sub}>Loading live tracking feed...</p>
            ) : (
              <div>
                <div style={styles.trackingBox}>
                  <div style={{ fontSize: "0.92rem", fontWeight: 700, marginBottom: "4px" }}>
                    Stage: {liveTracking?.current_stage || "Tracking active"}
                  </div>
                  <div style={{ fontSize: "0.84rem", color: "var(--text-muted)" }}>
                    ETA:{" "}
                    <strong>
                      {liveTracking?.eta_minutes != null
                        ? `${liveTracking.eta_minutes} mins`
                        : "Calculating"}
                    </strong>{" "}
                    - Assistant:{" "}
                    <strong>
                      {liveTracking?.assistant_username || "Pending assignment"}
                    </strong>
                  </div>
                  {liveTracking?.assistant_phone && (
                    <div style={{ marginTop: "8px" }}>
                      <a
                        href={`tel:${liveTracking.assistant_phone}`}
                        style={{
                          ...styles.btnGreen,
                          display: "inline-block",
                          textDecoration: "none",
                        }}
                      >
                        Call Assistant ({liveTracking.assistant_phone})
                      </a>
                    </div>
                  )}
                </div>

                <iframe
                  title="Live Client Order Map"
                  width="100%"
                  height="240"
                  style={{
                    border: "1px solid var(--border, #e5e7eb)",
                    borderRadius: "12px",
                  }}
                  src={`https://www.openstreetmap.org/export/embed.html?bbox=${
                    lng - 0.008
                  }%2C${lat - 0.008}%2C${lng + 0.008}%2C${
                    lat + 0.008
                  }&layer=mapnik&marker=${lat}%2C${lng}`}
                />
              </div>
            )}
          </section>

          <section style={styles.panel}>
            <h2 style={{ margin: "0 0 6px", fontSize: "1.2rem" }}>
              Raise a Complaint
            </h2>
            <p
              style={{
                margin: "0 0 14px",
                fontSize: "0.86rem",
                color: "var(--text-muted)",
              }}
            >
              Report a delay, missed instruction, or payment concern.
            </p>

            <form onSubmit={handleCreateComplaint} style={{ marginBottom: "22px" }}>
              <label
                htmlFor="complaintOrderSelect"
                style={{
                  display: "block",
                  fontSize: "0.82rem",
                  fontWeight: 700,
                  marginBottom: "4px",
                }}
              >
                Related Order (Optional)
              </label>
              <select
                id="complaintOrderSelect"
                value={complaintOrderId}
                onChange={(e) => setComplaintOrderId(e.target.value)}
                style={styles.input}
              >
                <option value="">General Service Issue</option>
                {orders.map((o) => (
                  <option key={o.id} value={o.id}>
                    Order #{o.id} — {o.location_or_office}
                  </option>
                ))}
              </select>

              <input
                type="text"
                placeholder="Complaint subject (e.g. Assistant delayed at counter)"
                value={subject}
                onChange={(e) => setSubject(e.target.value)}
                style={styles.input}
                required
              />

              <textarea
                placeholder="Share details so we can resolve this quickly..."
                value={message}
                onChange={(e) => setMessage(e.target.value)}
                style={{ ...styles.input, minHeight: "86px" }}
                required
              />

              <button
                type="submit"
                disabled={busyId === "complaint"}
                style={{ ...styles.btnGreen, width: "100%", padding: "11px" }}
              >
                {busyId === "complaint" ? "Submitting..." : "Submit Complaint"}
              </button>
            </form>

            <h3 style={{ margin: "0 0 10px", fontSize: "1rem" }}>
              Your Complaints ({metrics.openComplaintsCount} open)
            </h3>

            {complaints.length === 0 ? (
              <p
                style={{
                  margin: 0,
                  fontSize: "0.86rem",
                  color: "var(--text-muted)",
                }}
              >
                No complaints submitted.
              </p>
            ) : (
              complaints.map((cp) => (
                <div key={cp.id} style={styles.orderCard}>
                  <div
                    style={{
                      display: "flex",
                      justifyContent: "space-between",
                      gap: "8px",
                    }}
                  >
                    <strong>{cp.subject}</strong>
                    <span
                      style={{
                        fontSize: "0.78rem",
                        fontWeight: 700,
                        color: "#15803d",
                      }}
                    >
                      {cp.status}
                    </span>
                  </div>
                  <p
                    style={{
                      margin: "6px 0 0",
                      fontSize: "0.84rem",
                      color: "var(--text-muted)",
                    }}
                  >
                    {cp.message}
                  </p>
                </div>
              ))
            )}
          </section>
        </div>
      </div>
    </div>
  );
}

export default ClientHub;