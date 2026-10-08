from __future__ import annotations

from concurrent.futures import ThreadPoolExecutor
from threading import Barrier

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.models import TrainingRecord, User
from app.snapshots import sync_snapshot


def make_snapshot(records: list[dict[str, str]]) -> dict[str, object]:
    timestamp = "2026-10-07T00:00:00.000Z"
    return {
        "schemaVersion": 1,
        "openid": "ignored-client-openid",
        "createdAt": timestamp,
        "updatedAt": timestamp,
        "source": "local",
        "trainingRecords": [
            {
                "id": record_id["id"],
                "gameId": "memory-challenge",
                "score": 0,
                "awardedPoints": 0,
                "playedAt": timestamp,
                "outcome": "completed",
            }
            for record_id in records
        ],
        "petData": {
            "pets": [],
            "activePetId": None,
            "balance": 0,
            "reservedBalance": 0,
            "adoptedCount": 0,
            "lastCheckTime": timestamp,
        },
        "appSettings": {},
        "stickerRewardLedger": {"claims": []},
    }


def test_first_snapshot_writes_for_one_user_serialize_in_postgres(engine) -> None:
    barrier = Barrier(2)

    def write_record(record_id: str) -> dict[str, str]:
        with Session(engine) as session, session.begin():
            barrier.wait(timeout=5)
            return sync_snapshot(
                session,
                "dev_concurrent",
                make_snapshot(records=[{"id": record_id}]),
            )

    with ThreadPoolExecutor(max_workers=2) as executor:
        results = list(executor.map(write_record, ("first", "second")))

    with Session(engine) as session:
        from app.snapshots import load_snapshot

        stored = load_snapshot(session, "dev_concurrent")
        user = session.scalar(select(User).where(User.openid == "dev_concurrent"))
        record_count = session.scalar(select(func.count()).select_from(TrainingRecord))

    assert all(result["updatedAt"] for result in results)
    assert stored is not None
    assert stored["trainingRecords"][0]["id"] in {"first", "second"}
    assert user is not None and user.has_snapshot is True
    assert record_count == 1
