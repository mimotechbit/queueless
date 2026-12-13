import React, { useState, useEffect, useCallback, useMemo } from "react";
import { adminAPI, getStoredUser, ordersAPI } from "../api";

const ACTIVE_STATUSES = ["assigned", "en_route", "in_progress", "in_queue"];
const DISPATCHABLE_STATUSES = ["paid", "awaiting_payment", "assigned"];
const PAID_LIKE_STATUSES = [
  "paid",
  "assigned",
  "en_route",
  "in_progress",
  "in_queue",
  "completed",
];

function isOrderPaid(order) {
  return Boolean(order?.paid_at) || PAID_LIKE_STATUSES.includes(order?.status);
}

export default function Dashboard() {
  const currentUser = getStoredUser();
  const [registeredUsers, setRegisteredUsers] = useState([]);
  const [freeAssistants, setFreeAssistants] = useState([]);
  const [approvedAssistants, setApprovedAssistants] = useState([]);
  const [orders, setOrders] = useState([]);
  const [ledgerEntries, setLedgerEntries] = useState([]);
  const [selectedOrder, setSelectedOrder] = useState(null);
  const [selectedAssistantId, setSelectedAssistantId] = useState("");
  const [quoteDrafts, setQuoteDrafts] = useState({});
  const [commissionDrafts, setCommissionDrafts] = useState({});
  const [payoutRefDrafts, setPayoutRefDrafts] = useState({});
  const [manualReceiptDrafts, setManualReceiptDrafts] = useState({});
  const [userFilter, setUserFilter] = useState("");
  const [trackedOrderId, setTrackedOrderId] = useState(null);
  const [liveTracking, setLiveTracking] = useState(null);
  const [stageInput, setStageInput] = useState("");
  const [etaInput, setEtaInput] = useState("");
  const [paymentSearch, setPaymentSearch] = useState("");
  const [statusBanner, setStatusBanner] = useState("");
  const [errorMsg, setErrorMsg] = useState("");
  const [loading, setLoading] = useState(true);
  const [assigning, setAssigning] = useState(false);
  const [busyOrderKey, setBusyOrderKey] = useState("");

  const fetchDispatchData = useCallback(async () => {
    try {
      const data = await adminAPI.overview();
    const allOrders = Array.isArray(data?.client_requests)
        ? data.client_requests
        : Array.isArray(data?.orders)
        ? data.orders
        : [];
      const usersList = Array.isArray(data?.registered_users)
        ? data.registered_users
        : Array.isArray(data?.users)
        ? data.users
        : [];
      const freeList = Array.isArray(data?.free_assistants)
        ? data.free_assistants
        : [];
      const approvedList = Array.isArray(data?.approved_assistants)
        ? data.approved_assistants
        : [];
      const ledgerList = Array.isArray(data?.payment_ledger)
        ? data.payment_ledger
        : Array.isArray(data?.ledger)
        ? data.ledger
        : [];

      setRegisteredUsers(usersList);
      setOrders(allOrders);
      setFreeAssistants(freeList);
      setApprovedAssistants(approvedList);
      setLedgerEntries(ledgerList);
      setErrorMsg("");

      const activeList = allOrders.filter((o) =>
        ACTIVE_STATUSES.includes(o.status)
      );
      setTrackedOrderId((prev) => prev ?? activeList[0]?.id ?? null);
    } catch (err) {
      logger.error("Error fetching admin dispatch data:", err);
      setErrorMsg(err?.message || "Failed to load admin dispatch data.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchDispatchData();
    const interval = setInterval(fetchDispatchData, 10000);
    return () => clearInterval(interval);
  }, [fetchDispatchData]);

  useEffect(() => {
    if (!trackedOrderId) {
      setLiveTracking(null);
      return;
    }

    let cancelled = false;
    const pollTracking = async () => {
      try {
        const trackingData = await ordersAPI.getTracking(trackedOrderId);
        if (!cancelled) {
          setLiveTracking(trackingData);
        }
      } catch {
        // Ignore transient polling errors
      }
    };

    pollTracking();
    const timer = setInterval(pollTracking, 8000);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [trackedOrderId]);

  const pendingQuoteOrders = useMemo(
    () => orders.filter((o) => o.status === "pending_quote"),
    [orders]
  );

  const unassignedOrders = useMemo(
    () =>
      orders.filter(
        (o) => !o.assistant && DISPATCHABLE_STATUSES.includes(o.status)
      ),
    [orders]
  );

  const activeOrders = useMemo(
    () => orders.filter((o) => ACTIVE_STATUSES.includes(o.status)),
    [orders]
  );

  const paidOrders = useMemo(
    () => orders.filter((o) => isOrderPaid(o)),
    [orders]
  );

  const commissionEligibleOrders = useMemo(
    () => orders.filter((o) => Boolean(o.assistant) && o.status !== "cancelled"),
    [orders]
  );

  const totalPaidKes = useMemo(
    () => paidOrders.reduce((sum, o) => sum + Number(o.amount_kes || 0), 0),
    [paidOrders]
  );

  const totalDisbursedKes = useMemo(
    () =>
      orders
        .filter((o) => o.commission_status === "paid")
        .reduce((sum, o) => sum + Number(o.commission_amount_kes || 0), 0),
    [orders]
  );

  const filteredUsers = useMemo(() => {
    const q = userFilter.trim().toLowerCase();
    if (!q) return registeredUsers;
    return registeredUsers.filter((u) =>
      [
        u.username,
        u.email,
        u.phone_number,
        u.role,
        u.signin_status,
      ]
        .filter(Boolean)
        .some((v) => String(v).toLowerCase().includes(q))
    );
  }, [registeredUsers, userFilter]);

  const filteredPaymentRecords = useMemo(() => {
    const q = paymentSearch.trim().toLowerCase();
    if (!q) return paidOrders;
    return paidOrders.filter((o) => {
      const idMatch = String(o.id).includes(q);
      const clientMatch = (o.client_username || "").toLowerCase().includes(q);
      const assistantMatch = (o.assistant_username || "")
        .toLowerCase()
        .includes(q);
      const locMatch = (o.location_or_office || "").toLowerCase().includes(q);
      const receiptMatch = (o.mpesa_receipt || "").toLowerCase().includes(q);
      const statusMatch = (o.status || "").toLowerCase().includes(q);
      return (
        idMatch ||
        clientMatch ||
        assistantMatch ||
        locMatch ||
        receiptMatch ||
        statusMatch
      );
    });
  }, [paidOrders, paymentSearch]);

  const handleSigninReview = async (userObj, action) => {
    if (busyOrderKey) return;
    setBusyOrderKey(`signin-${action}-${userObj.id}`);
    setErrorMsg("");
    setStatusBanner("");
    try {
      const res = await adminAPI.reviewSignin(userObj.id, action);
      setStatusBanner(
        res?.message ||
          `Sign-in ${action === "approve" ? "approved" : "cancelled"} for ${
            userObj.username
          }.`
      );
      await fetchDispatchData();
    } catch (err) {
      setErrorMsg(err?.message || "Failed to update user sign-in status.");
    } finally {
      setBusyOrderKey("");
    }
  };

  const handleToggleAssistantApproval = async (userObj) => {
    if (busyOrderKey) return;
    const nextApproved = !userObj.is_approved;
    setBusyOrderKey(`role-${userObj.id}`);
    setErrorMsg("");
    setStatusBanner("");
    try {
      const res = await adminAPI.approveAssistant(userObj.id, nextApproved);
      setStatusBanner(
        res?.message ||
          `Updated assistant approval for ${userObj.username}.`
      );
      await fetchDispatchData();
    } catch (err) {
      setErrorMsg(err?.message || "Failed to update assistant approval.");
    } finally {
      setBusyOrderKey("");
    }
  };

  const handleSendQuote = async (order) => {
    const rawAmount =
      quoteDrafts[order.id] ??
      (Number(order.amount_kes) > 0 ? String(order.amount_kes) : "");
    const amountNum = Number(rawAmount);
    if (!rawAmount || Number.isNaN(amountNum) || amountNum <= 0) {
      setErrorMsg(`Enter a valid KES quote amount for Order #${order.id}.`);
      return;
    }

    setBusyOrderKey(`quote-${order.id}`);
    setErrorMsg("");
    setStatusBanner("");
    try {
      const res = await adminAPI.quoteOrder(order.id, { amount_kes: amountNum });
      setStatusBanner(
        res?.message || `Quote of KES ${amountNum} sent for Order #${order.id}.`
      );
      await fetchDispatchData();
    } catch (err) {
      setErrorMsg(err?.message || "Could not send quote.");
    } finally {
      setBusyOrderKey("");
    }
  };

  const handleAssignAssistant = async (e) => {
    e.preventDefault();
    if (!selectedOrder || !selectedAssistantId || assigning) return;

    setAssigning(true);
    setErrorMsg("");
    setStatusBanner("");

    try {
      const res = await adminAPI.assignOrderToAssistant(
        selectedOrder.id,
        selectedAssistantId
      );
      setStatusBanner(
        res?.message ||
          `Order #${selectedOrder.id} assigned to selected free assistant.`
      );
      setTrackedOrderId(selectedOrder.id);
      setSelectedOrder(null);
      setSelectedAssistantId("");
      await fetchDispatchData();
    } catch (err) {
      setErrorMsg(err?.message || "Could not assign assistant.");
    } finally {
      setAssigning(false);
    }
  };

  const handleMarkPaid = async (order) => {
    if (busyOrderKey) return;
    setBusyOrderKey(`paid-${order.id}`);
    setErrorMsg("");
    setStatusBanner("");
    const receipt = (manualReceiptDrafts[order.id] || "").trim().toUpperCase();
    try {
      await ordersAPI.markPaid(order.id, {
        ...(receipt ? { mpesa_receipt: receipt } : {}),
      });
      setManualReceiptDrafts((prev) => ({ ...prev, [order.id]: "" }));
      setStatusBanner(`Payment confirmed and recorded for Order #${order.id}.`);
      await fetchDispatchData();
    } catch (err) {
      setErrorMsg(err?.message || "Failed to mark order as paid.");
    } finally {
      setBusyOrderKey("");
    }
  };

  const handleDisburseCommission = async (order) => {
    if (busyOrderKey) return;
    const defaultComm =
      Number(order.commission_amount_kes || 0) > 0
        ? Number(order.commission_amount_kes)
        : Number((Number(order.amount_kes || 0) * 0.75).toFixed(2));
    const draftVal = commissionDrafts[order.id];
    const amountVal =
      draftVal !== undefined && String(draftVal).trim() !== ""
        ? Number(draftVal)
        : defaultComm;
    const refVal = (payoutRefDrafts[order.id] || "").trim().toUpperCase();

    if (!amountVal || amountVal <= 0) {
      setErrorMsg(`Enter a valid commission amount for Order #${order.id}.`);
      return;
    }

    setBusyOrderKey(`comm-${order.id}`);
    setErrorMsg("");
    setStatusBanner("");
    try {
      const res = await adminAPI.disburseCommission(order.id, {
        commission_amount_kes: amountVal,
        commission_reference: refVal,
        phone_number: order.assistant_phone || undefined,
      });
      setStatusBanner(
        res?.message ||
          `Commission of KES ${amountVal} disbursed for Order #${order.id}.`
      );
      await fetchDispatchData();
    } catch (err) {
      setErrorMsg(err?.message || "Failed to disburse commission.");
    } finally {
      setBusyOrderKey("");
    }
  };

  const handleUpdateTracking = async (e) => {
    e.preventDefault();
    if (!trackedOrderId) return;

    const payload = {};
    if (stageInput.trim()) payload.current_stage = stageInput.trim();
    if (etaInput !== "") payload.eta_minutes = Number(etaInput);
    if (!Object.keys(payload).length) return;

    try {
      const updated = await ordersAPI.updateTracking(trackedOrderId, payload);
      setLiveTracking(updated);
      setStageInput("");
      setEtaInput("");
      setStatusBanner(`Live tracking updated for Order #${trackedOrderId}.`);
    } catch (err) {
      setErrorMsg(err?.message || "Failed to update live tracking.");
    }
  };

  const lat = liveTracking?.lat ?? -1.286389;
  const lng = liveTracking?.lng ?? 36.817223;

  return (
    <div style={{ padding: "32px clamp(16px, 4vw, 48px)", width: "100%" }}>
      <div
        style={{
          display: "flex",
          justifyContent: "space-between",
          alignItems: "center",
          marginBottom: "24px",
          flexWrap: "wrap",
          gap: "16px",
        }}
      >
        <div>
          <span
            style={{
              display: "inline-block",
              background: "var(--primary-light)",
              color: "var(--primary)",
              fontSize: "0.75rem",
              fontWeight: 700,
              padding: "4px 12px",
              borderRadius: "999px",
              marginBottom: "8px",
              textTransform: "uppercase",
            }}
          >
            Superuser Control Center
            {currentUser?.username ? ` • ${currentUser.username}` : ""}
          </span>
          <h1 style={{ margin: 0, fontSize: "1.85rem", fontWeight: 800 }}>
            Admin Quotes, Dispatch, Payments & Commissions
          </h1>
        </div>

        <div
          style={{
            display: "flex",
            gap: "10px",
            alignItems: "center",
            flexWrap: "wrap",
          }}
        >
          <button
            type="button"
            onClick={() => {
              setLoading(true);
              fetchDispatchData();
            }}
            className="ql-btn-ghost"
          >
            Refresh Data
          </button>
          <div style={kpiCardStyle}>
            <span style={{ fontSize: "0.8rem", color: "var(--text-muted)" }}>
              Signed Users
            </span>
            <strong style={{ fontSize: "1.35rem", color: "#14532d" }}>
              {registeredUsers.length}
            </strong>
          </div>
          <div style={kpiCardStyle}>
            <span style={{ fontSize: "0.8rem", color: "var(--text-muted)" }}>
              Pending Quotes
            </span>
            <strong style={{ fontSize: "1.35rem", color: "#6b21a8" }}>
              {pendingQuoteOrders.length}
            </strong>
          </div>
          <div style={kpiCardStyle}>
            <span style={{ fontSize: "0.8rem", color: "var(--text-muted)" }}>
              Free Assistants
            </span>
            <strong style={{ fontSize: "1.35rem", color: "var(--primary)" }}>
              {freeAssistants.length} / {approvedAssistants.length}
            </strong>
          </div>
          <div style={kpiCardStyle}>
            <span style={{ fontSize: "0.8rem", color: "var(--text-muted)" }}>
              Client Payments ({paidOrders.length})
            </span>
            <strong style={{ fontSize: "1.35rem", color: "#15803d" }}>
              KES {totalPaidKes.toLocaleString()}
            </strong>
          </div>
          <div style={kpiCardStyle}>
            <span style={{ fontSize: "0.8rem", color: "var(--text-muted)" }}>
              Commissions Paid
            </span>
            <strong style={{ fontSize: "1.35rem", color: "#0369a1" }}>
              KES {totalDisbursedKes.toLocaleString()}
            </strong>
          </div>
        </div>
      </div>

      {loading && (
        <div style={{ ...panelStyle, marginBottom: "18px" }}>
          Loading Admin Dispatch Center data from backend...
        </div>
      )}

      {statusBanner && (
        <div
          style={{
            padding: "12px 16px",
            borderRadius: "12px",
            background: "#dcfce7",
            color: "#14532d",
            fontWeight: 600,
            marginBottom: "18px",
          }}
        >
          {statusBanner}
        </div>
      )}

      {errorMsg && (
        <div
          style={{
            padding: "14px 16px",
            borderRadius: "12px",
            background: "#fef2f2",
            color: "#b91c1c",
            border: "1px solid #fecaca",
            fontWeight: 600,
            marginBottom: "18px",
          }}
        >
          {errorMsg} — Check that Django migrations are applied (`python
          manage.py migrate`) and you are signed in as a superuser.
        </div>
      )}

      {/* Signed Users & Sign-In Approval / Cancellation */}
      <div style={{ ...panelStyle, marginBottom: "24px" }}>
        <div
          style={{
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
            flexWrap: "wrap",
            gap: "12px",
            marginBottom: "14px",
          }}
        >
          <div>
            <h2 style={{ ...panelTitleStyle, margin: 0 }}>
              Signed Users & Sign-In Approvals ({filteredUsers.length})
            </h2>
            <p
              style={{
                margin: "4px 0 0",
                fontSize: "0.84rem",
                color: "var(--text-muted)",
              }}
            >
              Review registered/signed-in users, approve sign-ins, or cancel
              unwanted sign-in access.
            </p>
          </div>
          <input
            type="text"
            placeholder="Search user, phone, email, or status..."
            value={userFilter}
            onChange={(e) => setUserFilter(e.target.value)}
            style={{
              minWidth: "240px",
              padding: "8px 12px",
              borderRadius: "10px",
              border: "1px solid var(--border)",
              background: "var(--bg-surface)",
              color: "var(--text-main)",
              fontSize: "0.86rem",
            }}
          />
        </div>

        {filteredUsers.length === 0 ? (
          <p style={{ color: "var(--text-muted)", margin: 0 }}>
            No users match your filter.
          </p>
        ) : (
          <div style={{ overflowX: "auto" }}>
            <table
              style={{
                width: "100%",
                borderCollapse: "collapse",
                fontSize: "0.86rem",
              }}
            >
              <thead>
                <tr
                  style={{
                    textAlign: "left",
                    borderBottom: "1px solid var(--border)",
                    color: "var(--text-muted)",
                  }}
                >
                  <th style={{ padding: "10px 10px" }}>User</th>
                  <th style={{ padding: "10px 10px" }}>Role</th>
                  <th style={{ padding: "10px 10px" }}>Phone</th>
                  <th style={{ padding: "10px 10px" }}>Email OTP</th>
                  <th style={{ padding: "10px 10px" }}>Sign-In Status</th>
                  <th style={{ padding: "10px 10px" }}>Last Login</th>
                  <th style={{ padding: "10px 10px" }}>Actions</th>
                </tr>
              </thead>
              <tbody>
                {filteredUsers.map((u) => {
                  const sStatus = u.signin_status || "approved";
                  const isCancelled = sStatus === "cancelled";
                  return (
                    <tr
                      key={u.id}
                      style={{ borderBottom: "1px solid var(--border)" }}
                    >
                      <td style={{ padding: "10px 10px" }}>
                        <strong>{u.username}</strong>
                        {u.is_currently_online && (
                          <span
                            style={{
                              marginLeft: "6px",
                              fontSize: "0.7rem",
                              fontWeight: 700,
                              color: "#15803d",
                            }}
                          >
                            ● Online
                          </span>
                        )}
                        <div
                          style={{
                            fontSize: "0.78rem",
                            color: "var(--text-muted)",
                          }}
                        >
                          {u.email || "No email"}
                        </div>
                      </td>
                      <td style={{ padding: "10px 10px" }}>{u.role}</td>
                      <td style={{ padding: "10px 10px" }}>
                        {u.phone_number || "—"}
                      </td>
                      <td style={{ padding: "10px 10px" }}>
                        {u.is_email_verified === false ? (
                          <span style={{ color: "#b45309", fontWeight: 700 }}>
                            Unverified
                          </span>
                        ) : (
                          <span style={{ color: "#15803d", fontWeight: 700 }}>
                            Verified
                          </span>
                        )}
                      </td>
                      <td style={{ padding: "10px 10px" }}>
                        <span
                          style={{
                            fontSize: "0.72rem",
                            fontWeight: 800,
                            padding: "2px 8px",
                            borderRadius: "999px",
                            background: isCancelled
                              ? "#fee2e2"
                              : sStatus === "pending"
                              ? "#fef3c7"
                              : "#dcfce7",
                            color: isCancelled
                              ? "#b91c1c"
                              : sStatus === "pending"
                              ? "#b45309"
                              : "#15803d",
                          }}
                        >
                          {sStatus.toUpperCase()}
                        </span>
                      </td>
                      <td
                        style={{
                          padding: "10px 10px",
                          color: "var(--text-muted)",
                          fontSize: "0.8rem",
                        }}
                      >
                        {u.last_login_at
                          ? new Date(u.last_login_at).toLocaleString()
                          : "Never"}
                      </td>
                      <td style={{ padding: "10px 10px" }}>
                        <div
                          style={{
                            display: "flex",
                            gap: "6px",
                            flexWrap: "wrap",
                          }}
                        >
                          {!u.is_superuser && sStatus !== "approved" && (
                            <button
                              type="button"
                              className="ql-btn-primary"
                              style={{
                                fontSize: "0.76rem",
                                padding: "5px 10px",
                              }}
                              disabled={
                                busyOrderKey === `signin-approve-${u.id}`
                              }
                              onClick={() =>
                                handleSigninReview(u, "approve")
                              }
                            >
                              Approve Sign-In
                            </button>
                          )}
                          {!u.is_superuser && sStatus !== "cancelled" && (
                            <button
                              type="button"
                              className="ql-btn-ghost"
                              style={{
                                fontSize: "0.76rem",
                                padding: "5px 10px",
                                color: "#b91c1c",
                              }}
                              disabled={
                                busyOrderKey === `signin-cancel-${u.id}`
                              }
                              onClick={() => handleSigninReview(u, "cancel")}
                            >
                              Cancel Sign-In
                            </button>
                          )}
                          {u.role === "assistant" && !u.is_superuser && (
                            <button
                              type="button"
                              className="ql-btn-ghost"
                              style={{
                                fontSize: "0.76rem",
                                padding: "5px 10px",
                              }}
                              disabled={busyOrderKey === `role-${u.id}`}
                              onClick={() =>
                                handleToggleAssistantApproval(u)
                              }
                            >
                              {u.is_approved
                                ? "Unapprove Asst"
                                : "Approve Asst"}
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {pendingQuoteOrders.length > 0 && (
        <div style={{ ...panelStyle, marginBottom: "24px" }}>
          <h2 style={panelTitleStyle}>
            0. Client Requests Awaiting Price Quote ({pendingQuoteOrders.length})
          </h2>
          <div
            style={{
              display: "grid",
              gridTemplateColumns: "repeat(auto-fit, minmax(300px, 1fr))",
              gap: "12px",
            }}
          >
            {pendingQuoteOrders.map((order) => (
              <div key={order.id} style={orderCardStyle}>
                <div
                  style={{
                    display: "flex",
                    justifyContent: "space-between",
                    gap: "8px",
                    marginBottom: "6px",
                  }}
                >
                  <strong>
                    #{order.id} — {order.location_or_office}
                  </strong>
                  <span
                    style={{
                      fontSize: "0.72rem",
                      fontWeight: 800,
                      padding: "2px 8px",
                      borderRadius: "999px",
                      background: "#f3e8ff",
                      color: "#6b21a8",
                    }}
                  >
                    PENDING QUOTE
                  </span>
                </div>
                <p
                  style={{
                    margin: "0 0 8px",
                    fontSize: "0.85rem",
                    color: "var(--text-muted)",
                  }}
                >
                  Client: <strong>{order.client_username}</strong> (
                  {order.client_phone || "No phone"}) • Service:{" "}
                  {order.service_type}
                </p>
                {order.client_comment && (
                  <p
                    style={{
                      margin: "0 0 10px",
                      fontSize: "0.82rem",
                      color: "var(--text-muted)",
                    }}
                  >
                    Note: “{order.client_comment}”
                  </p>
                )}
                <div
                  style={{
                    display: "flex",
                    gap: "8px",
                    alignItems: "center",
                    flexWrap: "wrap",
                  }}
                >
                  <input
                    type="number"
                    min="50"
                    step="50"
                    placeholder="Quote KES (e.g. 500)"
                    value={
                      quoteDrafts[order.id] ??
                      (Number(order.amount_kes) > 0
                        ? String(order.amount_kes)
                        : "")
                    }
                    onChange={(e) =>
                      setQuoteDrafts((prev) => ({
                        ...prev,
                        [order.id]: e.target.value,
                      }))
                    }
                    style={{
                      width: "150px",
                      padding: "8px 10px",
                      borderRadius: "8px",
                      border: "1px solid var(--border)",
                      background: "var(--bg-surface)",
                      color: "var(--text-main)",
                    }}
                  />
                  <button
                    type="button"
                    className="ql-btn-primary"
                    style={{ fontSize: "0.84rem" }}
                    disabled={busyOrderKey === `quote-${order.id}`}
                    onClick={() => handleSendQuote(order)}
                  >
                    {busyOrderKey === `quote-${order.id}`
                      ? "Sending..."
                      : "Send Quote"}
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      <div
        style={{
          display: "grid",
          gridTemplateColumns: "repeat(auto-fit, minmax(360px, 1fr))",
          gap: "24px",
          marginBottom: "24px",
        }}
      >
        <div style={panelStyle}>
          <h2 style={panelTitleStyle}>1. Available (Free) Assistants</h2>
          {freeAssistants.length === 0 ? (
            <p style={{ color: "var(--text-muted)", marginBottom: "24px" }}>
              No free assistants available right now ({approvedAssistants.length}{" "}
              approved total).
            </p>
          ) : (
            <div
              style={{
                display: "flex",
                flexDirection: "column",
                gap: "10px",
                marginBottom: "28px",
              }}
            >
              {freeAssistants.map((assistant) => (
                <div key={assistant.id} style={assistantRowStyle}>
                  <div>
                    <strong>{assistant.username}</strong>
                    <div
                      style={{ fontSize: "0.82rem", color: "var(--text-muted)" }}
                    >
                      {assistant.phone_number || "No phone"} • Active tasks:{" "}
                      {assistant.active_tasks_count ?? 0}
                    </div>
                  </div>
                  <span style={freeBadgeStyle}>FREE</span>
                </div>
              ))}
            </div>
          )}

          <h2 style={panelTitleStyle}>2. Assign Errand to Free Assistant</h2>
          {unassignedOrders.length === 0 ? (
            <p style={{ color: "var(--text-muted)" }}>
              No unassigned client errands waiting.
            </p>
          ) : (
            <div
              style={{ display: "flex", flexDirection: "column", gap: "12px" }}
            >
              {unassignedOrders.map((order) => {
                const paid = isOrderPaid(order);
                return (
                  <div key={order.id} style={orderCardStyle}>
                    <div
                      style={{
                        display: "flex",
                        justifyContent: "space-between",
                        marginBottom: "6px",
                        gap: "8px",
                        flexWrap: "wrap",
                      }}
                    >
                      <strong>
                        #{order.id} — {order.service_type}
                      </strong>
                      <div
                        style={{
                          display: "flex",
                          gap: "6px",
                          alignItems: "center",
                        }}
                      >
                        <span
                          style={{
                            fontSize: "0.72rem",
                            fontWeight: 800,
                            padding: "2px 8px",
                            borderRadius: "999px",
                            background: paid ? "#dcfce7" : "#fef3c7",
                            color: paid ? "#15803d" : "#b45309",
                          }}
                        >
                          {paid ? "PAID" : "UNPAID"}
                        </span>
                        <span
                          style={{
                            fontSize: "0.78rem",
                            fontWeight: 700,
                            color: "#b45309",
                          }}
                        >
                          {order.status.toUpperCase()}
                        </span>
                      </div>
                    </div>
                    <p
                      style={{
                        margin: "0 0 10px",
                        fontSize: "0.88rem",
                        color: "var(--text-muted)",
                      }}
                    >
                      Office/Location: {order.location_or_office} • Client:{" "}
                      {order.client_username} • KES{" "}
                      {Number(order.amount_kes).toLocaleString()}
                    </p>

                    <div
                      style={{
                        display: "flex",
                        gap: "8px",
                        flexWrap: "wrap",
                        alignItems: "center",
                      }}
                    >
                      {selectedOrder?.id === order.id ? (
                        <form
                          onSubmit={handleAssignAssistant}
                          style={{
                            display: "flex",
                            gap: "8px",
                            flexWrap: "wrap",
                            width: "100%",
                          }}
                        >
                          <select
                            value={selectedAssistantId}
                            onChange={(e) =>
                              setSelectedAssistantId(e.target.value)
                            }
                            required
                            style={{
                              flex: 1,
                              padding: "8px 10px",
                              borderRadius: "8px",
                              border: "1px solid var(--border)",
                              background: "var(--bg-surface)",
                              color: "var(--text-main)",
                            }}
                          >
                            <option value="">Choose a free assistant...</option>
                            {freeAssistants.map((a) => (
                              <option key={a.id} value={a.id}>
                                {a.username} ({a.phone_number || "Available"})
                              </option>
                            ))}
                          </select>
                          <button
                            type="submit"
                            disabled={assigning}
                            className="ql-btn-primary"
                          >
                            {assigning ? "Assigning..." : "Confirm"}
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setSelectedOrder(null);
                              setSelectedAssistantId("");
                            }}
                            className="ql-btn-ghost"
                          >
                            Cancel
                          </button>
                        </form>
                      ) : (
                        <>
                          <button
                            type="button"
                            className="ql-btn-primary"
                            style={{ fontSize: "0.85rem" }}
                            onClick={() => {
                              setSelectedOrder(order);
                              setSelectedAssistantId(
                                freeAssistants[0]?.id
                                  ? String(freeAssistants[0].id)
                                  : ""
                              );
                            }}
                            disabled={freeAssistants.length === 0}
                          >
                            {freeAssistants.length > 0
                              ? "Assign Free Assistant"
                              : "No Free Assistants"}
                          </button>
                          {!paid && (
                            <>
                              <input
                                type="text"
                                placeholder="M-Pesa code (optional)"
                                value={manualReceiptDrafts[order.id] || ""}
                                onChange={(e) =>
                                  setManualReceiptDrafts((prev) => ({
                                    ...prev,
                                    [order.id]: e.target.value.toUpperCase(),
                                  }))
                                }
                                style={{
                                  width: "145px",
                                  padding: "7px 9px",
                                  borderRadius: "8px",
                                  border: "1px solid var(--border)",
                                  background: "var(--bg-surface)",
                                  color: "var(--text-main)",
                                  fontSize: "0.82rem",
                                }}
                              />
                              <button
                                type="button"
                                className="ql-btn-ghost"
                                style={{ fontSize: "0.85rem" }}
                                disabled={busyOrderKey === `paid-${order.id}`}
                                onClick={() => handleMarkPaid(order)}
                              >
                                {busyOrderKey === `paid-${order.id}`
                                  ? "Recording..."
                                  : "Record Paid"}
                              </button>
                            </>
                          )}
                        </>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        <div style={panelStyle}>
          <h2 style={panelTitleStyle}>3. Live Active Errand Tracking</h2>

          <div
            style={{
              display: "flex",
              gap: "8px",
              flexWrap: "wrap",
              marginBottom: "16px",
            }}
          >
            {activeOrders.map((order) => (
              <button
                key={order.id}
                type="button"
                onClick={() => setTrackedOrderId(order.id)}
                style={{
                  padding: "8px 14px",
                  borderRadius: "8px",
                  border:
                    trackedOrderId === order.id
                      ? "2px solid var(--primary)"
                      : "1px solid var(--border)",
                  background:
                    trackedOrderId === order.id
                      ? "var(--primary-light)"
                      : "var(--bg-surface)",
                  color: "var(--text-main)",
                  fontWeight: 600,
                  cursor: "pointer",
                }}
              >
                #{order.id} • {order.assistant_username || "Unassigned"}
              </button>
            ))}
          </div>

          {liveTracking ? (
            <div>
              <div
                style={{
                  background: "var(--bg-subtle)",
                  padding: "14px",
                  borderRadius: "12px",
                  marginBottom: "14px",
                  border: "1px solid var(--border)",
                }}
              >
                <div
                  style={{
                    display: "flex",
                    justifyContent: "space-between",
                    marginBottom: "6px",
                  }}
                >
                  <strong>
                    Runner: {liveTracking.assistant_username || "Pending assignment"}
                  </strong>
                  <span style={livePulseBadgeStyle}>● LIVE TRACKING</span>
                </div>
                <div style={{ fontSize: "0.88rem", color: "var(--text-muted)" }}>
                  Stage: <strong>{liveTracking.current_stage}</strong> • ETA:{" "}
                  <strong>{liveTracking.eta_minutes ?? "—"} mins</strong>
                </div>
                <div
                  style={{
                    fontSize: "0.8rem",
                    color: "var(--text-muted)",
                    marginTop: "4px",
                  }}
                >
                  Coordinates: {lat}, {lng} • Runner:{" "}
                  {liveTracking.assistant_phone || "N/A"} • Client:{" "}
                  {liveTracking.client_phone || "N/A"}
                </div>
              </div>

              <form
                onSubmit={handleUpdateTracking}
                style={{
                  display: "flex",
                  gap: "8px",
                  flexWrap: "wrap",
                  marginBottom: "14px",
                }}
              >
                <input
                  type="text"
                  placeholder="Update stage (e.g. Standing in queue)"
                  value={stageInput}
                  onChange={(e) => setStageInput(e.target.value)}
                  style={{
                    flex: 2,
                    minWidth: "180px",
                    padding: "8px 12px",
                    borderRadius: "8px",
                    border: "1px solid var(--border)",
                    background: "var(--bg-surface)",
                    color: "var(--text-main)",
                  }}
                />
                <input
                  type="number"
                  min="0"
                  placeholder="ETA (min)"
                  value={etaInput}
                  onChange={(e) => setEtaInput(e.target.value)}
                  style={{
                    width: "105px",
                    padding: "8px 10px",
                    borderRadius: "8px",
                    border: "1px solid var(--border)",
                    background: "var(--bg-surface)",
                    color: "var(--text-main)",
                  }}
                />
                <button
                  type="submit"
                  className="ql-btn-primary"
                  style={{ fontSize: "0.85rem" }}
                >
                  Update
                </button>
              </form>

              <iframe
                title="Live Runner Location"
                width="100%"
                height="300"
                style={{
                  border: "1px solid var(--border)",
                  borderRadius: "14px",
                }}
                src={`https://www.openstreetmap.org/export/embed.html?bbox=${
                  lng - 0.01
                }%2C${lat - 0.01}%2C${lng + 0.01}%2C${
                  lat + 0.01
                }&layer=mapnik&marker=${lat}%2C${lng}`}
              />
            </div>
          ) : (
            <div
              style={{
                padding: "48px 20px",
                textAlign: "center",
                color: "var(--text-muted)",
                background: "var(--bg-subtle)",
                borderRadius: "12px",
              }}
            >
              No active errands right now. Assign a free assistant to an errand
              to start live tracking.
            </div>
          )}
        </div>
      </div>

      <div style={{ ...panelStyle, marginBottom: "24px" }}>
        <h2 style={panelTitleStyle}>
          4. Assistant Commission Disbursement (
          {commissionEligibleOrders.length})
        </h2>
        {commissionEligibleOrders.length === 0 ? (
          <p style={{ color: "var(--text-muted)", margin: 0 }}>
            No orders with assigned assistants yet.
          </p>
        ) : (
          <div
            style={{
              display: "grid",
              gridTemplateColumns: "repeat(auto-fit, minmax(310px, 1fr))",
              gap: "12px",
            }}
          >
            {commissionEligibleOrders.map((order) => {
              const suggestedComm =
                Number(order.commission_amount_kes || 0) > 0
                  ? String(order.commission_amount_kes)
                  : String(
                      Number((Number(order.amount_kes || 0) * 0.75).toFixed(2))
                    );
              const isCommPaid = order.commission_status === "paid";

              return (
                <div key={order.id} style={orderCardStyle}>
                  <div
                    style={{
                      display: "flex",
                      justifyContent: "space-between",
                      gap: "8px",
                      marginBottom: "6px",
                    }}
                  >
                    <strong>
                      #{order.id} — {order.assistant_username}
                    </strong>
                    <span
                      style={{
                        fontSize: "0.72rem",
                        fontWeight: 800,
                        padding: "2px 8px",
                        borderRadius: "999px",
                        background: isCommPaid ? "#dcfce7" : "#fef3c7",
                        color: isCommPaid ? "#15803d" : "#b45309",
                      }}
                    >
                      {isCommPaid ? "COMMISSION PAID" : "UNPAID"}
                    </span>
                  </div>
                  <p
                    style={{
                      margin: "0 0 10px",
                      fontSize: "0.84rem",
                      color: "var(--text-muted)",
                    }}
                  >
                    Order KES {Number(order.amount_kes || 0).toLocaleString()} •
                    Phone: {order.assistant_phone || "N/A"} • Status:{" "}
                    {order.status}
                    {order.commission_reference
                      ? ` • Ref: ${order.commission_reference}`
                      : ""}
                  </p>

                  {!isCommPaid && (
                    <div
                      style={{
                        display: "flex",
                        gap: "8px",
                        flexWrap: "wrap",
                        alignItems: "center",
                      }}
                    >
                      <input
                        type="number"
                        min="1"
                        step="1"
                        placeholder="Comm KES"
                        value={commissionDrafts[order.id] ?? suggestedComm}
                        onChange={(e) =>
                          setCommissionDrafts((prev) => ({
                            ...prev,
                            [order.id]: e.target.value,
                          }))
                        }
                        style={{
                          width: "105px",
                          padding: "7px 9px",
                          borderRadius: "8px",
                          border: "1px solid var(--border)",
                          background: "var(--bg-surface)",
                          color: "var(--text-main)",
                          fontSize: "0.82rem",
                        }}
                      />
                      <input
                        type="text"
                        placeholder="Payout ref (optional)"
                        value={payoutRefDrafts[order.id] || ""}
                        onChange={(e) =>
                          setPayoutRefDrafts((prev) => ({
                            ...prev,
                            [order.id]: e.target.value.toUpperCase(),
                          }))
                        }
                        style={{
                          width: "135px",
                          padding: "7px 9px",
                          borderRadius: "8px",
                          border: "1px solid var(--border)",
                          background: "var(--bg-surface)",
                          color: "var(--text-main)",
                          fontSize: "0.82rem",
                        }}
                      />
                      <button
                        type="button"
                        className="ql-btn-primary"
                        style={{ fontSize: "0.82rem" }}
                        disabled={busyOrderKey === `comm-${order.id}`}
                        onClick={() => handleDisburseCommission(order)}
                      >
                        {busyOrderKey === `comm-${order.id}`
                          ? "Disbursing..."
                          : "Disburse"}
                      </button>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>

      <div style={panelStyle}>
        <div
          style={{
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
            flexWrap: "wrap",
            gap: "12px",
            marginBottom: "16px",
          }}
        >
          <div>
            <h2 style={{ ...panelTitleStyle, margin: 0 }}>
              5. Payments Done & Payment Records ({filteredPaymentRecords.length})
            </h2>
            <p
              style={{
                margin: "4px 0 0",
                fontSize: "0.85rem",
                color: "var(--text-muted)",
              }}
            >
              Confirmed client payments totaling{" "}
              <strong>KES {totalPaidKes.toLocaleString()}</strong> across{" "}
              <strong>{paidOrders.length}</strong> paid orders • Commissions
              disbursed:{" "}
              <strong>KES {totalDisbursedKes.toLocaleString()}</strong>.
            </p>
          </div>

          <input
            type="text"
            placeholder="Filter by order #, client, receipt, or status..."
            value={paymentSearch}
            onChange={(e) => setPaymentSearch(e.target.value)}
            style={{
              minWidth: "250px",
              padding: "9px 12px",
              borderRadius: "10px",
              border: "1px solid var(--border)",
              background: "var(--bg-surface)",
              color: "var(--text-main)",
              fontSize: "0.88rem",
            }}
          />
        </div>

        {filteredPaymentRecords.length === 0 ? (
          <p style={{ color: "var(--text-muted)", margin: 0 }}>
            No completed payment records match your filter.
          </p>
        ) : (
          <div style={{ overflowX: "auto" }}>
            <table
              style={{
                width: "100%",
                borderCollapse: "collapse",
                fontSize: "0.88rem",
              }}
            >
              <thead>
                <tr
                  style={{
                    textAlign: "left",
                    borderBottom: "1px solid var(--border)",
                    color: "var(--text-muted)",
                  }}
                >
                  <th style={{ padding: "10px 12px" }}>Order</th>
                  <th style={{ padding: "10px 12px" }}>Client</th>
                  <th style={{ padding: "10px 12px" }}>Office / Location</th>
                  <th style={{ padding: "10px 12px" }}>Amount</th>
                  <th style={{ padding: "10px 12px" }}>Receipt / Method</th>
                  <th style={{ padding: "10px 12px" }}>Commission</th>
                  <th style={{ padding: "10px 12px" }}>Paid Timestamp</th>
                </tr>
              </thead>
              <tbody>
                {filteredPaymentRecords.map((rec) => (
                  <tr
                    key={rec.id}
                    style={{
                      borderBottom: "1px solid var(--border)",
                    }}
                  >
                    <td style={{ padding: "10px 12px", fontWeight: 700 }}>
                      #{rec.id}
                    </td>
                    <td style={{ padding: "10px 12px" }}>
                      {rec.client_username || "—"}
                    </td>
                    <td style={{ padding: "10px 12px" }}>
                      {rec.location_or_office || "—"}
                    </td>
                    <td
                      style={{
                        padding: "10px 12px",
                        fontWeight: 700,
                        color: "var(--primary)",
                      }}
                    >
                      KES {Number(rec.amount_kes || 0).toLocaleString()}
                    </td>
                    <td style={{ padding: "10px 12px", color: "var(--text-muted)" }}>
                      {rec.mpesa_receipt || "Confirmed"}{" "}
                      {rec.payment_method ? `(${rec.payment_method})` : ""}
                    </td>
                    <td style={{ padding: "10px 12px" }}>
                      KES{" "}
                      {Number(rec.commission_amount_kes || 0).toLocaleString()}{" "}
                      (
                      <strong
                        style={{
                          color:
                            rec.commission_status === "paid"
                              ? "#15803d"
                              : "#b45309",
                        }}
                      >
                        {rec.commission_status || "unpaid"}
                      </strong>
                      )
                    </td>
                    <td style={{ padding: "10px 12px", color: "var(--text-muted)" }}>
                      {rec.paid_at
                        ? new Date(rec.paid_at).toLocaleString()
                        : "Confirmed"}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {ledgerEntries.length > 0 && (
          <div
            style={{
              marginTop: "18px",
              fontSize: "0.82rem",
              color: "var(--text-muted)",
            }}
          >
            Recent Ledger Entries: {ledgerEntries.length} logged (inbound client
            payments & outbound assistant commissions).
          </div>
        )}
      </div>
    </div>
  );
}

const kpiCardStyle = {
  background: "var(--bg-surface)",
  border: "1px solid var(--border)",
  borderRadius: "12px",
  padding: "10px 18px",
  display: "flex",
  flexDirection: "column",
};

const panelStyle = {
  background: "var(--bg-surface)",
  border: "1px solid var(--border)",
  borderRadius: "18px",
  padding: "24px",
  boxShadow: "var(--shadow-lg)",
};

const panelTitleStyle = {
  margin: "0 0 16px",
  fontSize: "1.15rem",
  fontWeight: 700,
  color: "var(--dark)",
};

const assistantRowStyle = {
  display: "flex",
  justifyContent: "space-between",
  alignItems: "center",
  padding: "12px 14px",
  borderRadius: "10px",
  background: "var(--primary-light)",
  border: "1px solid var(--border)",
};

const freeBadgeStyle = {
  background: "#16a34a",
  color: "#ffffff",
  fontSize: "0.72rem",
  fontWeight: 800,
  padding: "3px 10px",
  borderRadius: "999px",
};

const orderCardStyle = {
  padding: "14px",
  borderRadius: "12px",
  border: "1px solid var(--border)",
  background: "var(--bg-subtle)",
};

const livePulseBadgeStyle = {
  background: "#dcfce7",
  color: "#15803d",
  fontSize: "0.75rem",
  fontWeight: 800,
  padding: "2px 10px",
  borderRadius: "999px",
};