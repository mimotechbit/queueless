from django.contrib import admin
from django.urls import include, path
from payments import views

urlpatterns = [
    path("admin/", admin.site.urls),

    # M-Pesa URLs (root + /api/mpesa/ + order-specific STK push)
    path("pay/", views.mpesa_payment, name="mpesa_payment"),
    path("callback/", views.mpesa_callback, name="mpesa_callback"),
    path("api/mpesa/pay/", views.mpesa_payment, name="api_mpesa_payment"),
    path("api/mpesa/callback/", views.mpesa_callback, name="api_mpesa_callback"),
    path(
        "api/orders/<int:order_id>/mpesa-stk/",
        views.mpesa_payment,
        name="order_mpesa_stk",
    ),

    # Uncomment and adjust if your clientapp has its own urls.py:
    # path("api/", include("clientapp.urls")),
]