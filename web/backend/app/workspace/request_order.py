"""Order index refreshes and preference saves before taking the file lease."""
import asyncio
from concurrent.futures import Future
from threading import Lock


class LocalRequestOrder:
    """Run background preferences and search refreshes one at a time, alone.

    Concurrent foreground writes still compete for the nonblocking OS lease.

    Independent clients can run in different event loops. Share only a thread-safe
    completion signal and never hold the mutex across an await or filesystem I/O.
    """

    def __init__(self):
        self._guard = Lock()
        self._active = 0
        self._exclusive = False
        self._done: Future[None] = Future()

    async def enter(self, *, exclusive: bool) -> None:
        while True:
            with self._guard:
                if not self._active:
                    self._done = Future()
                    self._exclusive = exclusive
                    self._active = 1
                    return
                if not exclusive and not self._exclusive:
                    self._active += 1
                    return
                done = self._done
            # Cancelling one HTTP request must not cancel other waiters' signal.
            await asyncio.shield(asyncio.wrap_future(done))

    def leave(self) -> None:
        with self._guard:
            self._active -= 1
            if self._active:
                return
            done = self._done
        done.set_result(None)
