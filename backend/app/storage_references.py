from sqlalchemy import select
from sqlalchemy.orm import Session

from app.custom_pet_repository import IMAGE_MOOD_COLUMNS
from app.models import CustomPetAsset, CustomPetImageVersion, CustomPetJob
from app.storage_paths import storage_reference_aliases


def storage_references(session: Session, *, excluding_job: str | None = None) -> tuple[set[str], set[int]]:
    refs: set[str] = set()
    ids: set[int] = set()
    columns = [getattr(CustomPetImageVersion, field) for pair in IMAGE_MOOD_COLUMNS.values() for field in pair]
    for row in session.execute(select(*columns)):
        refs.update(value for value in row[::2] if value)
        ids.update(value for value in row[1::2] if value is not None)
    refs.update(value for value in session.scalars(select(CustomPetAsset.source_file_id)) if value)
    jobs = select(CustomPetJob.source_file_id, CustomPetJob.object_path)
    if excluding_job is not None:
        jobs = jobs.where(CustomPetJob.job_id != excluding_job)
    for source, path in session.execute(jobs):
        refs.update(value for value in (source, path) if value)
    return {alias for ref in refs for alias in storage_reference_aliases(ref)}, ids
