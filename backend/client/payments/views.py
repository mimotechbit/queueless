import base64
import json
import logging
from datetime import datetime
from decimal import Decimal
from zoneinfo import ZoneInfo

import requests
from django.apps import apps
from django.conf import settings
from django.http import JsonResponse
from django.views.decorators.csrf import csrf_exempt
from django.views.decorators.http import require_POST

logger = logging.getLogger(__name__)

ORDER_MODEL_CANDIDATES = [
    ("clientapp", "Order"),
    ("clientapp", "QueueOrder"),
    ("clientapp", "ErrandOrder"),
    ("clientapp", "ServiceOrder"),
    ("payments", "Order"),
]


def get_order_model():
    for app_label, model_name in ORDER_MODEL_CANDIDATES:
        try:
            return apps.get_model(app_label, model_name)
        except LookupError:
            continue
    return None


def get_mpesa_base_url():
    if getattr(settings, "MPESA_ENVIRONMENT", "sandbox") == "sandbox":
        return "https://sandbox.safaricom.co.ke"
    return "https://api.safaricom.co.ke"


def normalize_kenyan_phone(raw_phone: str) -> str:
    digits = "".join(ch for ch in str(raw_phone or "") if ch.isdigit())
    if digits.startswith("254") and len(digits) == 12:
        return digits
    if digits.startswith("0") and len(digits) == 10:
        return f"254{digits[1:]}"
    if digits.startswith(("7", "1")) and len(digits) == 9:
        return f"254{digits}"
    return ""


def get_order_amount(order, fallback_amount):
    if order is not None:
        for field in ("amount_kes", "quoted_amount_kes", "quote_amount", "amount"):
            if hasattr(order, field):
                val = getattr(order, field)
                if val is not None:
                    return int(Decimal(str(val)))
    return int(fallback_amount or 0)


@csrf_exempt
@require_POST
def mpesa_payment(request, order_id=None):
    try:
        body = json.loads(request.body or b"{}")
        resolved_order_id = order_id or body.get("order_id")
        raw_phone = body.get("phone_number") or body.get("phone") or ""
        phone = normalize_kenyan_phone(raw_phone)

        if not phone or not phone.startswith("254") or len(phone) != 12:
            return JsonResponse(
                {"error": "Enter a valid M-Pesa number, e.g. 254712345678 or 0712345678."},
                status=400,
            )

        OrderModel = get_order_model()
        order = None

        if resolved_order_id is not None:
            if OrderModel is None:
                return JsonResponse(
                    {"error": "Order model was not found in installed apps."},
                    status=500,
                )
            order = OrderModel.objects.filter(pk=resolved_order_id).first()
            if not order:
                return JsonResponse({"error": "Order not found."}, status=404)
            if getattr(order, "status", None) != "awaiting_payment":
                return JsonResponse(
                    {
                        "error": f"Order is currently '{getattr(order, 'status', 'unknown')}', not awaiting payment."
                    },
                    status=400,
                )
            amount = get_order_amount(order, body.get("amount", 0))
        else:
            amount = int(body.get("amount", 0))

        if amount < 1:
            return JsonResponse(
                {"error": "Amount must be at least KSh 1."},
                status=400,
            )

        required = [
            settings.MPESA_CONSUMER_KEY,
            settings.MPESA_CONSUMER_SECRET,
            settings.MPESA_SHORTCODE,
            settings.MPESA_PASSKEY,
            settings.MPESA_CALLBACK_URL,
        ]
        if not all(required):
            return JsonResponse(
                {"error": "M-Pesa settings are missing. Check your .env file."},
                status=500,
            )

        base_url = get_mpesa_base_url()

        token_response = requests.get(
            f"{base_url}/oauth/v1/generate",
            params={"grant_type": "client_credentials"},
            auth=(settings.MPESA_CONSUMER_KEY, settings.MPESA_CONSUMER_SECRET),
            timeout=20,
        )
        if not token_response.ok:
            logger.error(
                "M-Pesa token error: status=%s body=%s",
                token_response.status_code,
                token_response.text,
            )
            error_payload = {
                "error": "Could not get Safaricom access token. Check your credentials."
            }
            if settings.DEBUG:
                error_payload["upstream_status"] = token_response.status_code
                error_payload["upstream_body"] = token_response.text
            return JsonResponse(error_payload, status=502)

        token = token_response.json().get("access_token")
        if not token:
            return JsonResponse(
                {"error": "Safaricom did not return an access token."},
                status=502,
            )

        shortcode = str(settings.MPESA_SHORTCODE)
        timestamp = datetime.now(ZoneInfo("Africa/Nairobi")).strftime("%Y%m%d%H%M%S")
        password = base64.b64encode(
            f"{shortcode}{settings.MPESA_PASSKEY}{timestamp}".encode()
        ).decode()

        account_ref = f"QL-{order.id}" if order else "QueueLess"
        payload = {
            "BusinessShortCode": shortcode,
            "Password": password,
            "Timestamp": timestamp,
            "TransactionType": "CustomerPayBillOnline",
            "Amount": amount,
            "PartyA": phone,
            "PartyB": shortcode,
            "PhoneNumber": phone,
            "CallBackURL": settings.MPESA_CALLBACK_URL,
            "AccountReference": account_ref,
            "TransactionDesc": f"QueueLess Order #{order.id}" if order else "QueueLess Payment",
        }

        response = requests.post(
            f"{base_url}/mpesa/stkpush/v1/processrequest",
            json=payload,
            headers={
                "Authorization": f"Bearer {token}",
                "Content-Type": "application/json",
            },
            timeout=30,
        )

        try:
            result = response.json()
        except ValueError:
            logger.error("Invalid Safaricom response: %s", response.text)
            return JsonResponse(
                {"error": "Safaricom returned an invalid response."},
                status=502,
            )

        if not response.ok:
            logger.error("STK Push error: %s", result)
            return JsonResponse(
                {"error": result.get("errorMessage", "Safaricom rejected the payment request.")},
                status=502,
            )

        # Keep status as awaiting_payment until Daraja callback confirms payment
        checkout_id = result.get("CheckoutRequestID")
        if order is not None and checkout_id:
            for field in ("mpesa_checkout_request_id", "checkout_request_id"):
                if hasattr(order, field):
                    setattr(order, field, checkout_id)
                    order.save(update_fields=[field])
                    break

        return JsonResponse(result, status=200)

    except (ValueError, TypeError, json.JSONDecodeError):
        return JsonResponse(
            {"error": "Enter a valid phone number and whole-number amount."},
            status=400,
        )
    except requests.Timeout:
        return JsonResponse(
            {"error": "Safaricom request timed out. Try again."},
            status=504,
        )
    except requests.RequestException:
        logger.exception("Could not connect to Safaricom")
        return JsonResponse(
            {"error": "Could not connect to Safaricom."},
            status=502,
        )
    except Exception:
        logger.exception("Unexpected M-Pesa error")
        return JsonResponse(
            {"error": "Unexpected server error. Check the Django terminal."},
            status=500,
        )


@csrf_exempt
@require_POST
def mpesa_callback(request):
    try:
        callback_data = json.loads(request.body or b"{}")
        logger.info("M-Pesa callback received: %s", callback_data)

        stk = callback_data.get("Body", {}).get("stkCallback", {})
        checkout_id = stk.get("CheckoutRequestID")
        result_code = stk.get("ResultCode")

        OrderModel = get_order_model()
        if OrderModel is not None and checkout_id and result_code == 0:
            items = stk.get("CallbackMetadata", {}).get("Item", [])
            meta = {
                item.get("Name"): item.get("Value")
                for item in items
                if item.get("Name")
            }
            receipt = meta.get("MpesaReceiptNumber")

            order = None
            for lookup_field in ("mpesa_checkout_request_id", "checkout_request_id"):
                if hasattr(OrderModel, lookup_field):
                    order = OrderModel.objects.filter(**{lookup_field: checkout_id}).first()
                    if order:
                        break

            if order is not None and hasattr(order, "status"):
                order.status = "paid"
                update_fields = ["status"]
                if receipt:
                    for receipt_field in ("mpesa_receipt", "mpesa_receipt_number"):
                        if hasattr(order, receipt_field):
                            setattr(order, receipt_field, str(receipt))
                            update_fields.append(receipt_field)
                            break
                order.save(update_fields=update_fields)

        return JsonResponse({"ResultCode": 0, "ResultDesc": "Accepted"})

    except (ValueError, json.JSONDecodeError):
        return JsonResponse(
            {"ResultCode": 1, "ResultDesc": "Invalid callback data"},
            status=400,
        )