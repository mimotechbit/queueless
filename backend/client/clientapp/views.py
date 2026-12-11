from datetime import timedelta
from decimal import Decimal, InvalidOperation
import json
import os
import re
from urllib import error as url_error
from urllib import request as url_request
import base64
import random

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
        send_mail(
            subject="QueueLess Kenya — Your Email Verification OTP",
            message=(
                f"Hello {user.username},\n\n"
                f"Your QueueLess Kenya verification code is: {otp_code}\n"
                f"It expires in 10 minutes.\n\n"
                f"If you did not request this code, please ignore this email."
            ),
            from_email=from_email,
            recipient_list=[recipient],
            fail_silently=False,
        )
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
        if hasattr(request.user, "profile"):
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
                "last_login_at": profile.last_login_at if profile else None,
                "is_currently_online": profile.is_currently_online if profile else False,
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
        send_order_to_company_whatsapp(order)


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

        # Real Daraja STK Push when credentials & callback URL are configured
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
            stk_amount = max(1, int(Decimal(str(order.amount_kes)).quantize(Decimal("1"))))

            stk_payload = {
                "BusinessShortCode": shortcode,
                "Password": password_b64,
                "Timestamp": timestamp,
                "TransactionType": _cfg("MPESA_STK_TRANSACTION_TYPE", "CustomerPayBillOnline"),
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
            if merchant_req_id and _model_has_field(order, "stk_merchant_request_id"):
                order.stk_merchant_request_id = merchant_req_id
                order_updates.append("stk_merchant_request_id")
            if checkout_req_id and _model_has_field(order, "stk_checkout_request_id"):
                order.stk_checkout_request_id = checkout_req_id
                order_updates.append("stk_checkout_request_id")
            if _model_has_field(order, "updated_at"):
                order_updates.append("updated_at")
            if order_updates:
                order.save(update_fields=order_updates)

            return Response(
                {
                    "message": daraja_res.get(
                        "CustomerMessage",
                        f"M-Pesa PIN prompt sent to +{phone_254} for Order #{order.id}.",
                    ),
                    "phone_number": f"+{phone_254}",
                    "merchant_request_id": merchant_req_id,
                    "checkout_request_id": checkout_req_id,
                    "pending_callback": True,
                    "order": QueueOrderSerializer(order, context={"request": request}).data,
                },
                status=status.HTTP_200_OK,
            )

        # Fallback / pre-credential simulation path so testing works immediately before Daraja keys are added
        generated_receipt = (
            (request.data.get("mpesa_receipt") or "").strip().upper()
            or f"STK{order.id}{timezone.now().strftime('%H%M%S')}"
        )
        already_paid = order.status == "paid" and bool(order.paid_at)
        order.status = "paid"
        order.paid_at = order.paid_at or timezone.now()
        update_fields = ["status", "paid_at"]
        if _model_has_field(order, "mpesa_phone"):
            order.mpesa_phone = f"+{phone_254}"
            update_fields.append("mpesa_phone")
        if _model_has_field(order, "mpesa_receipt"):
            order.mpesa_receipt = generated_receipt
            update_fields.append("mpesa_receipt")
        if _model_has_field(order, "payment_method"):
            order.payment_method = "mpesa_stk"
            update_fields.append("payment_method")
        if _model_has_field(order, "updated_at"):
            update_fields.append("updated_at")
        order.save(update_fields=update_fields)

        if not already_paid:
            _record_ledger_entry(
                order=order,
                user=order.client,
                direction="client_payment",
                amount_kes=order.amount_kes,
                phone_number=f"+{phone_254}",
                mpesa_receipt=generated_receipt,
                notes="M-Pesa STK Push",
            )

        return Response(
            {
                "message": f"M-Pesa payment of KES {order.amount_kes} confirmed for +{phone_254}.",
                "phone_number": f"+{phone_254}",
                "mpesa_receipt": generated_receipt,
                "order": QueueOrderSerializer(order, context={"request": request}).data,
            },
            status=status.HTTP_200_OK,
        )


class MpesaStkCallbackView(APIView):
    """Receives Safaricom Daraja STK Push callback and settles paid orders + ledger."""

    permission_classes = [AllowAny]

    def post(self, request):
        body = request.data.get("Body") or request.data
        stk_callback = body.get("stkCallback") if isinstance(body, dict) else {}
        if not isinstance(stk_callback, dict):
            return Response({"ResultCode": 0, "ResultDesc": "Accepted"}, status=status.HTTP_200_OK)

        result_code = stk_callback.get("ResultCode")
        checkout_req_id = (stk_callback.get("CheckoutRequestID") or "").strip()

        order = None
        if checkout_req_id:
            order = QueueOrder.objects.filter(stk_checkout_request_id=checkout_req_id).first()

        if not order:
            return Response({"ResultCode": 0, "ResultDesc": "Order not matched"}, status=status.HTTP_200_OK)

        if str(result_code) == "0":
            items = (
                (stk_callback.get("CallbackMetadata") or {}).get("Item") or []
            )
            meta = {}
            for item in items:
                if isinstance(item, dict) and "Name" in item:
                    meta[item["Name"]] = item.get("Value")

            receipt = str(meta.get("MpesaReceiptNumber") or f"STK{order.id}").strip().upper()
            phone_val = str(meta.get("PhoneNumber") or "").strip()
            formatted_phone = (
                f"+{normalize_ke_phone(phone_val)}" if phone_val else order.mpesa_phone
            )
            paid_amt = order.amount_kes
            if meta.get("Amount") is not None:
                try:
                    paid_amt = Decimal(str(meta["Amount"])).quantize(Decimal("0.01"))
                except (InvalidOperation, ValueError):
                    paid_amt = order.amount_kes

            already_paid = order.status == "paid" and bool(order.paid_at)
            order.status = "paid"
            order.paid_at = order.paid_at or timezone.now()
            update_fields = ["status", "paid_at"]
            if _model_has_field(order, "mpesa_receipt"):
                order.mpesa_receipt = receipt
                update_fields.append("mpesa_receipt")
            if formatted_phone and _model_has_field(order, "mpesa_phone"):
                order.mpesa_phone = formatted_phone
                update_fields.append("mpesa_phone")
            if _model_has_field(order, "payment_method"):
                order.payment_method = "mpesa_stk"
                update_fields.append("payment_method")
            if _model_has_field(order, "updated_at"):
                update_fields.append("updated_at")
            order.save(update_fields=update_fields)

            if not already_paid:
                _record_ledger_entry(
                    order=order,
                    user=order.client,
                    direction="client_payment",
                    amount_kes=paid_amt,
                    phone_number=formatted_phone or "",
                    mpesa_receipt=receipt,
                    notes="Daraja STK Push Confirmed",
                )

        return Response({"ResultCode": 0, "ResultDesc": "Callback processed"}, status=status.HTTP_200_OK)


class OrderRecordManualPaymentView(APIView):
    """Allows client or superuser to submit/record an M-Pesa Till/Paybill transaction code."""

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
        if order.status == "pending_quote" and not is_superuser_or_admin(request.user):
            return Response(
                {
                    "detail": "Wait for the admin to set the KES quote before submitting payment."
                },
                status=status.HTTP_400_BAD_REQUEST,
            )

        receipt = (request.data.get("mpesa_receipt") or "").strip().upper()
        if len(receipt) < 6:
            return Response(
                {
                    "mpesa_receipt": "Enter a valid M-Pesa transaction code (e.g. UCD81K9L2P)."
                },
                status=status.HTTP_400_BAD_REQUEST,
            )

        if (
            request.data.get("amount_kes") is not None
            and is_superuser_or_admin(request.user)
        ):
            parsed_amt, amt_err = _parse_decimal(
                request.data.get("amount_kes"), "amount_kes"
            )
            if amt_err:
                return amt_err
            order.amount_kes = parsed_amt

        profile = getattr(request.user, "profile", None)
        phone_input = request.data.get("phone_number") or (
            profile.phone_number if profile else ""
        )
        phone_254 = normalize_ke_phone(phone_input)
        formatted_phone = (
            f"+{phone_254}" if len(phone_254) == 12 else (phone_input or "")
        )

        already_paid = order.status == "paid" and bool(order.paid_at)
        order.status = "paid"
        order.paid_at = order.paid_at or timezone.now()
        update_fields = ["status", "paid_at"]
        if _model_has_field(order, "amount_kes"):
            update_fields.append("amount_kes")
        if _model_has_field(order, "mpesa_receipt"):
            order.mpesa_receipt = receipt
            update_fields.append("mpesa_receipt")
        if formatted_phone and _model_has_field(order, "mpesa_phone"):
            order.mpesa_phone = formatted_phone
            update_fields.append("mpesa_phone")
        if _model_has_field(order, "payment_method"):
            order.payment_method = (
                "admin_recorded"
                if is_superuser_or_admin(request.user)
                else "mpesa_manual"
            )
            update_fields.append("payment_method")
        if _model_has_field(order, "updated_at"):
            update_fields.append("updated_at")
        order.save(update_fields=update_fields)

        if not already_paid:
            _record_ledger_entry(
                order=order,
                user=order.client,
                direction="client_payment",
                amount_kes=order.amount_kes,
                phone_number=formatted_phone,
                mpesa_receipt=receipt,
                notes="Manual M-Pesa code / Admin payment record",
            )

        return Response(
            {
                "message": f"Payment ({receipt}) recorded for Order #{order.id}.",
                "order": QueueOrderSerializer(order, context={"request": request}).data,
            },
            status=status.HTTP_200_OK,
        )


class OrderCancelView(APIView):
    permission_classes = [IsAuthenticated]

    def post(self, request, pk):
        order = QueueOrder.objects.filter(pk=pk, client=request.user).first()
        if not order:
            return Response(
                {"detail": "Order not found."}, status=status.HTTP_404_NOT_FOUND
            )
        if order.status not in ("awaiting_payment", "pending_quote"):
            return Response(
                {
                    "detail": "Only orders pending quote or awaiting payment can be cancelled."
                },
                status=status.HTTP_400_BAD_REQUEST,
            )
        order.status = "cancelled"
        update_fields = ["status"]
        if _model_has_field(order, "updated_at"):
            update_fields.append("updated_at")
        order.save(update_fields=update_fields)
        return Response(
            QueueOrderSerializer(order, context={"request": request}).data,
            status=status.HTTP_200_OK,
        )


class ComplaintListCreateView(generics.ListCreateAPIView):
    permission_classes = [IsAuthenticated]
    serializer_class = ComplaintSerializer

    def get_queryset(self):
        if is_superuser_or_admin(self.request.user):
            return Complaint.objects.select_related("client", "order").all()
        return Complaint.objects.select_related("client", "order").filter(
            client=self.request.user
        )

    def perform_create(self, serializer):
        serializer.save(client=self.request.user)


class ComplaintStatusUpdateView(APIView):
    permission_classes = [IsAuthenticated]

    def patch(self, request, pk):
        if not is_superuser_or_admin(request.user):
            return Response(
                {"detail": "Permission denied."}, status=status.HTTP_403_FORBIDDEN
            )
        complaint = Complaint.objects.filter(pk=pk).first()
        if not complaint:
            return Response(
                {"detail": "Complaint not found."}, status=status.HTTP_404_NOT_FOUND
            )
        new_status = request.data.get("status")
        valid = dict(Complaint.STATUS_CHOICES).keys()
        if new_status not in valid:
            return Response(
                {"status": "Invalid status."}, status=status.HTTP_400_BAD_REQUEST
            )
        complaint.status = new_status
        update_fields = ["status"]
        if _model_has_field(complaint, "updated_at"):
            update_fields.append("updated_at")
        complaint.save(update_fields=update_fields)
        return Response(
            ComplaintSerializer(complaint).data, status=status.HTTP_200_OK
        )


class ChatbotAssistantView(APIView):
    """Provides instant FAQ help and live order status summaries for authenticated users."""

    permission_classes = [IsAuthenticated]

    def post(self, request):
        raw_msg = (request.data.get("message") or "").strip()
        msg = raw_msg.lower()
        user = request.user

        user_orders = QueueOrder.objects.filter(
            Q(client=user) | Q(assistant=user)
        ).order_by("-created_at")[:3]

        if any(k in msg for k in ("track", "status", "order", "where", "eta")):
            if user_orders:
                lines = [
                    f"Order #{o.id} ({o.location_or_office}): status is '{o.status}'"
                    + (
                        f", KES {o.amount_kes}"
                        if o.amount_kes and o.amount_kes > 0
                        else ", awaiting admin quote"
                    )
                    for o in user_orders
                ]
                reply = "Here are your recent orders:\n" + "\n".join(lines)
            else:
                reply = (
                    "You have no orders yet. Go to Request Service to submit an errand or queue request."
                )
        elif any(
            k in msg
            for k in ("price", "cost", "fee", "quote", "how much", "pay", "mpesa", "stk")
        ):
            reply = (
                "After you submit a request, an admin sets your KES quote. Once quoted, you can pay "
                "via M-Pesa STK Push or enter a manual M-Pesa transaction code in Client Orders."
            )
        elif any(k in msg for k in ("assistant", "work", "job", "approve", "commission")):
            reply = (
                "Assistants register with the Assistant role, wait for superuser approval, accept open "
                "tasks, share live GPS/stage updates, and receive commission payouts upon completion."
            )
        else:
            reply = (
                "I can help with price quotes, M-Pesa STK/manual payments, tracking your order status, "
                "or assistant onboarding. You can also tap WhatsApp to chat directly with support."
            )

        return Response({"reply": reply}, status=status.HTTP_200_OK)


class AdminApproveAssistantView(APIView):
    permission_classes = [IsAuthenticated]

    def post(self, request, user_id):
        if not is_superuser_or_admin(request.user):
            return Response(
                {"detail": "Superuser access required."},
                status=status.HTTP_403_FORBIDDEN,
            )

        target_user = User.objects.filter(pk=user_id).first()
        if not target_user:
            return Response(
                {"detail": "User not found."}, status=status.HTTP_404_NOT_FOUND
            )

        profile, _ = UserProfile.objects.get_or_create(
            user=target_user,
            defaults={
                "phone_number": f"pending-{target_user.pk}",
                "role": "assistant",
                "is_approved": False,
            },
        )

        approve_flag = bool(request.data.get("is_approved", True))
        if approve_flag:
            profile.approve()
        else:
            profile.is_approved = False
            profile.save(update_fields=["is_approved"])

        return Response(
            {
                "id": target_user.id,
                "username": target_user.username,
                "role": profile.role,
                "is_approved": profile.is_approved,
                "message": (
                    f"Assistant {target_user.username} approved."
                    if approve_flag
                    else f"Assistant {target_user.username} set to pending."
                ),
            },
            status=status.HTTP_200_OK,
        )


class AdminReviewSigninView(APIView):
    """Superuser approves or cancels a user's sign-in access."""

    permission_classes = [IsAuthenticated]

    def post(self, request, user_id):
        if not is_superuser_or_admin(request.user):
            return Response(
                {"detail": "Superuser access required."},
                status=status.HTTP_403_FORBIDDEN,
            )

        target_user = User.objects.filter(pk=user_id).first()
        if not target_user:
            return Response(
                {"detail": "User not found."}, status=status.HTTP_404_NOT_FOUND
            )

        action = (request.data.get("action") or "").strip().lower()
        if action not in ("approve", "cancel"):
            return Response(
                {"action": "Action must be 'approve' or 'cancel'."},
                status=status.HTTP_400_BAD_REQUEST,
            )

        profile, _ = UserProfile.objects.get_or_create(
            user=target_user,
            defaults={
                "phone_number": f"user-{target_user.pk}",
                "role": "client",
                "is_approved": True,
            },
        )

        if action == "approve":
            if hasattr(profile, "approve_signin"):
                profile.approve_signin()
            else:
                profile.signin_status = "approved"
                profile.save(update_fields=["signin_status"])
            msg = f"Sign-in approved for {target_user.username}."
            current_status = "approved"
        else:
            if hasattr(profile, "cancel_signin"):
                profile.cancel_signin()
            else:
                profile.signin_status = "cancelled"
                profile.is_currently_online = False
                profile.save(update_fields=["signin_status", "is_currently_online"])
            msg = f"Sign-in cancelled for {target_user.username}."
            current_status = "cancelled"

        return Response(
            {
                "id": target_user.id,
                "username": target_user.username,
                "signin_status": current_status,
                "message": msg,
            },
            status=status.HTTP_200_OK,
        )


class AdminQuoteOrderView(APIView):
    """Superuser accepts/quotes a client's request with a KES fee before assistant assignment."""

    permission_classes = [IsAuthenticated]

    def post(self, request, pk):
        if not is_superuser_or_admin(request.user):
            return Response(
                {"detail": "Superuser access required."},
                status=status.HTTP_403_FORBIDDEN,
            )

        order = QueueOrder.objects.filter(pk=pk).first()
        if not order:
            return Response(
                {"detail": "Order not found."}, status=status.HTTP_404_NOT_FOUND
            )

        amount_kes, err = _parse_decimal(
            request.data.get("amount_kes"), "amount_kes"
        )
        if err:
            return err

        order.amount_kes = amount_kes
        update_fields = ["amount_kes"]

        if (
            request.data.get("commission_amount_kes") is not None
            and request.data.get("commission_amount_kes") != ""
        ):
            comm_kes, comm_err = _parse_decimal(
                request.data.get("commission_amount_kes"), "commission_amount_kes"
            )
            if comm_err:
                return comm_err
            if _model_has_field(order, "commission_amount_kes"):
                order.commission_amount_kes = comm_kes
                update_fields.append("commission_amount_kes")
        elif _model_has_field(order, "commission_amount_kes"):
            order.commission_amount_kes = (
                amount_kes * Decimal("0.75")
            ).quantize(Decimal("0.01"))
            update_fields.append("commission_amount_kes")

        if _model_has_field(order, "quoted_at"):
            order.quoted_at = timezone.now()
            update_fields.append("quoted_at")

        if order.status == "pending_quote":
            order.status = "awaiting_payment"
            update_fields.append("status")

        if _model_has_field(order, "updated_at"):
            update_fields.append("updated_at")

        order.save(update_fields=update_fields)
        return Response(
            {
                "message": f"Quote of KES {order.amount_kes} sent to client for Order #{order.id}.",
                "order": QueueOrderSerializer(order, context={"request": request}).data,
            },
            status=status.HTTP_200_OK,
        )


class AdminDisburseCommissionView(APIView):
    """Superuser records/disburses commission (via M-Pesa B2C when configured) to the assigned assistant."""

    permission_classes = [IsAuthenticated]

    def post(self, request, pk):
        if not is_superuser_or_admin(request.user):
            return Response(
                {"detail": "Superuser access required."},
                status=status.HTTP_403_FORBIDDEN,
            )

        order = (
            QueueOrder.objects.select_related("assistant")
            .filter(pk=pk)
            .first()
        )
        if not order:
            return Response(
                {"detail": "Order not found."}, status=status.HTTP_404_NOT_FOUND
            )
        if not order.assistant:
            return Response(
                {
                    "detail": "Assign an assistant to this order before disbursing commission."
                },
                status=status.HTTP_400_BAD_REQUEST,
            )

        default_comm = (
            order.commission_amount_kes
            if getattr(order, "commission_amount_kes", Decimal("0.00"))
            > Decimal("0.00")
            else (order.amount_kes * Decimal("0.75")).quantize(Decimal("0.01"))
        )
        raw_comm = request.data.get("commission_amount_kes")
        if raw_comm is not None and str(raw_comm).strip() != "":
            comm_amount, err = _parse_decimal(raw_comm, "commission_amount_kes")
            if err:
                return err
        else:
            comm_amount = default_comm

        if comm_amount <= Decimal("0.00"):
            return Response(
                {
                    "commission_amount_kes": "Commission amount must be greater than KES 0."
                },
                status=status.HTTP_400_BAD_REQUEST,
            )

        assistant_profile = getattr(order.assistant, "profile", None)
        assistant_phone_raw = (
            request.data.get("phone_number")
            or (assistant_profile.phone_number if assistant_profile else "")
        )
        assistant_phone_254 = normalize_ke_phone(assistant_phone_raw)
        formatted_phone = (
            f"+{assistant_phone_254}"
            if len(assistant_phone_254) == 12
            else assistant_phone_raw
        )

        consumer_key = _cfg("MPESA_CONSUMER_KEY")
        consumer_secret = _cfg("MPESA_CONSUMER_SECRET")
        b2c_shortcode = _cfg("MPESA_B2C_SHORTCODE")
        initiator_name = _cfg("MPESA_B2C_INITIATOR_NAME")
        security_credential = _cfg("MPESA_B2C_SECURITY_CREDENTIAL")
        b2c_result_url = _cfg("MPESA_B2C_RESULT_URL")
        b2c_timeout_url = _cfg("MPESA_B2C_TIMEOUT_URL")

        use_b2c = (
            bool(request.data.get("use_b2c", True))
            and consumer_key
            and consumer_secret
            and b2c_shortcode
            and initiator_name
            and security_credential
            and b2c_result_url
            and b2c_timeout_url
        )

        if use_b2c:
            if len(assistant_phone_254) != 12:
                return Response(
                    {
                        "phone_number": "Assistant does not have a valid 254XXXXXXXXX M-Pesa phone number."
                    },
                    status=status.HTTP_400_BAD_REQUEST,
                )
            token, token_err = _get_daraja_access_token(
                consumer_key, consumer_secret
            )
            if token_err:
                return Response(
                    {"detail": token_err},
                    status=status.HTTP_502_BAD_GATEWAY,
                )

            b2c_amount = max(
                1, int(Decimal(str(comm_amount)).quantize(Decimal("1")))
            )
            b2c_payload = {
                "InitiatorName": initiator_name,
                "SecurityCredential": security_credential,
                "CommandID": _cfg("MPESA_B2C_COMMAND_ID", "BusinessPayment"),
                "Amount": b2c_amount,
                "PartyA": b2c_shortcode,
                "PartyB": assistant_phone_254,
                "Remarks": f"Commission Order #{order.id}",
                "QueueTimeOutURL": b2c_timeout_url,
                "ResultURL": b2c_result_url,
                "Occasion": f"Order-{order.id}",
            }
            b2c_res, b2c_err = _post_daraja_json(
                "/mpesa/b2c/v1/paymentrequest", token, b2c_payload
            )
            if b2c_err:
                return Response(
                    {"detail": b2c_err},
                    status=status.HTTP_502_BAD_GATEWAY,
                )

            conv_id = b2c_res.get("ConversationID", "")
            orig_conv_id = b2c_res.get("OriginatorConversationID", "")
            upd = []
            if _model_has_field(order, "commission_amount_kes"):
                order.commission_amount_kes = comm_amount
                upd.append("commission_amount_kes")
            if conv_id and _model_has_field(order, "b2c_conversation_id"):
                order.b2c_conversation_id = conv_id
                upd.append("b2c_conversation_id")
            if orig_conv_id and _model_has_field(
                order, "b2c_originator_conversation_id"
            ):
                order.b2c_originator_conversation_id = orig_conv_id
                upd.append("b2c_originator_conversation_id")
            if _model_has_field(order, "updated_at"):
                upd.append("updated_at")
            if upd:
                order.save(update_fields=upd)

            return Response(
                {
                    "message": f"Daraja B2C payout of KES {comm_amount} initiated to {order.assistant.username} ({formatted_phone}).",
                    "conversation_id": conv_id,
                    "pending_callback": True,
                    "order": QueueOrderSerializer(
                        order, context={"request": request}
                    ).data,
                },
                status=status.HTTP_200_OK,
            )

        payout_ref = (
            (request.data.get("commission_reference") or "").strip().upper()
            or f"COMM{order.id}{timezone.now().strftime('%H%M%S')}"
        )

        update_fields = []
        if _model_has_field(order, "commission_amount_kes"):
            order.commission_amount_kes = comm_amount
            update_fields.append("commission_amount_kes")
        if _model_has_field(order, "commission_status"):
            order.commission_status = "paid"
            update_fields.append("commission_status")
        if _model_has_field(order, "commission_reference"):
            order.commission_reference = payout_ref
            update_fields.append("commission_reference")
        if _model_has_field(order, "commission_paid_at"):
            order.commission_paid_at = timezone.now()
            update_fields.append("commission_paid_at")
        if _model_has_field(order, "updated_at"):
            update_fields.append("updated_at")

        if update_fields:
            order.save(update_fields=update_fields)

        _record_ledger_entry(
            order=order,
            user=order.assistant,
            direction="assistant_commission",
            amount_kes=comm_amount,
            phone_number=formatted_phone,
            mpesa_receipt=payout_ref,
            notes=f"Commission to {order.assistant.username}",
        )

        return Response(
            {
                "message": f"Disbursed KES {comm_amount} commission to {order.assistant.username} (Ref: {payout_ref}).",
                "order": QueueOrderSerializer(order, context={"request": request}).data,
            },
            status=status.HTTP_200_OK,
        )


class MpesaB2cResultView(APIView):
    """Receives Safaricom Daraja B2C result callback and marks assistant commission paid."""

    permission_classes = [AllowAny]

    def post(self, request):
        result = request.data.get("Result") or request.data
        if not isinstance(result, dict):
            return Response({"ResultCode": 0, "ResultDesc": "Accepted"}, status=status.HTTP_200_OK)

        result_code = result.get("ResultCode")
        conv_id = (result.get("ConversationID") or "").strip()

        order = None
        if conv_id:
            order = (
                QueueOrder.objects.select_related("assistant")
                .filter(b2c_conversation_id=conv_id)
                .first()
            )
        if not order:
            return Response({"ResultCode": 0, "ResultDesc": "Order not matched"}, status=status.HTTP_200_OK)

        if str(result_code) == "0":
            params_list = (
                (result.get("ResultParameters") or {}).get("ResultParameter") or []
            )
            params = {}
            for p in params_list:
                if isinstance(p, dict) and "Key" in p:
                    params[p["Key"]] = p.get("Value")

            receipt = str(
                params.get("TransactionReceipt") or result.get("TransactionID") or f"B2C{order.id}"
            ).strip().upper()
            amt_val = order.commission_amount_kes
            if params.get("TransactionAmount") is not None:
                try:
                    amt_val = Decimal(str(params["TransactionAmount"])).quantize(
                        Decimal("0.01")
                    )
                except (InvalidOperation, ValueError):
                    amt_val = order.commission_amount_kes

            already_paid = order.commission_status == "paid"
            upd = []
            if _model_has_field(order, "commission_amount_kes"):
                order.commission_amount_kes = amt_val
                upd.append("commission_amount_kes")
            if _model_has_field(order, "commission_status"):
                order.commission_status = "paid"
                upd.append("commission_status")
            if _model_has_field(order, "commission_reference"):
                order.commission_reference = receipt
                upd.append("commission_reference")
            if _model_has_field(order, "commission_paid_at"):
                order.commission_paid_at = timezone.now()
                upd.append("commission_paid_at")
            if _model_has_field(order, "updated_at"):
                upd.append("updated_at")
            if upd:
                order.save(update_fields=upd)

            if not already_paid:
                profile = getattr(order.assistant, "profile", None) if order.assistant else None
                phone = profile.phone_number if profile else ""
                _record_ledger_entry(
                    order=order,
                    user=order.assistant,
                    direction="assistant_commission",
                    amount_kes=amt_val,
                    phone_number=phone,
                    mpesa_receipt=receipt,
                    notes="Daraja B2C Payout Confirmed",
                )

        return Response({"ResultCode": 0, "ResultDesc": "B2C processed"}, status=status.HTTP_200_OK)


class MpesaB2cTimeoutView(APIView):
    """Receives Safaricom Daraja B2C timeout callbacks."""

    permission_classes = [AllowAny]

    def post(self, request):
        return Response({"ResultCode": 0, "ResultDesc": "Timeout received"}, status=status.HTTP_200_OK)


class AdminAssignOrderView(APIView):
    permission_classes = [IsAuthenticated]

    def post(self, request, pk):
        if not is_superuser_or_admin(request.user):
            return Response(
                {"detail": "Superuser access required."},
                status=status.HTTP_403_FORBIDDEN,
            )

        order = QueueOrder.objects.filter(pk=pk).first()
        if not order:
            return Response(
                {"detail": "Order not found."}, status=status.HTTP_404_NOT_FOUND
            )
        if order.status == "pending_quote" or order.amount_kes <= Decimal("0.00"):
            return Response(
                {
                    "detail": "Quote and accept this client request before assigning an assistant."
                },
                status=status.HTTP_400_BAD_REQUEST,
            )

        assistant_id = request.data.get("assistant_id")
        if not assistant_id:
            return Response(
                {"assistant_id": "Select an approved assistant."},
                status=status.HTTP_400_BAD_REQUEST,
            )

        assistant = (
            User.objects.select_related("profile")
            .filter(
                pk=assistant_id,
                profile__role="assistant",
                profile__is_approved=True,
            )
            .first()
        )
        if not assistant:
            return Response(
                {"assistant_id": "Selected user is not an approved assistant."},
                status=status.HTTP_400_BAD_REQUEST,
            )

        busy_count = (
            QueueOrder.objects.filter(
                assistant=assistant, status__in=ACTIVE_ORDER_STATUSES
            )
            .exclude(pk=order.pk)
            .count()
        )
        allow_busy = bool(request.data.get("force", False))
        if busy_count > 0 and not allow_busy:
            return Response(
                {
                    "assistant_id": (
                        f"{assistant.username} currently has {busy_count} active errand(s). "
                        "Choose a free assistant or confirm force assignment."
                    )
                },
                status=status.HTTP_400_BAD_REQUEST,
            )

        order.assistant = assistant
        if _model_has_field(order, "assigned_at"):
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
            {
                "message": f"Order #{order.id} assigned to assistant {assistant.username}.",
                "order": QueueOrderSerializer(order, context={"request": request}).data,
            },
            status=status.HTTP_200_OK,
        )


class AdminOverviewView(APIView):
    permission_classes = [IsAuthenticated]

    def get(self, request):
        if not is_superuser_or_admin(request.user):
            return Response(
                {"detail": "Superuser access required."},
                status=status.HTTP_403_FORBIDDEN,
            )

        users_qs = User.objects.select_related("profile").order_by("-date_joined")
        orders_qs = QueueOrder.objects.select_related("client", "assistant").all()
        complaints_qs = Complaint.objects.select_related("client", "order").all()
        ledger_qs = PaymentLedgerEntry.objects.select_related("order", "user").all()[:50]

        active_counts_by_assistant = {}
        for row in (
            QueueOrder.objects.filter(
                assistant__isnull=False, status__in=ACTIVE_ORDER_STATUSES
            )
            .values("assistant_id")
        ):
            aid = row["assistant_id"]
            active_counts_by_assistant[aid] = (
                active_counts_by_assistant.get(aid, 0) + 1
            )

        registered_users = []
        approved_assistants = []
        free_assistants = []

        for u in users_qs:
            p = getattr(u, "profile", None)
            role = "admin" if u.is_superuser else (p.role if p else "client")
            is_approved = p.is_approved if p else True
            phone = p.phone_number if p else ""
            active_tasks = active_counts_by_assistant.get(u.id, 0)
            is_free = (
                role == "assistant"
                and is_approved
                and getattr(p, "is_available", True)
                and active_tasks == 0
            )

            item = {
                "id": u.id,
                "username": u.username,
                "email": u.email,
                "role": role,
                "phone_number": phone,
                "is_approved": is_approved,
                "is_email_verified": getattr(p, "is_email_verified", True),
                "signin_status": getattr(p, "signin_status", "approved"),
                "is_staff": u.is_staff,
                "is_superuser": u.is_superuser,
                "active_tasks_count": active_tasks,
                "is_free": is_free,
                "date_joined": u.date_joined,
                "last_login_at": p.last_login_at if p else u.last_login,
                "is_currently_online": p.is_currently_online if p else False,
            }
            registered_users.append(item)

            if role == "assistant" and is_approved:
                assistant_entry = {
                    "id": u.id,
                    "username": u.username,
                    "phone_number": phone,
                    "active_tasks_count": active_tasks,
                    "is_free": is_free,
                }
                approved_assistants.append(assistant_entry)
                if is_free:
                    free_assistants.append(assistant_entry)

        return Response(
            {
                "is_admin": is_superuser_or_admin(request.user),
                "is_superuser": request.user.is_superuser,
                "registered_users": registered_users,
                "approved_assistants": approved_assistants,
                "free_assistants": free_assistants,
                "client_requests": QueueOrderSerializer(
                    orders_qs, many=True, context={"request": request}
                ).data,
                "complaints": ComplaintSerializer(complaints_qs, many=True).data,
                "payment_ledger": PaymentLedgerEntrySerializer(
                    ledger_qs, many=True
                ).data,
            }
        )