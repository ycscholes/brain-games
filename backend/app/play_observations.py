"""Authenticated write-only play observations. No puzzle content or identifiers from the caller."""
from time import time
from typing import Annotated, Literal

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.orm import Session

from app.auth import get_current_openid
from app.db import get_db_session
from app.models import PlayObservation
from app.user_repository import lock_user

router = APIRouter()
GAMES = {
    "traffic-escape": "车阵突围", "flip-lights": "翻灯电台", "netwalk": "网络回路",
    "memory-challenge": "奇趣记忆", "bird-count": "农场清点", "digit-span": "顺序记忆",
    "mental-math": "速算挑战", "twenty-four": "24 点", "hidato": "连数迷阵",
    "rock-paper-scissors": "逆向猜拳", "loop-line": "环线谜踪", "tents-camp": "帐篷营地",
    "multiple-object-tracking": "追踪任务",
}


class Play(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)
    run_id: str = Field(pattern=r"^run_[a-zA-Z0-9_]{4,92}$")
    game_id: str = Field(max_length=32)
    state: Literal["active", "completed", "failed", "exited"]
    started_ms: int = Field(gt=0)
    ended_ms: int | None = None


@router.post("/api/play-observations")
def collect(
    plays: Annotated[list[Play], Field(min_length=1, max_length=40)],
    openid: Annotated[str, Depends(get_current_openid)],
    session: Annotated[Session, Depends(get_db_session)],
) -> dict[str, int]:
    now = int(time() * 1000)
    rows = {}
    for p in plays:
        if (p.game_id not in GAMES or (p.state == "active") != (p.ended_ms is None)
                or not now - 31 * 86400000 <= p.started_ms <= now + 300000
                or p.ended_ms is not None and not p.started_ms <= p.ended_ms <= now + 300000):
            raise HTTPException(422, "invalid play observation")
        if p.run_id not in rows or rows[p.run_id].state == "active":
            rows[p.run_id] = p
    with session.begin():
        user = lock_user(session, openid)
        stmt = insert(PlayObservation).values([dict(user_id=user.id, **p.model_dump()) for p in rows.values()])
        # An offline settlement may arrive before its start. A terminal record never regresses.
        session.execute(stmt.on_conflict_do_update(
            index_elements=["user_id", "run_id"],
            set_={"state": stmt.excluded.state, "ended_ms": stmt.excluded.ended_ms},
            where=(PlayObservation.state == "active") & (stmt.excluded.state != "active")
            & (PlayObservation.game_id == stmt.excluded.game_id)
            & (PlayObservation.started_ms == stmt.excluded.started_ms),
        ))
    return {"accepted": len(plays)}
