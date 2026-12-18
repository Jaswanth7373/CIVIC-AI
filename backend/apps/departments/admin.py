from django.contrib import admin

from .models import CivicCategory, Department, Jurisdiction, JurisdictionRoute


@admin.register(Department)
class DepartmentAdmin(admin.ModelAdmin):
    list_display = ("name", "code", "sla_hours", "is_active")
    search_fields = ("name", "code")
    list_filter = ("is_active",)


@admin.register(CivicCategory)
class CivicCategoryAdmin(admin.ModelAdmin):
    list_display = ("name", "slug", "department", "secondary_department", "base_severity", "is_active", "sort_order")
    list_filter = ("is_active", "department")
    search_fields = ("name", "slug")
    prepopulated_fields = {"slug": ("name",)}


class JurisdictionRouteInline(admin.TabularInline):
    model = JurisdictionRoute
    extra = 1


@admin.register(Jurisdiction)
class JurisdictionAdmin(admin.ModelAdmin):
    list_display = ("name", "code", "kind", "is_active")
    list_filter = ("kind", "is_active")
    search_fields = ("name", "code")
    readonly_fields = ("min_lat", "max_lat", "min_lng", "max_lng", "area")
    inlines = [JurisdictionRouteInline]
