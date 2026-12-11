import { useEffect, useRef, useState } from "react";
import { getStoredUser, ordersAPI } from "../api";

function formatKenyanPhone(raw) {
  const digits = String(raw || "").replace(/\D/g, "");
  if (digits.startsWith("254") && digits.length >= 12) return digits.slice(0, 12);
  if (digits.startsWith("0") && digits.length === 10) return `254${digits.slice(1)}`;
  if ((digits.startsWith("7") || digits.startsWith("1")) && digits.length === 9) {
    return `254${digits}`;
  }
  return digits;
}

function Payment({ order = null, onPaid = null, onClose = null }) {
  const storedUser = getStoredUser();

  const [orderIdInput, setOrderIdInput] = useState(order?.id ? String(order.id) : "");
  const [phone, setPhone] = useState(
    formatKenyanPhone(order?.phone_number || storedUser?.phone_number || "")
  );
  const [amount, setAmount] = useState(
    order?.amount_kes != null ? String(order.amount_kes) : ""
  );
  const [loading, setLoading] = useState(false);
  const [polling, setPolling] = useState(false);
  const [statusMessage, setStatusMessage] = useState("");
  const [errorMessage, setErrorMessage] = useState("");

  const pollIntervalRef = useRef(null);
  const pollTimeoutRef = useRef(null);

  useEffect(() => {
    if (order) {
      setOrderIdInput(order.id ? String(order.id) : "");
      if (order.amount_kes != null) {
        setAmount(String(order.amount_kes));
      }
      if (order.phone_number || storedUser?.phone_number) {
        setPhone(formatKenyanPhone(order.phone_number || storedUser?.phone_number || ""));
      }
    }
  }, [order, storedUser?.phone_number]);

  const stopPolling = () => {
    if (pollIntervalRef.current) {
      clearInterval(pollIntervalRef.current);
      pollIntervalRef.current = null;
    }
    if (pollTimeoutRef.current) {
      clearTimeout(pollTimeoutRef.current);
      pollTimeoutRef.current = null;
    }
    setPolling(false);
  };

  useEffect(() => {
    return () => stopPolling();
  }, []);

  const startStatusPolling = (targetOrderId, fallbackOrder) => {
    stopPolling();
    setPolling(true);

    const checkOnce = async () => {
      try {
        const tracking = await ordersAPI.getTracking(targetOrderId);
        const currentStatus = tracking?.status || tracking?.order?.status;
        if (currentStatus === "paid") {
          stopPolling();
          const receipt =
            tracking?.order?.mpesa_receipt ||
            tracking?.mpesa_receipt ||
            fallbackOrder?.mpesa_receipt ||
            "";
          setStatusMessage(
            `Payment confirmed! Order #${targetOrderId} is now PAID${
              receipt ? ` (Receipt: ${receipt})` : ""
            }.`
          );
          if (typeof onPaid === "function") {
            const updatedOrder = {
              ...(fallbackOrder || {}),
              ...(tracking?.order || {}),
              id: Number(targetOrderId),
              status: "paid",
              ...(receipt ? { mpesa_receipt: receipt } : {}),
            };
            onPaid(updatedOrder);
          }
          return true;
        }
      } catch {
        // Keep polling across transient network or callback delays
      }
      return false;
    };

    checkOnce();
    pollIntervalRef.current = setInterval(checkOnce, 3000);
    pollTimeoutRef.current = setTimeout(() => {
      stopPolling();
      setStatusMessage(
        "Still waiting for M-Pesa confirmation. If you entered your PIN, tap Refresh Status or check your orders list."
      );
    }, 90000);
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    setErrorMessage("");
    setStatusMessage("");

    const numericOrderId = Number(order?.id ?? orderIdInput);
    if (!numericOrderId || numericOrderId <= 0) {
      setErrorMessage("A valid Order ID is required to initiate STK Push.");
      return;
    }

    const formattedPhone = formatKenyanPhone(phone);
    if (!/^254[17]\d{8}$/.test(formattedPhone)) {
      setErrorMessage("Enter a valid Kenyan M-Pesa number (e.g. 254712345678 or 0712345678).");
      return;
    }

    const numericAmount = Number(order?.amount_kes ?? amount);
    if (!numericAmount || numericAmount < 1) {
      setErrorMessage("Enter a valid quote amount greater than 0 KSh.");
      return;
    }

    setLoading(true);
    try {
      const data = await ordersAPI.mpesaStkPush(numericOrderId, formattedPhone);
      console.log("STK Push response:", data);

      if (data?.ResponseCode && String(data.ResponseCode) !== "0") {
        setErrorMessage(
          data.error ||
            data.ResponseDescription ||
            data.CustomerMessage ||
            "M-Pesa rejected the STK Push request."
        );
        return;
      }

      setStatusMessage(
        data?.message ||
          data?.CustomerMessage ||
          `STK Push sent to ${formattedPhone}. Enter your M-Pesa PIN on your phone...`
      );
      startStatusPolling(numericOrderId, {
        ...(order || {}),
        id: numericOrderId,
        amount_kes: numericAmount,
      });
    } catch (error) {
      console.error("Payment error:", error);
      setErrorMessage(error?.message || "Could not initiate M-Pesa STK Push.");
    } finally {
      setLoading(false);
    }
  };

  const activeOrderId = order?.id ?? orderIdInput;
  const isAmountLocked = Boolean(order && Number(order.amount_kes) > 0);

  return (
    <div className="container mt-4">
      <div className="row justify-content-center">
        <div className="col-md-6">
          <div className="card shadow">
            <div className="card-body">
              <div className="d-flex justify-content-between align-items-center mb-3">
                <h2 className="h4 mb-0">
                  M-Pesa Payment{activeOrderId ? ` — Order #${activeOrderId}` : ""}
                </h2>
                {typeof onClose === "function" && (
                  <button
                    type="button"
                    className="btn-close"
                    aria-label="Close"
                    onClick={() => {
                      stopPolling();
                      onClose();
                    }}
                  />
                )}
              </div>

              {order?.location_or_office && (
                <p className="text-muted small mb-3">
                  Location: <strong>{order.location_or_office}</strong> • Status:{" "}
                  <span className="text-capitalize">{order.status}</span>
                </p>
              )}

              {errorMessage && (
                <div className="alert alert-danger py-2 small" role="alert">
                  {errorMessage}
                </div>
              )}

              {statusMessage && (
                <div className="alert alert-success py-2 small" role="status">
                  {statusMessage}
                  {polling && (
                    <div className="mt-1 fw-semibold">
                      Checking payment confirmation...
                    </div>
                  )}
                </div>
              )}

              <form onSubmit={handleSubmit}>
                {!order?.id && (
                  <div className="mb-3">
                    <label htmlFor="orderId" className="form-label">
                      Order ID
                    </label>
                    <input
                      type="number"
                      id="orderId"
                      className="form-control"
                      placeholder="Enter Order ID"
                      min="1"
                      step="1"
                      value={orderIdInput}
                      onChange={(e) => setOrderIdInput(e.target.value)}
                      required
                    />
                  </div>
                )}

                <div className="mb-3">
                  <label htmlFor="phone" className="form-label">
                    M-Pesa Phone Number
                  </label>
                  <input
                    type="tel"
                    id="phone"
                    className="form-control"
                    placeholder="254712345678"
                    value={phone}
                    onChange={(e) => setPhone(e.target.value)}
                    required
                  />
                </div>

                <div className="mb-3">
                  <label htmlFor="amount" className="form-label">
                    Amount (KSh)
                  </label>
                  <input
                    type="number"
                    id="amount"
                    className="form-control"
                    placeholder="Enter amount"
                    min="1"
                    step="1"
                    value={amount}
                    onChange={(e) => setAmount(e.target.value)}
                    readOnly={isAmountLocked}
                    required
                  />
                </div>

                <button
                  type="submit"
                  className="btn btn-success w-100"
                  disabled={loading || polling}
                >
                  {loading
                    ? "Sending STK Push..."
                    : polling
                      ? "Waiting for PIN..."
                      : `Pay Via M-Pesa${amount ? ` (KES ${Number(amount).toLocaleString()})` : ""}`}
                </button>
              </form>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

export default Payment;