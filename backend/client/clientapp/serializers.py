from decimal import Decimal
from django.contrib.auth import get_user_model
from django.db import transaction
from rest_framework import serializers
from rest_framework_simplejwt.serializers import TokenObtainPairSerializer
from .models import Complaint, PaymentLedgerEntry, QueueOrder, UserProfile

User = get_user_model()

ACTIVE_ORDER_STATUSES = ["assigned", "in_progress", "en_route", "in_queue"]


class RegisterSerializer(serializers.Serializer):
    role = serializers.ChoiceField(choices=["client", "assistant"], default="client")
    username = serializers.CharField(max_length=100)
    phone_number = serializers.CharField(max_length=20)
    email = serializers.EmailField()
    password = serializers.CharField(write_only=True, min_length=6)
    confirm_password = serializers.CharField(write_only=True)
    terms = serializers.BooleanField(write_only=True)

    def validate_username(self, value):
        cleaned = value.strip()
        if not cleaned:
            raise serializers.ValidationError("Username is required.")
        if User.objects.filter(username__iexact=cleaned).exists():
            raise serializers.ValidationError("Username is already taken.")
        return cleaned

    def validate_email(self, value):
        cleaned = value.strip().lower()
        if User.objects.filter(email__iexact=cleaned).exists():
            raise serializers.ValidationError("Email is already registered.")
        return cleaned

    def validate_phone_number(self, value):
        cleaned = value.strip().replace(" ", "")
        if not cleaned:
            raise serializers.ValidationError("Phone number is required.")
        if UserProfile.objects.filter(phone_number=cleaned).exists():
            raise serializers.ValidationError("Phone number is already registered.")
        return cleaned

    def validate_terms(self, value):
        if not value:
            raise serializers.ValidationError("You must agree to the Terms and Conditions.")
        return value

    def validate(self, attrs):
        if attrs["password"] != attrs["confirm_password"]:
            raise serializers.ValidationError({"confirm_password": "Passwords do not match."})
        return attrs

    def create(self, validated_data):
        validated_data.pop("confirm_password")
        validated_data.pop("terms")
        phone_number = validated_data.pop("phone_number")
        role = validated_data.pop("role")

        with transaction.atomic():
            user = User.objects.create_user(
                username=validated_data["username"],
                email=validated_data["email"],
                password=validated_data["password"],
            )
            profile, created = UserProfile.objects.get_or_create(
                user=user,
                defaults={
                    "phone_number": phone_number,
                    "role": role,
                    "is_approved": role != "assistant",
                },
            )
            if not created:
                profile.phone_number = phone_number
                profile.role = role
                if hasattr(profile, "is_approved"):
                    profile.is_approved = role != "assistant"
                    profile.save(update_fields=["phone_number", "role", "is_approved"])
                else:
                    profile.save(update_fields=["phone_number", "role"])
        return user


class QueueLessTokenObtainPairSerializer(TokenObtainPairSerializer):
    @classmethod
    def get_token(cls, user):
        token = super().get_token(user)
        profile = getattr(user, "profile", None)
        resolved_role = "admin" if user.is_superuser else (profile.role if profile else "client")
        token["username"] = user.username
        token["role"] = resolved_role
        token["is_staff"] = user.is_staff
        token["is_superuser"] = user.is_superuser
        return token

    def validate(self, attrs):
        data = super().validate(attrs)
        profile = getattr(self.user, "profile", None)
        if profile and hasattr(profile, "mark_logged_in"):
            profile.mark_logged_in()

        resolved_role = (
            "admin" if self.user.is_superuser else (profile.role if profile else "client")
        )
        data["user"] = {
            "id": self.user.id,
            "username": self.user.username,
            "email": self.user.email,
            "role": resolved_role,
            "phone_number": profile.phone_number if profile else "",
            "is_staff": self.user.is_staff,
            "is_superuser": self.user.is_superuser,
        }
        return data


class FreeAssistantSerializer(serializers.ModelSerializer):
    """Used by the Admin Dashboard to identify free vs busy assistants."""

    id = serializers.IntegerField(source="user.id", read_only=True)
    username = serializers.CharField(source="user.username", read_only=True)
    email = serializers.EmailField(source="user.email", read_only=True)
    is_free = serializers.SerializerMethodField()
    active_tasks_count = serializers.SerializerMethodField()
    active_orders_count = serializers.SerializerMethodField()
    current_lat = serializers.SerializerMethodField()
    current_lng = serializers.SerializerMethodField()

    class Meta:
        model = UserProfile
        fields = [
            "id",
            "username",
            "email",
            "phone_number",
            "role",
            "is_approved",
            "is_available",
            "is_free",
            "active_tasks_count",
            "active_orders_count",
            "current_lat",
            "current_lng",
        ]

    def get_active_tasks_count(self, obj):
        return QueueOrder.objects.filter(
            assistant=obj.user, status__in=ACTIVE_ORDER_STATUSES
        ).count()

    def get_active_orders_count(self, obj):
        return self.get_active_tasks_count(obj)

    def get_is_free(self, obj):
        explicit_available = getattr(obj, "is_available", True)
        approved = getattr(obj, "is_approved", True)
        return bool(approved and explicit_available and self.get_active_tasks_count(obj) == 0)

    def get_current_lat(self, obj):
        val = getattr(obj, "current_lat", None)
        return val if val is not None else -1.286389

    def get_current_lng(self, obj):
        val = getattr(obj, "current_lng", None)
        return val if val is not None else 36.817223


class QueueOrderSerializer(serializers.ModelSerializer):
    client_username = serializers.CharField(source="client.username", read_only=True)
    client_phone = serializers.SerializerMethodField()
    assistant_username = serializers.CharField(
        source="assistant.username", read_only=True, default=None
    )
    assistant_phone = serializers.SerializerMethodField()
    amount_kes = serializers.DecimalField(
        max_digits=10,
        decimal_places=2,
        required=False,
        default=Decimal("0.00"),
    )
    lat = serializers.SerializerMethodField()
    lng = serializers.SerializerMethodField()
    eta_minutes = serializers.SerializerMethodField()
    current_stage = serializers.SerializerMethodField()

    class Meta:
        model = QueueOrder
        fields = [
            "id",
            "client",
            "client_username",
            "client_phone",
            "assistant",
            "assistant_username",
            "assistant_phone",
            "service_type",
            "location_or_office",
            "amount_kes",
            "status",
            "current_stage",
            "eta_minutes",
            "lat",
            "lng",
            "client_comment",
            "comment_updated_at",
            "quoted_at",
            "mpesa_phone",
            "mpesa_receipt",
            "payment_method",
            "paid_at",
            "commission_amount_kes",
            "commission_status",
            "commission_reference",
            "commission_paid_at",
            "assigned_at",
            "created_at",
        ]
        read_only_fields = [
            "id",
            "client",
            "assistant",
            "status",
            "comment_updated_at",
            "quoted_at",
            "mpesa_phone",
            "mpesa_receipt",
            "payment_method",
            "paid_at",
            "commission_amount_kes",
            "commission_status",
            "commission_reference",
            "commission_paid_at",
            "assigned_at",
            "created_at",
        ]

    def get_client_phone(self, obj):
        request = self.context.get("request")
        user = getattr(request, "user", None)
        if not user or not user.is_authenticated:
            return None
        is_assigned_assistant = obj.assistant_id == user.id
        is_super = bool(user.is_superuser)
        is_owner = obj.client_id == user.id
        if not (is_assigned_assistant or is_super or is_owner):
            return None
        profile = getattr(obj.client, "profile", None)
        return profile.phone_number if profile else ""

    def get_assistant_phone(self, obj):
        if not obj.assistant:
            return None
        profile = getattr(obj.assistant, "profile", None)
        return profile.phone_number if profile else ""

    def get_lat(self, obj):
        order_lat = getattr(obj, "lat", None)
        if order_lat is not None:
            return order_lat
        if obj.assistant:
            profile = getattr(obj.assistant, "profile", None)
            prof_lat = getattr(profile, "current_lat", None)
            if prof_lat is not None:
                return prof_lat
        return -1.286389

    def get_lng(self, obj):
        order_lng = getattr(obj, "lng", None)
        if order_lng is not None:
            return order_lng
        if obj.assistant:
            profile = getattr(obj.assistant, "profile", None)
            prof_lng = getattr(profile, "current_lng", None)
            if prof_lng is not None:
                return prof_lng
        return 36.817223

    def get_eta_minutes(self, obj):
        order_eta = getattr(obj, "eta_minutes", None)
        if order_eta is not None:
            return order_eta
        return 20 if obj.assistant else None

    def get_current_stage(self, obj):
        stage = getattr(obj, "current_stage", "")
        if stage:
            return stage
        stage_map = {
            "pending_quote": "Waiting for admin price quote",
            "awaiting_payment": "Awaiting M-Pesa payment confirmation",
            "paid": "Paid — ready for assistant dispatch",
            "assigned": "Assistant assigned & preparing",
            "en_route": "Assistant heading to office/queue",
            "in_progress": "Assistant processing errand",
            "in_queue": "Assistant standing in queue",
            "completed": "Errand completed",
            "cancelled": "Order cancelled",
        }
        return stage_map.get(obj.status, obj.status)


class PaymentLedgerEntrySerializer(serializers.ModelSerializer):
    username = serializers.CharField(source="user.username", read_only=True, default=None)
    order_location = serializers.CharField(source="order.location_or_office", read_only=True)

    class Meta:
        model = PaymentLedgerEntry
        fields = [
            "id",
            "order",
            "order_location",
            "user",
            "username",
            "direction",
            "phone_number",
            "amount_kes",
            "mpesa_receipt",
            "notes",
            "created_at",
        ]
        read_only_fields = ["id", "created_at"]


class ComplaintSerializer(serializers.ModelSerializer):
    client_username = serializers.CharField(source="client.username", read_only=True)

    class Meta:
        model = Complaint
        fields = [
            "id",
            "client",
            "client_username",
            "order",
            "subject",
            "message",
            "status",
            "created_at",
        ]
        read_only_fields = ["id", "client", "created_at"]