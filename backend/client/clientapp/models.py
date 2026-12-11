from decimal import Decimal
from django.conf import settings
from django.db import models
from django.utils import timezone


class UserProfile(models.Model):
    ROLE_CHOICES = [
        ("client", "Client"),
        ("assistant", "Queue Assistant"),
    ]

    SIGNIN_STATUS_CHOICES = [
        ("pending", "Pending Sign-In Approval"),
        ("approved", "Approved"),
        ("cancelled", "Cancelled"),
    ]

    user = models.OneToOneField(
        settings.AUTH_USER_MODEL,
        on_delete=models.CASCADE,
        related_name="profile",
    )
    role = models.CharField(max_length=20, choices=ROLE_CHOICES, default="client")
    phone_number = models.CharField(max_length=20, unique=True)
    is_approved = models.BooleanField(default=True)
    approved_at = models.DateTimeField(null=True, blank=True)

    # Email OTP & Admin Sign-In Approval fields
    is_email_verified = models.BooleanField(default=False)
    email_otp_code = models.CharField(max_length=6, blank=True, default="")
    email_otp_expires_at = models.DateTimeField(null=True, blank=True)
    signin_status = models.CharField(
        max_length=20,
        choices=SIGNIN_STATUS_CHOICES,
        default="approved",
    )
    signin_reviewed_at = models.DateTimeField(null=True, blank=True)

    last_login_at = models.DateTimeField(null=True, blank=True)
    is_currently_online = models.BooleanField(default=False)
    is_available = models.BooleanField(default=True)
    current_lat = models.FloatField(null=True, blank=True)
    current_lng = models.FloatField(null=True, blank=True)

    def save(self, *args, **kwargs):
        update_fields = kwargs.get("update_fields")
        if not self.pk and self.role == "assistant":
            if not update_fields or "is_approved" not in update_fields:
                self.is_approved = False
        super().save(*args, **kwargs)

    def approve(self):
        self.is_approved = True
        self.approved_at = timezone.now()
        self.save(update_fields=["is_approved", "approved_at"])

    def approve_signin(self):
        self.signin_status = "approved"
        self.signin_reviewed_at = timezone.now()
        self.save(update_fields=["signin_status", "signin_reviewed_at"])

    def cancel_signin(self):
        self.signin_status = "cancelled"
        self.signin_reviewed_at = timezone.now()
        self.is_currently_online = False
        self.save(
            update_fields=["signin_status", "signin_reviewed_at", "is_currently_online"]
        )

    def mark_logged_in(self):
        self.last_login_at = timezone.now()
        self.is_currently_online = True
        self.save(update_fields=["last_login_at", "is_currently_online"])

    def mark_logged_out(self):
        self.is_currently_online = False
        self.save(update_fields=["is_currently_online"])

    def update_location(self, lat, lng):
        self.current_lat = lat
        self.current_lng = lng
        self.save(update_fields=["current_lat", "current_lng"])

    def __str__(self):
        status = "Approved" if self.is_approved else "Pending"
        return f"{self.user.username} ({self.role} - {status})"


class QueueOrder(models.Model):
    SERVICE_CHOICES = [
        ("queue_holding", "Queue Holding"),
        ("document_run", "Document Submission / Collection"),
        ("business_errand", "Business Errand Package"),
    ]

    STATUS_CHOICES = [
        ("pending_quote", "Pending Admin Quote"),
        ("awaiting_payment", "Awaiting Payment"),
        ("paid", "Paid"),
        ("assigned", "Assigned"),
        ("en_route", "En Route"),
        ("in_progress", "In Progress"),
        ("in_queue", "In Queue"),
        ("completed", "Completed"),
        ("cancelled", "Cancelled"),
    ]

    PAYMENT_METHOD_CHOICES = [
        ("mpesa_stk", "M-Pesa STK Push"),
        ("mpesa_manual", "M-Pesa Till / Paybill / Code"),
        ("admin_recorded", "Recorded by Admin"),
    ]

    COMMISSION_STATUS_CHOICES = [
        ("unpaid", "Unpaid"),
        ("paid", "Paid"),
    ]

    client = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.CASCADE,
        related_name="client_orders",
    )
    assistant = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="assistant_orders",
    )
    service_type = models.CharField(
        max_length=32,
        choices=SERVICE_CHOICES,
        default="queue_holding",
    )
    location_or_office = models.CharField(max_length=200)
    amount_kes = models.DecimalField(
        max_digits=10,
        decimal_places=2,
        default=Decimal("0.00"),
    )
    status = models.CharField(
        max_length=24,
        choices=STATUS_CHOICES,
        default="pending_quote",
    )
    current_stage = models.CharField(max_length=120, blank=True, default="")
    eta_minutes = models.PositiveIntegerField(null=True, blank=True)
    lat = models.FloatField(null=True, blank=True)
    lng = models.FloatField(null=True, blank=True)
    client_comment = models.TextField(blank=True)
    comment_updated_at = models.DateTimeField(null=True, blank=True)

    # Quote & Client Payment fields
    quoted_at = models.DateTimeField(null=True, blank=True)
    mpesa_phone = models.CharField(max_length=20, blank=True, default="")
    mpesa_receipt = models.CharField(max_length=64, blank=True, default="")
    payment_method = models.CharField(
        max_length=24,
        choices=PAYMENT_METHOD_CHOICES,
        blank=True,
        default="",
    )
    paid_at = models.DateTimeField(null=True, blank=True)

    # Daraja STK Push tracking fields
    stk_merchant_request_id = models.CharField(max_length=100, blank=True, default="")
    stk_checkout_request_id = models.CharField(
        max_length=100, blank=True, default="", db_index=True
    )

    # Assistant Commission Disbursement & Daraja B2C tracking fields
    commission_amount_kes = models.DecimalField(
        max_digits=10,
        decimal_places=2,
        default=Decimal("0.00"),
    )
    commission_status = models.CharField(
        max_length=16,
        choices=COMMISSION_STATUS_CHOICES,
        default="unpaid",
    )
    commission_reference = models.CharField(max_length=64, blank=True, default="")
    commission_paid_at = models.DateTimeField(null=True, blank=True)
    b2c_conversation_id = models.CharField(
        max_length=100, blank=True, default="", db_index=True
    )
    b2c_originator_conversation_id = models.CharField(
        max_length=100, blank=True, default=""
    )

    assigned_at = models.DateTimeField(null=True, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ["-created_at"]

    def __str__(self):
        return f"Order #{self.id} - {self.location_or_office} ({self.status})"


class PaymentLedgerEntry(models.Model):
    DIRECTION_CHOICES = [
        ("client_payment", "Client Payment Received"),
        ("assistant_commission", "Assistant Commission Disbursed"),
    ]

    order = models.ForeignKey(
        QueueOrder,
        on_delete=models.CASCADE,
        related_name="ledger_entries",
    )
    user = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="payment_ledger_entries",
    )
    direction = models.CharField(max_length=24, choices=DIRECTION_CHOICES)
    phone_number = models.CharField(max_length=20, blank=True, default="")
    amount_kes = models.DecimalField(max_digits=10, decimal_places=2)
    mpesa_receipt = models.CharField(max_length=64, blank=True, default="")
    notes = models.CharField(max_length=200, blank=True, default="")
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["-created_at"]

    def __str__(self):
        return f"{self.direction} - Order #{self.order_id} - KES {self.amount_kes}"


class Complaint(models.Model):
    STATUS_CHOICES = [
        ("open", "Open"),
        ("reviewing", "Reviewing"),
        ("resolved", "Resolved"),
    ]

    client = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.CASCADE,
        related_name="complaints",
    )
    order = models.ForeignKey(
        QueueOrder,
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="complaints",
    )
    subject = models.CharField(max_length=160)
    message = models.TextField()
    status = models.CharField(max_length=20, choices=STATUS_CHOICES, default="open")
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ["-created_at"]

    def __str__(self):
        return f"Complaint #{self.id}: {self.subject} ({self.status})"