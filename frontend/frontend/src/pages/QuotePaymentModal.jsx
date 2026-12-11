import { useEffect, useRef, useState } from "react";
import { getStoredUser, ordersAPI } from "../api/client";

const POLL_INTERVAL_MS = 3500;
const MAX_POLLS = 24; // ~84 seconds before prompting manual refresh

export default function QuotePaymentModal({ order, onClose, onPaid }) {
  const storedUser = getStoredUser();
  const [phoneNumber, setPhoneNumber] = useState(
    order?.mpesa_phone || storedUser?.phone_number || ""
  );
  const [submitting, setSubmitting] = useState(false);
  const [awaitingPin, setAwaitingPin] = useState(false);
  const [statusMessage, setStatusMessage] = useState("");
  const [errorMessage, setErrorMessage] = useState("");

  const pollCountRef = useRef(0);
  const intervalRef = useRef(null);

  const stopPolling = () => {
    if (intervalRef.current) {
      clearInterval(intervalRef.current);
      intervalRef.current = null;
    }
  };

  useEffect(() => {
    setPhoneNumber(order?.mpesa_phone || storedUser?.phone_number || "");
    setSubmitting(false);
    setAwaitingPin(false);
    setStatusMessage("");
    setErrorMessage("");
    stopPolling();
    return () => stopPolling();
  }, [order?.id]);

  const startStatusPolling = (orderId) => {
    stopPolling();
    pollCountRef.current = 0;

    intervalRef.current = setInterval(async () => {
      pollCountRef.current += 1;
      try {
        const tracking = await ordersAPI.getTracking(orderId);
        const latestOrder = tracking?.order || null;
        if (tracking?.status === "paid" || latestOrder?.status === "paid") {
          stopPolling();
          setAwaitingPin(false);
          setStatusMessage(
            `Payment confirmed! Receipt: ${latestOrder?.mpesa_receipt || "Paid"}`
          );
          if (latestOrder) {
            onPaid?.(latestOrder);
          }
          return;
        }
      } catch {
        // Ignore transient network errors while polling
      }

      if (pollCountRef.current >= MAX_POLLS) {
        stopPolling();
        setAwaitingPin(false);
        setStatusMessage(
          "Still waiting for M-Pesa confirmation. Enter your PIN on your phone if you haven't yet, then refresh orders."
        );
      }
    }, POLL_INTERVAL_MS);
  };

  const handlePaySubmit = async (e) => {
    e.preventDefault();
    setErrorMessage("");
    setStatusMessage("");

    if (!phoneNumber.trim()) {
      setErrorMessage("Enter your Safaricom M-Pesa phone number (e.g. 0712345678).");
      return;
    }

    setSubmitting(true);
    try {
      const res = await ordersAPI.mpesaStkPush(order.id, phoneNumber.trim());
      if (res?.order?.status === "paid") {
        setStatusMessage(`Payment confirmed! Receipt: ${res.mpesa_receipt || "Paid"}`);
        onPaid?.(res.order);
        return;
      }

      setAwaitingPin(true);
      setStatusMessage(
        res?.message ||
          `M-Pesa PIN prompt sent to ${res?.phone_number || phoneNumber.trim()}.`
      );
      startStatusPolling(order.id);
    } catch (err) {
      setErrorMessage(err?.message || "Could not initiate M-Pesa STK Push.");
    } finally {
      setSubmitting(false);
    }
  };

  if (!order) return null;

  const canPay = order.status === "awaiting_payment" && Number(order.amount_kes) > 0;

  return (
    <div
      className="modal show d-block"
      tabIndex="-1"
      style={{ backgroundColor: "rgba(0, 0, 0, 0.5)" }}
    >
      <div className="modal-dialog modal-dialog-centered">
        <div className="modal-content">
          <div className="modal-header">
            <h5 className="modal-title">Pay Quote — Order #{order.id}</h5>
            <button
              type="button"
              className="btn-close"
              onClick={() => {
                stopPolling();
                onClose?.();
              }}
              disabled={submitting}
            />
          </div>

          <form onSubmit={handlePaySubmit}>
            <div className="modal-body">
              <p className="mb-1">
                <strong>Service:</strong> {order.service_type}
              </p>
              <p className="mb-1">
                <strong>Location / Office:</strong> {order.location_or_office}
              </p>
              <p className="mb-3">
                <strong>Quoted Fee:</strong> KES {order.amount_kes}
              </p>

              <label className="form-label">M-Pesa Phone Number</label>
              <input
                type="tel"
                className="form-control"
                placeholder="0712345678 or 254712345678"
                value={phoneNumber}
                onChange={(e) => setPhoneNumber(e.target.value)}
                disabled={submitting || awaitingPin || !canPay}
              />

              {awaitingPin && (
                <div className="alert alert-info mt-3 mb-0">
                  Check your phone and enter your M-Pesa PIN. Waiting for callback confirmation...
                </div>
              )}

              {statusMessage && (
                <div className="alert alert-success mt-3 mb-0">{statusMessage}</div>
              )}

              {errorMessage && (
                <div className="alert alert-danger mt-3 mb-0">{errorMessage}</div>
              )}
            </div>

            <div className="modal-footer">
              <button
                type="button"
                className="btn btn-secondary"
                onClick={() => {
                  stopPolling();
                  onClose?.();
                }}
              >
                Close
              </button>
              <button
                type="submit"
                className="btn btn-success"
                disabled={submitting || awaitingPin || !canPay}
              >
                {submitting
                  ? "Sending Prompt..."
                  : awaitingPin
                  ? "Awaiting PIN..."
                  : `Pay KES ${order.amount_kes}`}
              </button>
            </div>
          </form>
        </div>
      </div>
    </div>
  );
}