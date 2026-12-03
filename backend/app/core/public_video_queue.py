"""Bounded per-process video read admission; other catalog reads never enter this queue."""

import asyncio
from contextlib import asynccontextmanager


class VideoQueueBusy(RuntimeError):
    pass


class VideoRequestGone(RuntimeError):
    pass


class PublicVideoQueue:
    def __init__(self, *, active=2, capacity=64, wait_seconds=20):
        if not 1 <= active <= capacity <= 128 or not 0 < wait_seconds <= 20:
            raise ValueError("A small bounded video queue is required")
        self.capacity, self.wait_seconds, self.pending = capacity, wait_seconds, 0
        self._slots = asyncio.Semaphore(active)

    @asynccontextmanager
    async def slot(self, request):
        if self.pending >= self.capacity:
            raise VideoQueueBusy
        self.pending += 1
        acquired = False
        try:
            if await request.is_disconnected():
                raise VideoRequestGone
            try:
                async with asyncio.timeout(self.wait_seconds):
                    await self._slots.acquire()
                    acquired = True
            except TimeoutError as error:
                raise VideoQueueBusy from error
            if await request.is_disconnected():
                raise VideoRequestGone
            yield
        finally:
            if acquired:
                self._slots.release()
            self.pending -= 1
