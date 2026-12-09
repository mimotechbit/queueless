import React from "react";
import { Navigate, useLocation } from "react-router-dom";

export default function ProtectedRoute({ children, requireAdmin = false }) {
  const location = useLocation();
  const token = localStorage.getItem("access_token");
  const user = JSON.parse(localStorage.getItem("ql_user") || "null");

  if (!token || !user) {
    return <Navigate to="/login" state={{ from: location }} replace />;
  }

  // Block non-superusers from accessing the Admin Dashboard
  if (requireAdmin && !user.is_superuser && user.role !== "admin") {
    return <Navigate to="/orders" replace />;
  }

  return children;
}