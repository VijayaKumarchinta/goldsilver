"""WSGI entry point for Render deployment.

Exposes the Flask app and starts the scheduler under a leader lock.
"""

import logging
import os

from app import create_app, socketio
from app.config import Config
from app.scheduler.jobs import _acquire_update_lock, _release_update_lock
from app.scheduler.manager import start_scheduler, shutdown_scheduler

logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s %(levelname)s %(name)s: %(message)s",
)

# Create the app without starting the scheduler automatically
app = create_app(start_sched=False)


def run_with_leader_lock():
    """Start the scheduler only if this instance holds the leader lock."""
    lock_conn = _acquire_update_lock()
    if lock_conn is None:
        logging.warning("Another instance holds the leader lock; scheduler not started")
        return False

    try:
        from app.scheduler.manager import start_scheduler, running

        scheduler = start_scheduler()
        logging.info("Scheduler started under leader lock")
        return True
    except Exception:
        logging.exception("Failed to start scheduler")
        return False
    finally:
        _release_update_lock(lock_conn)


# For development: start scheduler immediately
if os.getenv("DEV_MODE") == "1":
    run_with_leader_lock()

# For production with gunicorn: use post_worker_init hook
def post_worker_init(worker):
    """Gunicorn hook: start scheduler after worker initializes."""
    run_with_leader_lock()


# Socket.IO needs to be served with simple-websocket for threading support
if __name__ == "__main__":
    import os

    # For direct run (local dev)
    port = int(os.getenv("PORT", 5000))
    host = os.getenv("HOST", "0.0.0.0")

    # In dev mode, start scheduler
    if os.getenv("DEV_MODE") == "1":
        run_with_leader_lock()

    socketio.run(
        app,
        host=host,
        port=port,
        debug=os.getenv("FLASK_DEBUG", "0") == "1",
    )
