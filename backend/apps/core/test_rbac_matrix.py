"""Phase 3: role-based access control over the *whole* API, not a sample.

Every endpoint of the live URL inventory (``apps.core.api_inventory``) is called by every role that its
documented permission level excludes, and must answer 401 (anonymous) or 403 (wrong role). Path ids are a
non-existent id, so an endpoint that looked the object up before checking the role would answer 404 and fail
this test.
"""
import re

from rest_framework.test import APITestCase

from apps.accounts.models import User

from .api_inventory import api_endpoints

#: level -> roles that must be refused (None = anonymous).
REFUSED = {
    "A": [None],
    "C": [None, "officer", "admin"],
    "O": [None, "citizen", "admin"],
    "AD": [None, "citizen", "officer"],
    "O/AD": [None, "citizen"],
    "O (assigned)": [None, "citizen", "admin"],
    "O (assigned)/AD": [None, "citizen"],
    "C (owner)/AD": [None, "officer"],
}
_PARAM = re.compile(r"\{(\w+)\}")


class RoleMatrixTests(APITestCase):
    PASSWORD = "Matrix#Check2026"

    @classmethod
    def setUpTestData(cls):
        cls.users = {role: User.objects.create_user(email=f"{role}@matrix.test", password=cls.PASSWORD, role=role,
                                                    first_name=role.title())
                     for role in ("citizen", "officer", "admin")}

    def call(self, role, method, path):
        self.client.force_authenticate(self.users[role] if role else None)
        return getattr(self.client, method.lower())(path, {}, format="json").status_code

    def test_every_endpoint_refuses_excluded_roles(self):
        checked, unknown = 0, set()
        for endpoint in api_endpoints():
            level = endpoint.permission
            if level == "P":
                continue
            if level not in REFUSED:
                unknown.add(level)
                continue
            path = _PARAM.sub(lambda m: "999999" if m.group(1) in ("id", "pk") else "x", endpoint.path)
            for role in REFUSED[level]:
                expected = 401 if role is None else 403
                with self.subTest(method=endpoint.method, path=endpoint.path, role=role or "anonymous"):
                    self.assertEqual(self.call(role, endpoint.method, path), expected)
                checked += 1
        self.assertFalse(unknown, f"levels without a refusal rule: {unknown}")
        self.assertGreater(checked, 150)
