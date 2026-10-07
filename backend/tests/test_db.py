from __future__ import annotations

import pytest
from sqlalchemy.exc import IntegrityError

from app.db import CloudDocument, Database


def test_owned_engine_hides_snapshot_parameters_from_database_errors(engine, database_url: str) -> None:
    database = Database(database_url)
    secret_marker = "SYNTHETIC_PRIVATE_SNAPSHOT_SENTINEL_9d683f"
    try:
        assert database.engine.hide_parameters is True
        with database.session_factory() as session, session.begin():
            session.add(CloudDocument(
                collection_name="private-test",
                document_id="same-id",
                payload={"snapshot": {"private": secret_marker}},
            ))
        with pytest.raises(IntegrityError) as raised:
            with database.session_factory() as session, session.begin():
                session.add(CloudDocument(
                    collection_name="private-test",
                    document_id="same-id",
                    payload={"snapshot": {"private": secret_marker}},
                ))
                session.flush()
        assert secret_marker not in str(raised.value)
    finally:
        database.dispose()
