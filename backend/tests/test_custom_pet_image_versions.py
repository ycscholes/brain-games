from __future__ import annotations

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.custom_pet_repository import get_or_create_image_version, image_version_files, job_to_dto
from app.models import CustomPetAsset, CustomPetImageVersion, CustomPetJob, User


def _job(session: Session, *, job_id: str = "version-job") -> CustomPetJob:
    user = User(openid=f"{job_id}-owner")
    session.add(user)
    session.flush()
    job = CustomPetJob(
        job_id=job_id,
        user_id=user.id,
        status="preview_ready",
        step="preview_ready",
        backend_managed=True,
        candidate_version=1,
    )
    session.add(job)
    session.flush()
    return job


def test_preview_and_adopted_asset_share_one_immutable_image_version(engine) -> None:
    with Session(engine) as session, session.begin():
        job = _job(session)
        preview = get_or_create_image_version(session, job, 1)
        preview.idle_file_ref = "users/version-owner/custom-pets/version-job/candidates/1/idle.png"
        preview.feed_file_ref = "users/version-owner/custom-pets/version-job/candidates/1/feed.png"
        job.current_image_version_id = preview.id
        session.flush()
        asset = CustomPetAsset(
            asset_id=job.job_id,
            user_id=job.user_id,
            image_version_id=preview.id,
            ai_generated=True,
        )
        session.add(asset)

        assert image_version_files(preview) == {
            "idle": preview.idle_file_ref,
            "feed": preview.feed_file_ref,
        }
        assert job_to_dto(session, job)["candidateSpriteFileIds"] == image_version_files(preview)
        assert asset.image_version_id == job.current_image_version_id == preview.id
        assert session.scalar(select(func.count()).select_from(CustomPetImageVersion)) == 1


def test_failed_reroll_restores_previous_version_without_mutating_adopted_asset(engine) -> None:
    with Session(engine) as session, session.begin():
        job = _job(session, job_id="reroll-job")
        original = get_or_create_image_version(session, job, 1)
        original.idle_file_ref = "legacy://original-idle"
        job.current_image_version_id = original.id
        asset = CustomPetAsset(
            asset_id=job.job_id,
            user_id=job.user_id,
            image_version_id=original.id,
            ai_generated=True,
        )
        session.add(asset)
        session.flush()

        job.previous_candidate_version = job.candidate_version
        job.previous_image_version_id = job.current_image_version_id
        job.candidate_version = 2
        reroll = get_or_create_image_version(session, job, 2)
        job.current_image_version_id = reroll.id
        reroll.idle_file_ref = "users/reroll-job-owner/custom-pets/reroll-job/candidates/2/idle.png"

        assert job_to_dto(session, job)["candidateSpriteFileIds"] == {"idle": reroll.idle_file_ref}
        job.candidate_version = job.previous_candidate_version
        job.current_image_version_id = job.previous_image_version_id
        job.previous_candidate_version = None
        job.previous_image_version_id = None
        session.flush()

        assert asset.image_version_id == original.id
        assert image_version_files(original) == {"idle": "legacy://original-idle"}
        assert job_to_dto(session, job)["candidateSpriteFileIds"] == {"idle": "legacy://original-idle"}
        assert session.scalar(select(func.count()).select_from(CustomPetImageVersion)) == 2


def test_partial_version_keeps_unresolved_file_refs_without_inventing_other_moods(engine) -> None:
    with Session(engine) as session, session.begin():
        job = _job(session, job_id="partial-job")
        version = get_or_create_image_version(session, job, 1)
        version.idle_file_ref = "legacy://missing-idle"
        version.hungry_file_ref = "users/partial-job-owner/custom-pets/partial-job/candidates/1/hungry.png"
        job.current_image_version_id = version.id
        session.flush()

        assert image_version_files(version) == {
            "idle": "legacy://missing-idle",
            "hungry": version.hungry_file_ref,
        }
        assert set(job_to_dto(session, job)["candidateSpriteFileIds"]) == {"idle", "hungry"}
