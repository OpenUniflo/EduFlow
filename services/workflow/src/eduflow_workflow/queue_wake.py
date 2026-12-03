"""Use a commit notification to wake idle workers. The leased SQL queue stays authoritative."""
import asyncio
import time
from contextlib import aclosing

import psycopg


class QueueWake:
    def __init__(self, url, enabled):
        self.url = url
        self.enabled = enabled
        self.conn = None
        self.next_attempt = 0.0

    async def connect(self):
        if not self.enabled or self.conn or time.monotonic() < self.next_attempt:
            return
        try:
            self.conn = await psycopg.AsyncConnection.connect(self.url, autocommit=True, connect_timeout=2)
            await self.conn.execute("listen eduflow_workflow_ready")
        except psycopg.Error:
            await self.close()
            self.next_attempt = time.monotonic() + 15

    async def wait(self, fallback):
        if self.conn is None:
            await asyncio.sleep(fallback)
            return
        try:
            # Also rescan after a timeout for visibility expiry or a missed wake-up.
            async with aclosing(self.conn.notifies(timeout=fallback, stop_after=1)) as notifications:
                async for _ in notifications:
                    break
        except psycopg.Error:
            await self.close()
            self.next_attempt = time.monotonic() + 15
            await asyncio.sleep(fallback)

    async def close(self):
        if self.conn is not None:
            await self.conn.close()
            self.conn = None
