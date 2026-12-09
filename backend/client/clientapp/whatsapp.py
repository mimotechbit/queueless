import json
import logging
import urllib.error
import urllib.request
from django.conf import settings

logger = logging.getLogger(__name__)


def format_order_whatsapp_message(order) -> str:
    client_name = getattr(order.client, "username", "Client")
    profile = getattr(order.client, "profile", None)
    client_phone = profile.phone_number if profile and profile.phone_number else "N/A"
    service_label = (
        order.get_service_type_display()
        if hasattr(order, "get_service_type_display")
        else order.service_type
    )
    status_label = (
        order.get_status_display() if hasattr(order, "get_status_display") else order.status
    )

    lines = [
        "*QueueLess Kenya — New Order Alert*",
        f"*Order ID:* #{order.id}",
        f"*Client:* {client_name} ({client_phone})",
        f"*Service:* {service_label}",
        f"*Location / Office:* {order.location_or_office}",
        f"*Amount:* KES {order.amount_kes}",
        f"*Status:* {status_label}",
    ]
    if order.client_comment:
        lines.append(f"*Client Comment:* {order.client_comment}")
    return "\n".join(lines)


def send_order_to_company_whatsapp(order) -> dict:
    recipient = (getattr(settings, "WHATSAPP_COMPANY_PHONE", "") or "").strip().lstrip("+")
    phone_number_id = (getattr(settings, "WHATSAPP_PHONE_NUMBER_ID", "") or "").strip()
    access_token = (getattr(settings, "WHATSAPP_ACCESS_TOKEN", "") or "").strip()
    body_text = format_order_whatsapp_message(order)

    if not recipient:
        return {"sent": False, "reason": "WHATSAPP_COMPANY_PHONE not configured"}

    if not phone_number_id or not access_token:
        logger.info("WhatsApp Cloud API credentials not set. Order alert:\n%s", body_text)
        return {"sent": False, "reason": "Cloud API credentials not configured"}

    url = f"https://graph.facebook.com/v21.0/{phone_number_id}/messages"
    payload = {
        "messaging_product": "whatsapp",
        "to": recipient,
        "type": "text",
        "text": {"preview_url": False, "body": body_text},
    }

    req = urllib.request.Request(
        url,
        data=json.dumps(payload).encode("utf-8"),
        headers={
            "Authorization": f"Bearer {access_token}",
            "Content-Type": "application/json",
        },
        method="POST",
    )

    try:
        with urllib.request.urlopen(req, timeout=8) as resp:
            resp_data = json.loads(resp.read().decode("utf-8"))
            return {"sent": True, "response": resp_data}
    except (urllib.error.URLError, TimeoutError, json.JSONDecodeError) as exc:
        logger.warning("WhatsApp notification failed for Order #%s: %s", order.id, exc)
        return {"sent": False, "reason": str(exc)}