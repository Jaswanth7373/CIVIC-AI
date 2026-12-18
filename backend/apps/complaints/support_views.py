"""``POST /api/complaints/{id}/support/`` ("me too") and ``DELETE`` (withdraw) - citizens only.

Works on any open complaint, including other citizens' (whose ids the nearby-duplicates check showed); the
response reveals only the count, never the other reporter.
"""
from django.shortcuts import get_object_or_404
from apps.core.permissions import IsCitizen
from rest_framework.response import Response
from rest_framework.views import APIView

from .models import Complaint
from .services import support as support_service


class ComplaintSupportView(APIView):
    permission_classes = [IsCitizen]

    def post(self, request, pk):
        complaint = get_object_or_404(Complaint, pk=pk)
        created, count = support_service.support(complaint, request.user)
        return Response({"supported": True, "created": created, "support_count": count},
                        status=201 if created else 200)

    def delete(self, request, pk):
        complaint = get_object_or_404(Complaint, pk=pk)
        removed, count = support_service.withdraw(complaint, request.user)
        return Response({"supported": False, "removed": removed, "support_count": count})
