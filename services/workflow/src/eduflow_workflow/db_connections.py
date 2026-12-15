"""Bounded connections for the long-lived services. Sessions never carry learner identity."""
import atexit
import asyncio
import os
from contextlib import asynccontextmanager, contextmanager
from functools import lru_cache

import psycopg
from psycopg_pool import AsyncConnectionPool, ConnectionPool

OPTIONS = dict(connect_timeout=5, tcp_user_timeout=20000,
               options='-c statement_timeout=15000 -c lock_timeout=3000')


@lru_cache(maxsize=4)
def _sync_pool(url):
    pool = ConnectionPool(url, min_size=0, max_size=8, max_idle=60, kwargs=OPTIONS)
    atexit.register(pool.close)
    return pool


@contextmanager
def connection(url):
    if os.environ.get('WORKFLOW_DB_POOL') == '1':
        with _sync_pool(url).connection() as conn:
            yield conn
    else:
        with psycopg.connect(url, **OPTIONS) as conn:
            yield conn


@asynccontextmanager
async def async_connection(url, **kwargs):
    if os.environ.get('WORKFLOW_DB_POOL') != '1':
        from .storage import open_connection
        async with await open_connection(url, **kwargs) as conn:
            yield conn
        return
    # Each event loop owns its pools. Checkpoint and RPC sessions require distinct settings.
    loop = asyncio.get_running_loop()
    pools = getattr(loop, '_eduflow_db_pools', None)
    if pools is None:
        pools = loop._eduflow_db_pools = {}
    key = (url, tuple(sorted(kwargs.items())))
    if key not in pools:
        pool = AsyncConnectionPool(url, min_size=0, max_size=12, max_idle=60,
                                   kwargs=kwargs, open=False)
        pools[key] = pool
        await pool.open()
    async with pools[key].connection() as conn:
        yield conn
