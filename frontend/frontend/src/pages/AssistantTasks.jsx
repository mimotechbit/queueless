import React, { useCallback, useEffect, useState } from "react";
import { getStoredUser, ordersAPI } from "../api";

const STAGE_PRESETS = [
  { label: "En Route", status: "en_route", stage: "Heading to location", eta: 15 },
  { label: "In Queue", status: "in_queue", stage: "Standing in line", eta: 10 },
  { label: "In Progress", status: "in_progress", stage: "Processing errand", eta: 5 },
];

export default function AssistantTasks() {
  const currentUser = getStoredUser();
  const [tasks, setTasks] = useState([]);
  const [loading, setLoading] = useState(true);
  const [statusMsg, setStatusMsg] = useState("");
  const [etaDrafts, setEtaDrafts] = useState({});
  const [busyKey, setBusyKey] = useState("");

  const loadTasks = useCallback(async () => {
    setLoading(true);
    try {
      const data = await ordersAPI.list();
      setTasks(Array.isArray(data) ? data : data?.results || []);
    } catch {
      setTasks([]);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadTasks();
  }, [loadTasks]);

  const handleAccept = async (id) => {
    setBusyKey(`accept-${id}`);
    setStatusMsg("");
    try {
      await ordersAPI.accept(id);
      setStatusMsg(`Accepted Order #${id}.`);
      await loadTasks();
    } catch (err) {
      setStatusMsg(err?.message || "Could not accept task.");
    } finally {
      setBusyKey("");
    }
  };

  const handleComplete = async (id) => {
    setBusyKey(`complete-${id}`);
    setStatusMsg("");
    try {
      await ordersAPI.complete(id);
      setStatusMsg(`Marked Order #${id} as completed.`);
      await loadTasks();
    } catch (err) {
      setStatusMsg(err?.message || "Could not complete task.");
    } finally {
      setBusyKey("");
    }
  };

  const handleStageUpdate = async (task, preset) => {
    setBusyKey(`stage-${task.id}-${preset.status}`);
    setStatusMsg("");
    const customEta = etaDrafts[task.id];
    const etaValue =
      customEta !== undefined && customEta !== "" ? Number(customEta) : preset.eta;

    try {
      await ordersAPI.updateTracking(task.id, {
        status: preset.status,
        current_stage: preset.stage,
        eta_minutes: etaValue,
      });
      setStatusMsg(`Order #${task.id} updated: ${preset.stage} (ETA ${etaValue} min).`);
      await loadTasks();
    } catch (err) {
      setStatusMsg(err?.message || "Failed to update errand stage.");
    } finally {
      setBusyKey("");
    }
  };

  const handleShareGps = (task) => {
    if (!navigator.geolocation) {
      setStatusMsg("Geolocation is not supported on this browser or device.");
      return;
    }

    setBusyKey(`gps-${task.id}`);
    setStatusMsg("");

    navigator.geolocation.getCurrentPosition(
      async (pos) => {
        const lat = Number(pos.coords.latitude.toFixed(6));
        const lng = Number(pos.coords.longitude.toFixed(6));
        try {
          await ordersAPI.updateTracking(task.id, {
            lat,
            lng,
            current_stage: task.current_stage || "Live GPS position updated",
          });
          setStatusMsg(`Shared live GPS (${lat}, ${lng}) for Order #${task.id}.`);
          await loadTasks();
        } catch (err) {
          setStatusMsg(err?.message || "Failed to send live GPS coordinates.");
        } finally {
          setBusyKey("");
        }
      },
      (geoErr) => {
        setBusyKey("");
        setStatusMsg(geoErr?.message || "Location permission denied or unavailable.");
      },
      { enableHighAccuracy: true, timeout: 10000 }
    );
  };

  return (
    <div
      style={{
        maxWidth: "1100px",
        width: "100%",
        margin: "0 auto",
        padding: "40px clamp(16px, 4vw, 32px)",
      }}
    >
      <h1
        style={{
          margin: "0 0 6px",
          fontSize: "1.75rem",
          fontWeight: 800,
          color: "var(--primary)",
        }}
      >
        Queue Assistant Tasks
      </h1>
      <p style={{ margin: "0 0 22px", color: "var(--text-muted)" }}>
        Accept available queue orders, contact assigned clients, share live GPS and stage progress, and track commission payouts.
      </p>

      {statusMsg && (
        <div
          style={{
            marginBottom: "18px",
            padding: "12px 14px",
            borderRadius: "12px",
            backgroundColor: "var(--primary-light)",
            color: "var(--primary)",
            fontWeight: 600,
          }}
        >
          {statusMsg}
        </div>
      )}

      {loading ? (
        <p style={{ color: "var(--text-muted)" }}>Loading tasks...</p>
      ) : tasks.length === 0 ? (
        <p style={{ color: "var(--text-muted)" }}>No queue tasks available right now.</p>
      ) : (
        <div
          style={{
            display: "grid",
            gridTemplateColumns: "repeat(auto-fit, minmax(300px, 1fr))",
            gap: "20px",
          }}
        >
          {tasks.map((task) => {
            const isAssignedToMe =
              task.assistant != null &&
              currentUser?.id != null &&
              String(task.assistant) === String(currentUser.id);
            const isActiveAssigned =
              isAssignedToMe && task.status !== "completed" && task.status !== "cancelled";
            const commAmount = Number(task.commission_amount_kes || 0);

            return (
              <div
                key={task.id}
                style={{
                  backgroundColor: "var(--bg-surface)",
                  border: "1px solid var(--border)",
                  borderRadius: "16px",
                  padding: "20px",
                }}
              >
                <strong>
                  #{task.id} — {task.location_or_office}
                </strong>
                <p style={{ margin: "6px 0", fontSize: "0.9rem" }}>
                  KES {Number(task.amount_kes).toLocaleString()} • Status:{" "}
                  <strong>{task.status}</strong>
                </p>

                <p style={{ margin: "4px 0 8px", fontSize: "0.84rem", color: "var(--text-muted)" }}>
                  Client: <strong>{task.client_username || "Client"}</strong>
                  {isAssignedToMe && task.client_phone ? (
                    <>
                      {" "}
                      • Phone:{" "}
                      <a
                        href={`tel:${task.client_phone}`}
                        style={{ color: "#15803d", fontWeight: 700 }}
                      >
                        {task.client_phone}
                      </a>
                    </>
                  ) : null}
                </p>

                {isAssignedToMe && commAmount > 0 && (
                  <p style={{ margin: "4px 0 8px", fontSize: "0.84rem", color: "var(--text-muted)" }}>
                    Commission: <strong>KES {commAmount.toLocaleString()}</strong> • Payout:{" "}
                    <strong style={{ color: task.commission_status === "paid" ? "#15803d" : "#b45309" }}>
                      {task.commission_status === "paid"
                        ? `Paid${task.commission_reference ? ` (${task.commission_reference})` : ""}`
                        : "Pending Disbursement"}
                    </strong>
                  </p>
                )}

                {(task.current_stage || task.eta_minutes != null) && (
                  <p style={{ margin: "4px 0 8px", fontSize: "0.84rem", color: "var(--text-muted)" }}>
                    Stage: <strong>{task.current_stage || task.status}</strong>
                    {task.eta_minutes != null ? ` • ETA: ${task.eta_minutes} min` : ""}
                  </p>
                )}

                {task.client_comment && (
                  <p style={{ margin: "6px 0 12px", fontSize: "0.86rem", color: "var(--text-muted)" }}>
                    Client note: “{task.client_comment}”
                  </p>
                )}

                {isActiveAssigned && (
                  <div
                    style={{
                      marginBottom: "12px",
                      padding: "10px",
                      borderRadius: "12px",
                      backgroundColor: "var(--bg-subtle, #f9fafb)",
                      border: "1px solid var(--border)",
                    }}
                  >
                    <div
                      style={{
                        display: "flex",
                        gap: "8px",
                        alignItems: "center",
                        marginBottom: "8px",
                        flexWrap: "wrap",
                      }}
                    >
                      <button
                        type="button"
                        disabled={busyKey === `gps-${task.id}`}
                        onClick={() => handleShareGps(task)}
                        style={{
                          padding: "7px 12px",
                          borderRadius: "9px",
                          border: "1px solid #15803d",
                          backgroundColor: "#f0fdf4",
                          color: "#15803d",
                          fontWeight: 700,
                          fontSize: "0.82rem",
                          cursor: "pointer",
                        }}
                      >
                        {busyKey === `gps-${task.id}` ? "Getting GPS..." : "Share Live GPS"}
                      </button>

                      <input
                        type="number"
                        min="0"
                        placeholder="ETA (min)"
                        value={etaDrafts[task.id] ?? ""}
                        onChange={(e) =>
                          setEtaDrafts((prev) => ({ ...prev, [task.id]: e.target.value }))
                        }
                        style={{
                          width: "96px",
                          padding: "6px 8px",
                          borderRadius: "8px",
                          border: "1px solid var(--border)",
                          backgroundColor: "var(--bg-surface)",
                          color: "var(--text-main)",
                          fontSize: "0.82rem",
                        }}
                      />
                    </div>

                    <div style={{ display: "flex", gap: "6px", flexWrap: "wrap" }}>
                      {STAGE_PRESETS.map((preset) => (
                        <button
                          key={preset.status}
                          type="button"
                          disabled={busyKey === `stage-${task.id}-${preset.status}`}
                          onClick={() => handleStageUpdate(task, preset)}
                          style={{
                            padding: "6px 10px",
                            borderRadius: "8px",
                            border: "1px solid var(--border)",
                            backgroundColor: "var(--bg-surface)",
                            color: "var(--text-main)",
                            fontWeight: 600,
                            fontSize: "0.78rem",
                            cursor: "pointer",
                          }}
                        >
                          {preset.label}
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                <div style={{ display: "flex", gap: "8px", flexWrap: "wrap" }}>
                  {!task.assistant && (
                    <button
                      type="button"
                      disabled={busyKey === `accept-${task.id}`}
                      onClick={() => handleAccept(task.id)}
                      style={{
                        padding: "8px 14px",
                        borderRadius: "10px",
                        border: "none",
                        backgroundColor: "#15803d",
                        color: "#ffffff",
                        fontWeight: 700,
                        cursor: "pointer",
                      }}
                    >
                      {busyKey === `accept-${task.id}` ? "Accepting..." : "Accept Task"}
                    </button>
                  )}
                  {isActiveAssigned && (
                    <button
                      type="button"
                      disabled={busyKey === `complete-${task.id}`}
                      onClick={() => handleComplete(task.id)}
                      style={{
                        padding: "8px 14px",
                        borderRadius: "10px",
                        border: "none",
                        backgroundColor: "#065f46",
                        color: "#ffffff",
                        fontWeight: 700,
                        cursor: "pointer",
                      }}
                    >
                      {busyKey === `complete-${task.id}` ? "Completing..." : "Mark Completed"}
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}