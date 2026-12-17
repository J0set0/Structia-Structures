"""Limitación de peticiones por ventana fija. Usa Redis si está configurado (varios procesos);
en su defecto, memoria local del proceso."""
from __future__ import annotations

import logging
import threading
import time

from .config import get_settings
from .errors import TooManyRequests

log = logging.getLogger("structia")


class RateLimiter:
    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._memory: dict[str, tuple[int, float]] = {}
        self._redis = None
        url = get_settings().redis_url
        if url:
            try:
                import redis

                self._redis = redis.Redis.from_url(url, socket_timeout=0.5, socket_connect_timeout=0.5)
                self._redis.ping()
            except Exception as exc:  # pragma: no cover - depende del entorno
                log.warning("Redis no disponible para rate limiting (%s); se usa memoria local", exc)
                self._redis = None

    def hit(self, key: str, limit: int, window_seconds: int = 60) -> None:
        """Registra una petición y lanza 429 si se supera el límite."""
        if limit <= 0:
            return
        bucket = f"rl:{key}:{int(time.time() // window_seconds)}"
        count = None
        if self._redis is not None:
            try:
                pipe = self._redis.pipeline()
                pipe.incr(bucket)
                pipe.expire(bucket, window_seconds + 1)
                count = int(pipe.execute()[0])
            except Exception:  # pragma: no cover
                count = None
        if count is None:
            now = time.time()
            with self._lock:
                current, expires = self._memory.get(bucket, (0, now + window_seconds))
                count = current + 1
                self._memory[bucket] = (count, expires)
                if len(self._memory) > 5000:
                    for k in [k for k, (_, exp) in self._memory.items() if exp < now]:
                        self._memory.pop(k, None)
        if count > limit:
            raise TooManyRequests("Demasiadas peticiones. Inténtelo de nuevo en un minuto.")

    def reset(self) -> None:
        with self._lock:
            self._memory.clear()


_limiter: RateLimiter | None = None


def get_limiter() -> RateLimiter:
    global _limiter
    if _limiter is None:
        _limiter = RateLimiter()
    return _limiter
