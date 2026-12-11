const API_BASE_URL = (
  import.meta.env?.VITE_API_BASE_URL || "http://127.0.0.1:8000"
).replace(/\/+$/, "");

const IS_NGROK_BASE = /ngrok/i.test(API_BASE_URL);

let refreshInFlight = null;

export function getAccessToken() {
  return (
    localStorage.getItem("access_token") ||
    localStorage.getItem("accessToken") ||
    sessionStorage.getItem("access_token") ||
    sessionStorage.getItem("accessToken") ||
    ""
  );
}

export function getRefreshToken() {
  return (
    localStorage.getItem("refresh_token") ||
    localStorage.getItem("refreshToken") ||
    sessionStorage.getItem("refresh_token") ||
    sessionStorage.getItem("refreshToken") ||
    ""
  );
}

function getActiveTokenStorage() {
  if (localStorage.getItem("access_token") || localStorage.getItem("refresh_token")) {
    return localStorage;
  }
  if (sessionStorage.getItem("access_token") || sessionStorage.getItem("refresh_token")) {
    return sessionStorage;
  }
  return localStorage;
}

export function saveTokens({ access, refresh }, remember = true) {
  const target = remember ? localStorage : sessionStorage;
  for (const store of [localStorage, sessionStorage]) {
    store.removeItem("access_token");
    store.removeItem("refresh_token");
    store.removeItem("accessToken");
    store.removeItem("refreshToken");
  }
  if (access) target.setItem("access_token", access);
  if (refresh) target.setItem("refresh_token", refresh);
}

export function clearTokens() {
  for (const store of [localStorage, sessionStorage]) {
    store.removeItem("access_token");
    store.removeItem("refresh_token");
    store.removeItem("accessToken");
    store.removeItem("refreshToken");
  }
}

export function saveUserSession(user) {
  if (user) {
    localStorage.setItem("ql_user", JSON.stringify(user));
  }
}

export function getStoredUser() {
  try {
    const raw = localStorage.getItem("ql_user");
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

export function clearUserSession() {
  localStorage.removeItem("ql_user");
}

export function isSuperuserAccount(user) {
  return Boolean(
    user?.is_superuser === true ||
      user?.isSuperuser === true ||
      user?.role === "superuser" ||
      user?.role === "admin"
  );
}

function extractApiErrorMessage(data, statusCode) {
  if (!data) return `Request failed (${statusCode})`;
  if (typeof data.detail === "string" && data.detail.trim()) return data.detail;
  if (typeof data === "object") {
    for (const val of Object.values(data)) {
      if (Array.isArray(val) && val.length > 0) return String(val[0]);
      if (typeof val === "string" && val.trim()) return val;
    }
  }
  return `Request failed (${statusCode})`;
}

async function refreshAccessToken() {
  const refresh = getRefreshToken();
  if (!refresh) {
    return "";
  }

  if (!refreshInFlight) {
    refreshInFlight = (async () => {
      try {
        const headers = {
          "Content-Type": "application/json",
          Accept: "application/json",
        };
        if (IS_NGROK_BASE) {
          headers["ngrok-skip-browser-warning"] = "1";
        }

        const res = await fetch(`${API_BASE_URL}/api/token/refresh/`, {
          method: "POST",
          headers,
          body: JSON.stringify({ refresh }),
        });

        if (!res.ok) {
          clearTokens();
          clearUserSession();
          return "";
        }

        const data = await res.json().catch(() => null);
        if (data?.access) {
          const store = getActiveTokenStorage();
          store.setItem("access_token", data.access);
          if (data.refresh) {
            store.setItem("refresh_token", data.refresh);
          }
          return data.access;
        }
        return "";
      } catch {
        return "";
      } finally {
        refreshInFlight = null;
      }
    })();
  }

  return refreshInFlight;
}

async function performFetch(
  path,
  { method = "GET", body, auth = true, timeoutMs = 10000, tokenOverride = "" }
) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  const headers = {
    "Content-Type": "application/json",
    Accept: "application/json",
  };

  if (IS_NGROK_BASE) {
    headers["ngrok-skip-browser-warning"] = "1";
  }

  if (auth) {
    const token = tokenOverride || getAccessToken();
    if (token) {
      headers.Authorization = `Bearer ${token}`;
    }
  }

  try {
    const res = await fetch(`${API_BASE_URL}${path}`, {
      method,
      headers,
      body: body !== undefined ? JSON.stringify(body) : undefined,
      signal: controller.signal,
    });

    const text = await res.text();
    let data = null;
    if (text) {
      try {
        data = JSON.parse(text);
      } catch {
        data = { detail: text };
      }
    }

    return { res, data };
  } catch (err) {
    if (err?.name === "AbortError") {
      throw new Error("Request timed out. Check your connection and Django server.");
    }
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

async function request(path, { method = "GET", body, auth = true, timeoutMs = 10000 } = {}) {
  let { res, data } = await performFetch(path, { method, body, auth, timeoutMs });

  if (res.status === 401 && auth && getRefreshToken()) {
    const freshAccess = await refreshAccessToken();
    if (freshAccess) {
      ({ res, data } = await performFetch(path, {
        method,
        body,
        auth,
        timeoutMs,
        tokenOverride: freshAccess,
      }));
    }
  }

  if (!res.ok) {
    const err = new Error(extractApiErrorMessage(data, res.status));
    err.status = res.status;
    err.data = data;
    throw err;
  }

  return data;
}

export const authAPI = {
  register(payload) {
    return request("/api/auth/register/", { method: "POST", body: payload, auth: false });
  },
  sendOtp(payload) {
    return request("/api/auth/send-otp/", { method: "POST", body: payload, auth: false });
  },
  verifyOtp(payload) {
    return request("/api/auth/verify-otp/", { method: "POST", body: payload, auth: false });
  },
  login(credentials) {
    return request("/api/token/", { method: "POST", body: credentials, auth: false });
  },
  refresh() {
    return request("/api/token/refresh/", {
      method: "POST",
      body: { refresh: getRefreshToken() },
      auth: false,
    });
  },
  logout() {
    return request("/api/auth/logout/", { method: "POST" });
  },
  me() {
    return request("/api/auth/me/");
  },
};

export const ordersAPI = {
  list() {
    return request("/api/orders/");
  },
  create(payload) {
    return request("/api/orders/", { method: "POST", body: payload });
  },
  getTracking(orderId) {
    return request(`/api/orders/${orderId}/tracking/`);
  },
  updateTracking(orderId, trackingPayload) {
    return request(`/api/orders/${orderId}/tracking/`, {
      method: "POST",
      body: trackingPayload,
    });
  },
  addComment(orderId, comment) {
    return request(`/api/orders/${orderId}/comment/`, {
      method: "POST",
      body: { client_comment: comment },
    });
  },
  accept(orderId) {
    return request(`/api/orders/${orderId}/accept/`, { method: "POST" });
  },
  complete(orderId) {
    return request(`/api/orders/${orderId}/complete/`, { method: "POST" });
  },
  markPaid(orderId, payload = {}) {
    return request(`/api/orders/${orderId}/mark-paid/`, {
      method: "POST",
      body: payload,
    });
  },
  mpesaStkPush(orderId, phoneNumber) {
    return request(`/api/orders/${orderId}/mpesa-stk/`, {
      method: "POST",
      body: { phone_number: phoneNumber },
    });
  },
  recordManualPayment(orderId, { mpesa_receipt, phone_number, amount_kes }) {
    return request(`/api/orders/${orderId}/record-payment/`, {
      method: "POST",
      body: { mpesa_receipt, phone_number, amount_kes },
    });
  },
  cancel(orderId) {
    return request(`/api/orders/${orderId}/cancel/`, { method: "POST" });
  },
};

export const complaintsAPI = {
  list() {
    return request("/api/complaints/");
  },
  create(payload) {
    return request("/api/complaints/", { method: "POST", body: payload });
  },
  updateStatus(complaintId, status) {
    return request(`/api/complaints/${complaintId}/`, {
      method: "PATCH",
      body: { status },
    });
  },
};

export const chatbotAPI = {
  ask(message) {
    return request("/api/chatbot/", {
      method: "POST",
      body: { message },
    });
  },
};

export const adminAPI = {
  overview() {
    return request("/api/admin/overview/");
  },
  async getFreeAssistants() {
    const data = await request("/api/admin/overview/");
    if (Array.isArray(data?.free_assistants)) {
      return data.free_assistants;
    }
    const approved = Array.isArray(data?.approved_assistants) ? data.approved_assistants : [];
    return approved.filter((a) => a.is_free !== false && (a.active_tasks_count ?? 0) === 0);
  },
  approveAssistant(userId, isApproved = true) {
    return request(`/api/admin/users/${userId}/approve/`, {
      method: "POST",
      body: { is_approved: isApproved },
    });
  },
  reviewSignin(userId, action) {
    return request(`/api/admin/users/${userId}/signin-review/`, {
      method: "POST",
      body: { action },
    });
  },
  assignOrderToAssistant(orderId, assistantId, force = false) {
    return request(`/api/admin/orders/${orderId}/assign/`, {
      method: "POST",
      body: { assistant_id: Number(assistantId), force: Boolean(force) },
    });
  },
  quoteOrder(orderId, { amount_kes, commission_amount_kes }) {
    return request(`/api/admin/orders/${orderId}/quote/`, {
      method: "POST",
      body: {
        amount_kes,
        ...(commission_amount_kes !== undefined && commission_amount_kes !== ""
          ? { commission_amount_kes }
          : {}),
      },
    });
  },
  disburseCommission(
    orderId,
    { commission_amount_kes, commission_reference, phone_number, use_b2c }
  ) {
    return request(`/api/admin/orders/${orderId}/disburse-commission/`, {
      method: "POST",
      body: {
        ...(commission_amount_kes !== undefined && commission_amount_kes !== ""
          ? { commission_amount_kes }
          : {}),
        ...(commission_reference ? { commission_reference } : {}),
        ...(phone_number ? { phone_number } : {}),
        ...(use_b2c !== undefined ? { use_b2c } : {}),
      },
    });
  },
};

export default {
  auth: authAPI,
  orders: ordersAPI,
  complaints: complaintsAPI,
  chatbot: chatbotAPI,
  admin: adminAPI,
};