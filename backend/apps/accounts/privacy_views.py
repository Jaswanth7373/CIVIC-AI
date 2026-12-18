"""DPDP data-principal endpoints: ``GET /api/auth/my-data/`` (access) and ``POST /api/auth/erase/`` (erasure).

See :mod:`apps.accounts.privacy` for what is exported, erased and kept.
"""
from rest_framework import status
from rest_framework.permissions import IsAuthenticated
from rest_framework.response import Response
from rest_framework.views import APIView

from apps.audit.models import AuditLog
from apps.audit.services import log_action
from apps.core.permissions import IsCitizen
from apps.core.throttles import CivicScopedRateThrottle

from .privacy import ErasureRefused, erase_account, export_user_data


class MyDataView(APIView):
    """Download everything CivicAI holds about the signed-in user (JSON attachment)."""

    permission_classes = [IsAuthenticated]

    def get(self, request):
        data = export_user_data(request.user)
        log_action(request.user, AuditLog.Action.EXPORT, entity=request.user,
                   description="Downloaded own personal data (DPDP access request)", request=request)
        response = Response(data)
        response["Content-Disposition"] = 'attachment; filename="civicai-my-data.json"'
        return response


class EraseAccountView(APIView):
    """``{"password": "...", "confirm": "ERASE"}`` -> 200 with a summary. Irreversible; citizens only."""

    permission_classes = [IsCitizen]
    throttle_classes = [CivicScopedRateThrottle]
    throttle_scope = "auth"

    def post(self, request):
        password = request.data.get("password") or ""
        if request.data.get("confirm") != "ERASE":
            return Response({"detail": 'Type "ERASE" to confirm. This cannot be undone.', "code": "confirm_required"},
                            status=status.HTTP_400_BAD_REQUEST)
        if not request.user.check_password(password):
            return Response({"detail": "The password is not correct.", "code": "wrong_password"},
                            status=status.HTTP_400_BAD_REQUEST)
        try:
            summary = erase_account(request.user, request=request)
        except ErasureRefused as exc:
            return Response({"detail": str(exc)}, status=status.HTTP_403_FORBIDDEN)
        return Response({"detail": "Your account and personal data have been erased.", **summary})
