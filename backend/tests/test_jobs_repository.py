"""Tests for jobs repository.

Tests create, claim, finish, and query operations for notification jobs.
"""

import pytest
from datetime import datetime, timezone


def _make_job(id=1, chat_id=-1001234567890, snapshot_id=1, kind="periodic",
              slot_key="periodic:2026-12-01T09:50:00+00:00", status="pending",
              payload=None, attempts=0, created_at=None, updated_at=None):
    return {
        "id": id,
        "chat_id": chat_id,
        "snapshot_id": snapshot_id,
        "kind": kind,
        "slot_key": slot_key,
        "status": status,
        "payload": payload or {"type": "periodic", "snapshot_id": snapshot_id},
        "attempts": attempts,
        "created_at": created_at or datetime.now(timezone.utc),
        "updated_at": updated_at or datetime.now(timezone.utc),
        "last_error": None,
        "lease_until": None,
        "sent_at": None,
        "next_attempt_at": None,
    }


class _Cursor:
    def __init__(self, rows=None):
        self.rows = list(rows) if rows else []
        self.executions = []
        self._rowcount = 0

    def execute(self, query, *args, **kwargs):
        self.executions.append((query, args))
        # Simulate RETURNING clauses for testing
        if "RETURNING" in query:
            if "LIMIT" in query and "SKIP LOCKED" in query:
                # claim_jobs: return claimed jobs
                self.rows = [r for r in self.rows if r.get("status") in ("pending", "retry")]
            elif "RETURNING id" in query:
                # create_job: return new id
                new_id = len(self.executions)  # Simulate auto-increment
                self.rows = [{"id": new_id + 100}]
            elif "RETURNING *" in query:
                # finish_job: return updated row
                pass

    def fetchone(self):
        return self.rows[0] if self.rows else None

    def fetchall(self):
        return list(self.rows)


class _Conn:
    def __init__(self, cursor):
        self._cursor = cursor
        self.committed = False

    def cursor(self, *args, **kwargs):
        return self._cursor

    def commit(self):
        self.committed = True

    def close(self):
        pass


@pytest.fixture
def cursor():
    return _Cursor()


@pytest.fixture
def conn(cursor):
    return _Conn(cursor)


class TestCreateJob:
    def test_creates_job_and_returns_id(self, monkeypatch, conn, cursor):
        monkeypatch.setattr("app.repositories.jobs.get_db", lambda: conn)
        monkeypatch.setattr("app.repositories.jobs.MAX_ATTEMPTS", 3)

        from app.repositories.jobs import create_job

        job_id = create_job(
            chat_id=-1001234567890,
            snapshot_id=1,
            kind="periodic",
            slot_key="periodic:2026-12-01T09:50:00+00:00",
            payload={"type": "periodic", "snapshot_id": 1},
        )

        assert job_id is not None
        assert job_id > 100
        conn.committed
        assert any("notification_jobs" in e[0] for e in cursor.executions)

    def test_avoids_duplicate_slot(self, monkeypatch, conn, cursor):
        # Simulate ON CONFLICT DO NOTHING by returning no rows
        cursor.rows = []
        monkeypatch.setattr("app.repositories.jobs.get_db", lambda: conn)

        from app.repositories.jobs import create_job

        job_id = create_job(
            chat_id=-1001234567890,
            snapshot_id=1,
            kind="periodic",
            slot_key="periodic:2026-12-01T09:50:00+00:00",
            payload={"type": "periodic", "snapshot_id": 1},
        )

        assert job_id is None


class TestCreateJobsForChat:
    def test_returns_true_when_created(self, monkeypatch, conn, cursor):
        monkeypatch.setattr("app.repositories.jobs.get_db", lambda: conn)

        from app.repositories.jobs import create_jobs_for_chat

        result = create_jobs_for_chat(
            chat_id=-1001234567890,
            snapshot_id=1,
            kind="periodic",
            slot_key="periodic:2026-12-01T09:50:00+00:00",
            payload={"type": "periodic", "snapshot_id": 1},
        )

        assert result is True

    def test_returns_false_when_exists(self, monkeypatch, conn, cursor):
        cursor.rows = []  # ON CONFLICT returns nothing
        monkeypatch.setattr("app.repositories.jobs.get_db", lambda: conn)

        from app.repositories.jobs import create_jobs_for_chat

        result = create_jobs_for_chat(
            chat_id=-1001234567890,
            snapshot_id=1,
            kind="periodic",
            slot_key="periodic:2026-12-01T09:50:00+00:00",
            payload={"type": "periodic", "snapshot_id": 1},
        )

        assert result is False


class TestClaimJobs:
    def test_claims_due_jobs(self, monkeypatch, conn, cursor):
        rows = [
            _make_job(id=1, status="pending"),
            _make_job(id=2, status="pending"),
        ]
        cursor.rows = rows
        monkeypatch.setattr("app.repositories.jobs.get_db", lambda: conn)

        from app.repositories.jobs import claim_jobs

        claimed = claim_jobs(limit=5)

        assert len(claimed) == 2
        assert all(j["status"] == "sending" for j in claimed)

    def test_returns_empty_when_no_due_jobs(self, monkeypatch, conn, cursor):
        cursor.rows = []
        monkeypatch.setattr("app.repositories.jobs.get_db", lambda: conn)

        from app.repositories.jobs import claim_jobs

        claimed = claim_jobs(limit=5)

        assert claimed == []


class TestFinishJob:
    def test_marks_job_as_sent(self, monkeypatch, conn, cursor):
        cursor.rows = [{"attempts": 0}]
        monkeypatch.setattr("app.repositories.jobs.get_db", lambda: conn)

        from app.repositories.jobs import finish_job

        result = finish_job(job_id=1, success=True)

        assert result["status"] == "sent"
        assert result["job_id"] == 1
        conn.committed

    def test_marks_job_as_failed_when_max_attempts(self, monkeypatch, conn, cursor):
        cursor.rows = [{"attempts": 3}]
        monkeypatch.setattr("app.repositories.jobs.get_db", lambda: conn)
        monkeypatch.setattr("app.repositories.jobs.MAX_ATTEMPTS", 3)

        from app.repositories.jobs import finish_job

        result = finish_job(
            job_id=1,
            success=False,
            error="403: chat not found",
        )

        assert result["status"] == "failed"

    def test_marks_job_as_retry_when_under_max_attempts(self, monkeypatch, conn, cursor):
        cursor.rows = [{"attempts": 1}]
        monkeypatch.setattr("app.repositories.jobs.get_db", lambda: conn)
        monkeypatch.setattr("app.repositories.jobs.MAX_ATTEMPTS", 3)

        from app.repositories.jobs import finish_job

        result = finish_job(
            job_id=1,
            success=False,
            error="network error",
        )

        assert result["status"] == "retry"


class TestGetPendingCount:
    def test_returns_count(self, monkeypatch, conn, cursor):
        cursor.rows = [{"count": 5}]
        monkeypatch.setattr("app.repositories.jobs.get_db", lambda: conn)

        from app.repositories.jobs import get_pending_count

        count = get_pending_count()

        assert count == 5


class TestGetRecentJobs:
    def test_returns_recent_jobs(self, monkeypatch, conn, cursor):
        rows = [
            _make_job(id=1, username="user1", chat_type="private"),
            _make_job(id=2, username="user2", chat_type="group"),
        ]
        cursor.rows = rows
        monkeypatch.setattr("app.repositories.jobs.get_db", lambda: conn)
        monkeypatch.setattr("app.repositories.jobs.MAX_ATTEMPTS", 3)

        from app.repositories.jobs import get_recent_jobs

        jobs = get_recent_jobs(limit=50)

        assert len(jobs) == 2
        assert jobs[0]["id"] == 1


class TestCleanupOldJobs:
    def test_deletes_old_jobs(self, monkeypatch, conn, cursor):
        cursor._rowcount = 10
        monkeypatch.setattr("app.repositories.jobs.get_db", lambda: conn)

        from app.repositories.jobs import cleanup_old_jobs

        deleted = cleanup_old_jobs(age_days=14)

        assert deleted == 10
        conn.committed

    def test_returns_zero_when_none_to_delete(self, monkeypatch, conn, cursor):
        cursor._rowcount = 0
        monkeypatch.setattr("app.repositories.jobs.get_db", lambda: conn)

        from app.repositories.jobs import cleanup_old_jobs

        deleted = cleanup_old_jobs(age_days=14)

        assert deleted == 0
