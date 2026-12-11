import { useEffect, useState } from "react";
import { ordersAPI } from "../api/client"; // match your actual API client path
import Payment from "./Payment";

export default function ClientOrdersPage() {
  const [orders, setOrders] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [selectedOrderForPayment, setSelectedOrderForPayment] = useState(null);

  const loadOrders = async () => {
    setLoading(true);
    setError("");
    try {
      const data = await ordersAPI.list();
      // Handles both plain array responses and DRF paginated { results: [...] }
      const list = Array.isArray(data) ? data : data?.results || [];
      setOrders(list);
    } catch (err) {
      setError(err?.message || "Failed to load orders.");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadOrders();
  }, []);

  const handleOrderPaid = async (paidOrder) => {
    // 1. Update the paid order immediately in state
    setOrders((prev) =>
      prev.map((item) => (item.id === paidOrder.id ? paidOrder : item))
    );

    // 2. Refresh from backend to get any updated fields (receipt, timestamps, status)
    try {
      const fresh = await ordersAPI.list();
      const list = Array.isArray(fresh) ? fresh : fresh?.results || [];
      setOrders(list);
    } catch {
      // Keep optimistic state if background refresh fails
    }
  };

  // When a client clicks "Pay Quote" on an awaiting_payment order, open Payment view/modal
  if (selectedOrderForPayment) {
    return (
      <div className="container py-4">
        <button
          type="button"
          className="btn btn-outline-secondary mb-3"
          onClick={() => setSelectedOrderForPayment(null)}
        >
          &larr; Back to My Orders
        </button>

        <Payment
          order={selectedOrderForPayment}
          onClose={() => setSelectedOrderForPayment(null)}
          onPaid={handleOrderPaid}
        />
      </div>
    );
  }

  return (
    <div className="container py-4">
      <div className="d-flex justify-content-between align-items-center mb-3">
        <h3 className="mb-0">My Queue &amp; Errand Orders</h3>
        <button
          type="button"
          className="btn btn-sm btn-outline-primary"
          onClick={loadOrders}
          disabled={loading}
        >
          {loading ? "Refreshing..." : "Refresh"}
        </button>
      </div>

      {error && <div className="alert alert-danger">{error}</div>}

      {loading ? (
        <p>Loading orders...</p>
      ) : orders.length === 0 ? (
        <div className="alert alert-light border">No orders found yet.</div>
      ) : (
        <div className="table-responsive">
          <table className="table table-bordered align-middle">
            <thead className="table-light">
              <tr>
                <th>#</th>
                <th>Location / Office</th>
                <th>Quote (KES)</th>
                <th>Status</th>
                <th>Action</th>
              </tr>
            </thead>
            <tbody>
              {orders.map((order) => (
                <tr key={order.id}>
                  <td>#{order.id}</td>
                  <td>{order.location_or_office}</td>
                  <td>
                    {Number(order.amount_kes) > 0
                      ? `KES ${order.amount_kes}`
                      : "Pending"}
                  </td>
                  <td>
                    <span className="badge bg-secondary text-capitalize">
                      {String(order.status || "").replaceAll("_", " ")}
                    </span>
                  </td>
                  <td>
                    {order.status === "pending_quote" && (
                      <span className="text-muted small">Waiting for quote</span>
                    )}

                    {order.status === "awaiting_payment" &&
                      Number(order.amount_kes) > 0 && (
                        <button
                          type="button"
                          className="btn btn-sm btn-success"
                          onClick={() => setSelectedOrderForPayment(order)}
                        >
                          Pay Quote (KES {order.amount_kes})
                        </button>
                      )}

                    {order.status === "paid" && (
                      <span className="text-success fw-semibold small">
                        Paid {order.mpesa_receipt ? `(${order.mpesa_receipt})` : ""}
                      </span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}