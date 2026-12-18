"""Authentication routes mounted at /api/auth/ (register, login, refresh, logout, profile, change-password)."""
from django.urls import path

from .privacy_views import EraseAccountView, MyDataView
from .views import ChangePasswordView, LoginView, LogoutView, ProfileView, RefreshView, RegisterView

urlpatterns = [
    path("register/", RegisterView.as_view(), name="auth-register"),
    path("login/", LoginView.as_view(), name="auth-login"),
    path("refresh/", RefreshView.as_view(), name="auth-refresh"),
    path("logout/", LogoutView.as_view(), name="auth-logout"),
    path("profile/", ProfileView.as_view(), name="auth-profile"),
    path("change-password/", ChangePasswordView.as_view(), name="auth-change-password"),
    path("my-data/", MyDataView.as_view(), name="auth-my-data"),
    path("erase/", EraseAccountView.as_view(), name="auth-erase"),
]
