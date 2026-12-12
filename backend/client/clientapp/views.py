from datetime import timedelta
from decimal import Decimal, InvalidOperation
import json
import os
import random
import re
import threading
import base64
from urllib import error as url_error
from urllib import request as url_request

from django.conf import settings
from django.contrib.auth import get_user_model
from django.core.mail import send_mail
from django.db.models import Q
from django.utils import timezone
from rest_framework import generics, status
from rest_framework.permissions import AllowAny, IsAuthenticated
from rest_framework.response import Response
from rest_framework.views import APIView
from rest_framework_simplejwt.views import TokenObtainPairView

from .models import Complaint, PaymentLedgerEntry, QueueOrder, UserProfile
from .serializers import (
    ComplaintSerializer,
    PaymentLedgerEntrySerializer,
    QueueLessTokenObtainPairSerializer,
    QueueOrderSerializer,
    RegisterSerializer,
)
from .whatsapp import send_order_to_company_whatsapp

User = get_user_model()

ACTIVE_ORDER_STATUSES = ("assigned", "in_progress", "en_route", "in_queue")


def _cfg(name: str, default: str = "") -> str:
    val = getattr(settings, name, None)
    if val is not None and str(val).strip() != "":
        return str(val).strip()
    return os.getenv(name, default).strip()


def _daraja_base_url() -> str:
    env = _cfg("MPESA_ENV", "sandbox").lower()
    if env in ("prod", "production", "live"):
        return "https://api.safaricom.co.ke"
    return "https://sandbox.safaricom.co.ke"


def is_superuser_or_admin(user) -> bool:
    return bool(user and user.is_authenticated and user.is_superuser)


def _model_has_field(instance, field_name: str) -> bool:
    return any(
        f.name == field_name and not f.many_to_many
        for f in instance._meta.get_fields()
    )


def normalize_ke_phone(raw_phone: str) -> str:
    digits = re.sub(r"\D", "", raw_phone or "")
    if digits.startswith("0") and len(digits) == 10:
        return f"254{digits[1:]}"
    if digits.startswith("254") and len(digits) == 12:
        return digits
    if len(digits) == 9 and digits[0] in ("1", "7"):
        return f"254{digits}"
    return digits


def _parse_decimal(value, field_name="amount_kes"):
    try:
        dec = Decimal(str(value).strip())
    except (InvalidOperation, TypeError, ValueError):
        return None, Response(
            {field_name: "Enter a valid numeric amount in KES."},
            status=status.HTTP_400_BAD_REQUEST,
        )
    if dec <= Decimal("0.00"):
        return None, Response(
            {field_name: "Amount must be greater than KES 0."},
            status=status.HTTP_400_BAD_REQUEST,
        )
    return dec.quantize(Decimal("0.01")), None


def _record_ledger_entry(
    order, user, direction, amount_kes, phone_number="", mpesa_receipt="", notes=""
):
    if not _model_has_field(order, "pk") or not order.pk:
        return
    PaymentLedgerEntry.objects.create(
        order=order,
        user=user,
        direction=direction,
        phone_number=phone_number or "",
        amount_kes=amount_kes,
        mpesa_receipt=mpesa_receipt or "",
        notes=notes or "",
    )


def _send_otp_email_async(recipient: str, from_email: str, username: str, otp_code: str):
    try:
        send_mail(
            subject="QueueLess Kenya — Your Email Verification OTP",
            message=(
                f"Hello {username},\n\n"
                f"Your QueueLess Kenya verification code is: {otp_code}\n"
                f"It expires in 10 minutes.\n\n"
                f"If you did not request this code, please ignore this email."
            ),
            from_email=from_email,
            recipient_list=[recipient],
            fail_silently=True,
        )
    except Exception:
        pass


def _issue_and_send_email_otp(user, profile: UserProfile):
    otp_code = f"{random.randint(0, 999999):06d}"
    expires_at = timezone.now() + timedelta(minutes=10)
    update_fields = []
    if _model_has_field(profile, "email_otp_code"):
        profile.email_otp_code = otp_code
        update_fields.append("email_otp_code")
    if _model_has_field(profile, "email_otp_expires_at"):
        profile.email_otp_expires_at = expires_at
        update_fields.append("email_otp_expires_at")
    if update_fields:
        profile.save(update_fields=update_fields)

    recipient = (user.email or "").strip()
    if recipient:
        from_email = _cfg("DEFAULT_FROM_EMAIL", "no-reply@queueless.co.ke")
        threading.Thread(
            target=_send_otp_email_async,
            args=(recipient, from_email, user.username, otp_code),
            daemon=True,
        ).start()
    return otp_code, expires_at


def _get_daraja_access_token(consumer_key: str, consumer_secret: str):
    auth_bytes = f"{consumer_key}:{consumer_secret}".encode("utf-8")
    encoded_auth = base64.b64encode(auth_bytes).decode("utf-8")
    url = f"{_daraja_base_url()}/oauth/v1/generate?grant_type=client_credentials"
    req = url_request.Request(
        url,
        headers={"Authorization": f"Basic {encoded_auth}"},
        method="GET",
    )
    try:
        with url_request.urlopen(req, timeout=20) as resp:
            payload = json.loads(resp.read().decode("utf-8"))
            token = payload.get("access_token")
            if not token:
                return None, "Daraja OAuth did not return an access_token."
            return token, None
    except url_error.HTTPError as exc:
        body = exc.read().decode("utf-8", errors="ignore")
        return None, f"Daraja OAuth HTTP {exc.code}: {body}"
    except Exception as exc:
        return None, f"Daraja OAuth error: {exc}"


def _post_daraja_json(endpoint_path: str, access_token: str, payload: dict):
    url = f"{_daraja_base_url()}{endpoint_path}"
    data = json.dumps(payload).encode("utf-8")
    req = url_request.Request(
        url,
        data=data,
        headers={
            "Authorization": f"Bearer {access_token}",
            "Content-Type": "application/json",
        },
        method="POST",
    )
    try:
        with url_request.urlopen(req, timeout=25) as resp:
            return json.loads(resp.read().decode("utf-8")), None
    except url_error.HTTPError as exc:
        body = exc.read().decode("utf-8", errors="ignore")
        return None, f"Daraja API HTTP {exc.code}: {body}"
    except Exception as exc:
        return None, f"Daraja API request failed: {exc}"


def _get_order_tracking_payload(order: QueueOrder, request=None) -> dict:
    serialized = QueueOrderSerializer(order, context={"request": request}).data
    stage_map = {
        "pending_quote": "Waiting for admin price quote",
        "awaiting_payment": "Awaiting M-Pesa confirmation",
        "paid": "Paid — waiting for free assistant",
        "assigned": "Assigned to assistant",
        "en_route": "Assistant heading to location",
        "in_progress": "Assistant working on errand",
        "in_queue": "Assistant standing in queue",
        "completed": "Errand completed",
        "cancelled": "Order cancelled",
    }
    eta_map = {
        "pending_quote": None,
        "awaiting_payment": None,
        "paid": 25,
        "assigned": 20,
        "en_route": 12,
        "in_progress": 10,
        "in_queue": 15,
        "completed": 0,
        "cancelled": None,
    }
    raw_eta = (
        getattr(order, "eta_minutes", None)
        if _model_has_field(order, "eta_minutes")
        else None
    )
    updated_stamp = (
        order.updated_at
        if _model_has_field(order, "updated_at")
        else order.created_at
    )
    return {
        "order_id": order.id,
        "service_type": order.service_type,
        "location_or_office": order.location_or_office,
        "status": order.status,
        "current_stage": serialized.get("current_stage")
        or stage_map.get(order.status, order.status),
        "eta_minutes": raw_eta if raw_eta is not None else eta_map.get(order.status),
        "lat": serialized.get("lat"),
        "lng": serialized.get("lng"),
        "client": order.client_id,
        "client_username": serialized.get("client_username"),
        "client_phone": serialized.get("client_phone"),
        "assistant": order.assistant_id,
        "assistant_username": serialized.get("assistant_username"),
        "assistant_phone": serialized.get("assistant_phone"),
        "updated_at": updated_stamp,
        "order": serialized,
    }


class RegisterView(APIView):
    permission_classes = [AllowAny]

    def post(self, request):
        serializer = RegisterSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        user = serializer.save()

        profile, _ = UserProfile.objects.get_or_create(
            user=user,
            defaults={
                "phone_number": (request.data.get("phone_number") or f"user-{user.pk}"),
                "role": request.data.get("role") or "client",
                "is_approved": not (request.data.get("role") == "assistant"),
            },
        )
        if _model_has_field(profile, "is_email_verified"):
            profile.is_email_verified = False
            profile.save(update_fields=["is_email_verified"])
        if user.email:
            _issue_and_send_email_otp(user, profile)

        return Response(
            {
                "message": "Account created. Check your email for the 6-digit verification OTP.",
                "id": user.id,
                "username": user.username,
                "email": user.email,
                "role": profile.role,
                "is_superuser": user.is_superuser,
                "requires_email_otp": bool(user.email),
            },
            status=status.HTTP_201_CREATED,
        )


class SendEmailOTPView(APIView):
    permission_classes = [AllowAny]

    def post(self, request):
        identifier = (
            request.data.get("email") or request.data.get("username") or ""
        ).strip()
        if not identifier:
            return Response(
                {"detail": "Provide your email address or username."},
                status=status.HTTP_400_BAD_REQUEST,
            )
        user = User.objects.filter(
            Q(email__iexact=identifier) | Q(username__iexact=identifier)
        ).first()
        if not user:
            return Response(
                {"detail": "No account found with that email or username."},
                status=status.HTTP_404_NOT_FOUND,
            )
        profile, _ = UserProfile.objects.get_or_create(
            user=user,
            defaults={"phone_number": f"user-{user.pk}", "role": "client"},
        )
        otp_code, expires_at = _issue_and_send_email_otp(user, profile)
        payload = {
            "message": "Verification OTP sent to your email.",
            "expires_at": expires_at,
        }
        if settings.DEBUG and not user.email:
            payload["debug_otp"] = otp_code
        return Response(payload, status=status.HTTP_200_OK)


class VerifyEmailOTPView(APIView):
    permission_classes = [AllowAny]

    def post(self, request):
        identifier = (
            request.data.get("email") or request.data.get("username") or ""
        ).strip()
        otp_input = (request.data.get("otp") or request.data.get("code") or "").strip()
        if not identifier or not otp_input:
            return Response(
                {"detail": "Email/username and 6-digit OTP are required."},
                status=status.HTTP_400_BAD_REQUEST,
            )
        user = User.objects.filter(
            Q(email__iexact=identifier) | Q(username__iexact=identifier)
        ).first()
        if not user:
            return Response(
                {"detail": "Account not found."},
                status=status.HTTP_404_NOT_FOUND,
            )
        profile = getattr(user, "profile", None)
        if not profile:
            return Response(
                {"detail": "User profile not found."},
                status=status.HTTP_404_NOT_FOUND,
            )

        stored_code = getattr(profile, "email_otp_code", "")
        expires_at = getattr(profile, "email_otp_expires_at", None)
        if not stored_code or otp_input != stored_code:
            return Response(
                {"detail": "Invalid OTP code."},
                status=status.HTTP_400_BAD_REQUEST,
            )
        if expires_at and timezone.now() > expires_at:
            return Response(
                {"detail": "OTP code has expired. Request a new code."},
                status=status.HTTP_400_BAD_REQUEST,
            )

        update_fields = []
        if _model_has_field(profile, "is_email_verified"):
            profile.is_email_verified = True
            update_fields.append("is_email_verified")
        if _model_has_field(profile, "email_otp_code"):
            profile.email_otp_code = ""
            update_fields.append("email_otp_code")
        if _model_has_field(profile, "email_otp_expires_at"):
            profile.email_otp_expires_at = None
            update_fields.append("email_otp_expires_at")
        if update_fields:
            profile.save(update_fields=update_fields)

        return Response(
            {
                "message": "Email verified successfully. You can now sign in.",
                "is_email_verified": True,
            },
            status=status.HTTP_200_OK,
        )


class LoginView(TokenObtainPairView):
    permission_classes = [AllowAny]
    serializer_class = QueueLessTokenObtainPairSerializer

    def post(self, request, *args, **kwargs):
        username_or_email = (request.data.get("username") or "").strip()
        target_user = None
        if username_or_email:
            target_user = User.objects.filter(
                Q(username__iexact=username_or_email)
                | Q(email__iexact=username_or_email)
            ).first()
        if target_user and not target_user.is_superuser:
            profile = getattr(target_user, "profile", None)
            signin_status = getattr(profile, "signin_status", "approved")
            if signin_status == "cancelled":
                return Response(
                    {
                        "detail": "Your sign-in access has been cancelled by an administrator."
                    },
                    status=status.HTTP_403_FORBIDDEN,
                )

        response = super().post(request, *args, **kwargs)
        if (
            response.status_code == 200
            and target_user
            and not target_user.is_superuser
        ):
            profile = getattr(target_user, "profile", None)
            require_otp = _cfg("REQUIRE_EMAIL_OTP", "false").lower() in (
                "1",
                "true",
                "yes",
            )
            if (
                require_otp
                and profile
                and _model_has_field(profile, "is_email_verified")
                and target_user.email
                and not profile.is_email_verified
            ):
                _issue_and_send_email_otp(target_user, profile)
                return Response(
                    {
                        "requires_email_otp": True,
                        "email": target_user.email,
                        "username": target_user.username,
                        "detail": "Email OTP verification required before completing sign-in.",
                    },
                    status=status.HTTP_202_ACCEPTED,
                )
        return response


class LogoutView(APIView):
    permission_classes = [IsAuthenticated]

    def post(self, request):
        if hasattr(request.user, "profile") and hasattr(
            request.user.profile, "mark_logged_out"
        ):
            request.user.profile.mark_logged_out()
        return Response({"detail": "Logged out."}, status=status.HTTP_200_OK)


class CurrentUserView(APIView):
    permission_classes = [IsAuthenticated]

    def get(self, request):
        profile = getattr(request.user, "profile", None)
        resolved_role = (
            "admin"
            if request.user.is_superuser
            else (profile.role if profile else "client")
        )
        return Response(
            {
                "id": request.user.id,
                "username": request.user.username,
                "email": request.user.email,
                "role": resolved_role,
                "phone_number": profile.phone_number if profile else "",
                "is_approved": profile.is_approved if profile else True,
                "is_email_verified": getattr(profile, "is_email_verified", True),
                "signin_status": getattr(profile, "signin_status", "approved"),
                "last_login_at": getattr(profile, "last_login_at", None),
                "is_currently_online": getattr(profile, "is_currently_online", False),
                "is_staff": request.user.is_staff,
                "is_superuser": request.user.is_superuser,
            }
        )


class OrderListCreateView(generics.ListCreateAPIView):
    permission_classes = [IsAuthenticated]
    serializer_class = QueueOrderSerializer

    def get_serializer_context(self):
        ctx = super().get_serializer_context()
        ctx["request"] = self.request
        return ctx

    def get_queryset(self):
        user = self.request.user
        if is_superuser_or_admin(user):
            return QueueOrder.objects.select_related("client", "assistant").all()
        profile = getattr(user, "profile", None)
        if profile and profile.role == "assistant":
            return QueueOrder.objects.select_related("client", "assistant").filter(
                Q(assistant__isnull=True) | Q(assistant=user)
            )
        return QueueOrder.objects.select_related("client", "assistant").filter(
            client=user
        )

    def perform_create(self, serializer):
        initial_status = (
            "pending_quote"
            if _model_has_field(serializer.Meta.model, "quoted_at")
            else "awaiting_payment"
        )
        order = serializer.save(client=self.request.user, status=initial_status)
        try:
            send_order_to_company_whatsapp(order)
        except Exception:
            pass


class OrderTrackingView(APIView):
    """Live tracking read for clients, assigned assistants, and superusers; GPS/stage update for assistants/admins."""

    permission_classes = [IsAuthenticated]

    def _get_authorized_order(self, request, pk):
        order = (
            QueueOrder.objects.select_related("client", "assistant")
            .filter(pk=pk)
            .first()
        )
        if not order:
            return None, Response(
                {"detail": "Order not found."}, status=status.HTTP_404_NOT_FOUND
            )

        user = request.user
        is_owner = order.client_id == user.id
        is_assigned_assistant = order.assistant_id == user.id
        if not (is_owner or is_assigned_assistant or is_superuser_or_admin(user)):
            return None, Response(
                {"detail": "Permission denied."}, status=status.HTTP_403_FORBIDDEN
            )
        return order, None

    def get(self, request, pk):
        order, err = self._get_authorized_order(request, pk)
        if err:
            return err
        return Response(
            _get_order_tracking_payload(order, request=request),
            status=status.HTTP_200_OK,
        )

    def post(self, request, pk):
        order, err = self._get_authorized_order(request, pk)
        if err:
            return err
        if order.assistant_id != request.user.id and not is_superuser_or_admin(
            request.user
        ):
            return Response(
                {
                    "detail": "Only the assigned assistant or a superuser can update live tracking."
                },
                status=status.HTTP_403_FORBIDDEN,
            )

        lat = request.data.get("lat")
        lng = request.data.get("lng")
        eta_minutes = request.data.get("eta_minutes")
        new_status = request.data.get("status")
        current_stage = request.data.get("current_stage")

        order_update_fields = (
            ["updated_at"] if _model_has_field(order, "updated_at") else []
        )
        profile_update_fields = []
        profile = (
            getattr(order.assistant, "profile", None) if order.assistant else None
        )

        if lat is not None:
            lat_val = float(lat)
            if _model_has_field(order, "lat"):
                order.lat = lat_val
                order_update_fields.append("lat")
            if profile and _model_has_field(profile, "current_lat"):
                profile.current_lat = lat_val
                profile_update_fields.append("current_lat")

        if lng is not None:
            lng_val = float(lng)
            if _model_has_field(order, "lng"):
                order.lng = lng_val
                order_update_fields.append("lng")
            if profile and _model_has_field(profile, "current_lng"):
                profile.current_lng = lng_val
                profile_update_fields.append("current_lng")

        if eta_minutes is not None and _model_has_field(order, "eta_minutes"):
            order.eta_minutes = int(eta_minutes)
            order_update_fields.append("eta_minutes")

        if current_stage and _model_has_field(order, "current_stage"):
            order.current_stage = str(current_stage).strip()
            order_update_fields.append("current_stage")

        valid_statuses = {
            "assigned",
            "en_route",
            "in_progress",
            "in_queue",
            "completed",
        }
        if new_status in valid_statuses:
            order.status = new_status
            order_update_fields.append("status")

        if order_update_fields:
            order.save(update_fields=order_update_fields)
        else:
            order.save()

        if profile and profile_update_fields:
            profile.save(update_fields=profile_update_fields)

        return Response(
            _get_order_tracking_payload(order, request=request),
            status=status.HTTP_200_OK,
        )


class OrderCommentView(APIView):
    permission_classes = [IsAuthenticated]

    def post(self, request, pk):
        order = QueueOrder.objects.filter(pk=pk, client=request.user).first()
        if not order:
            return Response(
                {"detail": "Order not found."}, status=status.HTTP_404_NOT_FOUND
            )
        comment = (request.data.get("client_comment") or "").strip()
        if not comment:
            return Response(
                {"client_comment": "Comment cannot be empty."},
                status=status.HTTP_400_BAD_REQUEST,
            )
        order.client_comment = comment
        order.comment_updated_at = timezone.now()
        update_fields = ["client_comment", "comment_updated_at"]
        if _model_has_field(order, "updated_at"):
            update_fields.append("updated_at")
        order.save(update_fields=update_fields)
        return Response(
            QueueOrderSerializer(order, context={"request": request}).data,
            status=status.HTTP_200_OK,
        )


class OrderAcceptView(APIView):
    permission_classes = [IsAuthenticated]

    def post(self, request, pk):
        profile = getattr(request.user, "profile", None)
        if not profile or profile.role != "assistant" or not profile.is_approved:
            return Response(
                {"detail": "Only approved assistants can accept errands."},
                status=status.HTTP_403_FORBIDDEN,
            )

        has_active_task = QueueOrder.objects.filter(
            assistant=request.user, status__in=ACTIVE_ORDER_STATUSES
        ).exists()
        if has_active_task:
            return Response(
                {
                    "detail": "Complete your active errand before accepting another one."
                },
                status=status.HTTP_400_BAD_REQUEST,
            )

        order = QueueOrder.objects.filter(pk=pk, assistant__isnull=True).first()
        if not order:
            return Response(
                {"detail": "Order is unavailable or already assigned."},
                status=status.HTTP_400_BAD_REQUEST,
            )
        if order.status == "pending_quote" or order.amount_kes <= Decimal("0.00"):
            return Response(
                {
                    "detail": "Admin must quote and accept this request before an assistant takes it."
                },
                status=status.HTTP_400_BAD_REQUEST,
            )

        order.assistant = request.user
        if _model_has_field(order, "assigned_at") and not order.assigned_at:
            order.assigned_at = timezone.now()
        if order.status in ("paid", "awaiting_payment"):
            order.status = "in_progress"
        update_fields = ["assistant", "status"]
        if _model_has_field(order, "assigned_at"):
            update_fields.append("assigned_at")
        if _model_has_field(order, "updated_at"):
            update_fields.append("updated_at")
        order.save(update_fields=update_fields)
        return Response(
            QueueOrderSerializer(order, context={"request": request}).data,
            status=status.HTTP_200_OK,
        )


class OrderCompleteView(APIView):
    permission_classes = [IsAuthenticated]

    def post(self, request, pk):
        order = QueueOrder.objects.filter(pk=pk, assistant=request.user).first()
        if not order:
            return Response(
                {"detail": "Assigned order not found."},
                status=status.HTTP_404_NOT_FOUND,
            )
        order.status = "completed"
        update_fields = ["status"]
        if _model_has_field(order, "updated_at"):
            update_fields.append("updated_at")
        order.save(update_fields=update_fields)
        return Response(
            QueueOrderSerializer(order, context={"request": request}).data,
            status=status.HTTP_200_OK,
        )


class OrderMarkPaidView(APIView):
    permission_classes = [IsAuthenticated]

    def post(self, request, pk):
        order = QueueOrder.objects.filter(pk=pk).first()
        if not order:
            return Response(
                {"detail": "Order not found."}, status=status.HTTP_404_NOT_FOUND
            )
        if (
            not is_superuser_or_admin(request.user)
            and order.client_id != request.user.id
        ):
            return Response(
                {"detail": "Permission denied."}, status=status.HTTP_403_FORBIDDEN
            )

        receipt = (request.data.get("mpesa_receipt") or "").strip().upper()
        phone_254 = normalize_ke_phone(request.data.get("phone_number") or "")
        already_paid = order.status == "paid" and bool(order.paid_at)

        order.status = "paid"
        order.paid_at = order.paid_at or timezone.now()
        update_fields = ["status", "paid_at"]
        if _model_has_field(order, "payment_method"):
            order.payment_method = (
                "admin_recorded"
                if is_superuser_or_admin(request.user)
                else "mpesa_manual"
            )
            update_fields.append("payment_method")
        if receipt and _model_has_field(order, "mpesa_receipt"):
            order.mpesa_receipt = receipt
            update_fields.append("mpesa_receipt")
        if phone_254 and _model_has_field(order, "mpesa_phone"):
            order.mpesa_phone = f"+{phone_254}"
            update_fields.append("mpesa_phone")
        if _model_has_field(order, "updated_at"):
            update_fields.append("updated_at")
        order.save(update_fields=update_fields)

        if not already_paid:
            _record_ledger_entry(
                order=order,
                user=order.client,
                direction="client_payment",
                amount_kes=order.amount_kes,
                phone_number=f"+{phone_254}" if phone_254 else "",
                mpesa_receipt=receipt,
                notes="Marked paid",
            )

        return Response(
            QueueOrderSerializer(order, context={"request": request}).data,
            status=status.HTTP_200_OK,
        )


class OrderMpesaStkPushView(APIView):
    permission_classes = [IsAuthenticated]

    def post(self, request, pk):
        order = QueueOrder.objects.filter(pk=pk).first()
        if not order:
            return Response(
                {"detail": "Order not found."}, status=status.HTTP_404_NOT_FOUND
            )
        if (
            not is_superuser_or_admin(request.user)
            and order.client_id != request.user.id
        ):
            return Response(
                {"detail": "Permission denied."}, status=status.HTTP_403_FORBIDDEN
            )
        if order.status == "pending_quote" or order.amount_kes <= Decimal("0.00"):
            return Response(
                {
                    "detail": "Wait for the admin to accept your request and set the KES quote before paying."
                },
                status=status.HTTP_400_BAD_REQUEST,
            )

        profile = getattr(request.user, "profile", None)
        phone_input = request.data.get("phone_number") or (
            profile.phone_number if profile else ""
        )
        phone_254 = normalize_ke_phone(phone_input)
        if len(phone_254) != 12 or not phone_254.startswith("254"):
            return Response(
                {
                    "phone_number": "Enter a valid Kenyan M-Pesa number (e.g. 0712345678)."
                },
                status=status.HTTP_400_BAD_REQUEST,
            )

        consumer_key = _cfg("MPESA_CONSUMER_KEY")
        consumer_secret = _cfg("MPESA_CONSUMER_SECRET")
        shortcode = _cfg("MPESA_SHORTCODE")
        passkey = _cfg("MPESA_PASSKEY")
        callback_url = _cfg("MPESA_STK_CALLBACK_URL")

        if consumer_key and consumer_secret and shortcode and passkey and callback_url:
            token, token_err = _get_daraja_access_token(
                consumer_key, consumer_secret
            )
            if token_err:
                return Response(
                    {"detail": token_err},
                    status=status.HTTP_502_BAD_GATEWAY,
                )

            timestamp = timezone.now().strftime("%Y%m%d%H%M%S")
            password_raw = f"{shortcode}{passkey}{timestamp}".encode("utf-8")
            password_b64 = base64.b64encode(password_raw).decode("utf-8")
            stk_amount = max(
                1, int(Decimal(str(order.amount_kes)).quantize(Decimal("1")))
            )

            stk_payload = {
                "BusinessShortCode": shortcode,
                "Password": password_b64,
                "Timestamp": timestamp,
                "TransactionType": _cfg(
                    "MPESA_STK_TRANSACTION_TYPE", "CustomerPayBillOnline"
                ),
                "Amount": stk_amount,
                "PartyA": phone_254,
                "PartyB": _cfg("MPESA_STK_PARTY_B", shortcode),
                "PhoneNumber": phone_254,
                "CallBackURL": callback_url,
                "AccountReference": f"QL-{order.id}",
                "TransactionDesc": f"QueueLess Order #{order.id}",
            }
            daraja_res, stk_err = _post_daraja_json(
                "/mpesa/stkpush/v1/processrequest", token, stk_payload
            )
            if stk_err:
                return Response(
                    {"detail": stk_err},
                    status=status.HTTP_502_BAD_GATEWAY,
                )

            merchant_req_id = daraja_res.get("MerchantRequestID", "")
            checkout_req_id = daraja_res.get("CheckoutRequestID", "")

            order_updates = []
            if _model_has_field(order, "mpesa_phone"):
                order.mpesa_phone = f"+{phone_254}"
                order_updates.append("mpesa_phone")
            if _model_has_field(order, "payment_method"):
                order.payment_method = "mpesa_stk"
                order_updates.append("payment_method")
            if merchant_req_id and _model_has_field(
                order, "stk_merchant_request_id"
            ):
                order.stk_merchant_request_id = merchant_req_id
                order_updates.append("stk_merchant_request_id")
            if checkout_req_id and _model_has_field(
                order, "stk_checkout_request_id"
            ):
                order.stk_checkout_request_id = checkout_req_id
                order_updates.append("stk_checkout_request_id")
            if _model_has_field(order, "updated_at"):
                order_updates.append("updated_at")
            if order_updates:
                order.save(update_fields=order_updates)

            return Response(
                {
                    "message": "STK Push prompt sent to phone.",
                    "merchant_request_id": merchant_req_id,
                    "checkout_request_id": checkout_req_id,
                    "order": QueueOrderSerializer(
                        order, context={"request": request}
                    ).data,
                },
                status=status.HTTP_200_OK,
            )

        return Response(
            {
                "detail": "M-Pesa STK Push is not configured on the server yet. Use manual M-Pesa confirmation or configure MPESA_* environment variables."
            },
            status=status.HTTP_503_SERVICE_UNAVAILABLE,
        )