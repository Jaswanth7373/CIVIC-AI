import django.db.models.deletion
from django.db import migrations, models


class Migration(migrations.Migration):

    dependencies = [
        ("departments", "0003_jurisdictions"),
        ("officers", "0002_officer_location"),
    ]

    operations = [
        migrations.AddField(
            model_name="officerprofile",
            name="category",
            field=models.ForeignKey(
                blank=True, help_text="Handles only this category of the department (empty: every category)",
                null=True, on_delete=django.db.models.deletion.SET_NULL, related_name="specialist_officers",
                to="departments.civiccategory",
            ),
        ),
    ]
