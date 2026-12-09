from django.contrib.auth.signals import user_logged_in, user_logged_out
from django.dispatch import receiver
from .models import UserProfile


@receiver(user_logged_in)
def on_user_logged_in(sender, request, user, **kwargs):
    profile, _ = UserProfile.objects.get_or_create(
        user=user,
        defaults={"phone_number": f"pending-{user.pk}", "role": "client"},
    )
    profile.mark_logged_in()


@receiver(user_logged_out)
def on_user_logged_out(sender, request, user, **kwargs):
    if user and hasattr(user, "profile"):
        user.profile.mark_logged_out()