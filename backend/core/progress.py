"""Smoothed ETA and transfer-rate utilities for Elnor background jobs."""

from __future__ import annotations

import time
from typing import Optional


class EtaTracker:
    """Exponential moving average ETA estimator over completed work units."""

    def __init__(self, alpha: float = 0.25) -> None:
        self.alpha = max(0.05, min(0.9, float(alpha)))
        self.ema_unit_seconds: Optional[float] = None
        self.completed_units: int = 0
        self.started_monotonic: float = time.monotonic()

    def elapsed_seconds(self) -> float:
        return round(max(0.0, time.monotonic() - self.started_monotonic), 2)

    def record_unit(self, duration_seconds: float) -> None:
        clean_dur = max(0.005, float(duration_seconds))
        self.completed_units += 1
        if self.ema_unit_seconds is None:
            self.ema_unit_seconds = clean_dur
        else:
            self.ema_unit_seconds = (
                self.alpha * clean_dur + (1.0 - self.alpha) * self.ema_unit_seconds
            )

    def eta_seconds(self, completed: int, total: int) -> Optional[int]:
        if completed < 1 or total <= 0 or self.ema_unit_seconds is None:
            return None
        remaining = max(0, int(total) - int(completed))
        if remaining == 0:
            return 0
        return max(0, int(round(remaining * self.ema_unit_seconds)))


class ByteRateTracker:
    """EMA transfer-rate and remaining-time estimator for model downloads."""

    def __init__(self, alpha: float = 0.25) -> None:
        self.alpha = max(0.05, min(0.9, float(alpha)))
        self.ema_bps: Optional[float] = None
        self._last_time: float = time.monotonic()
        self._last_bytes: int = 0

    def update(
        self, downloaded_bytes: int, total_bytes: int
    ) -> tuple[Optional[float], Optional[int]]:
        now = time.monotonic()
        dt = now - self._last_time
        db = downloaded_bytes - self._last_bytes
        if dt >= 0.35 and db > 0:
            inst_bps = db / dt
            if self.ema_bps is None:
                self.ema_bps = inst_bps
            else:
                self.ema_bps = self.alpha * inst_bps + (1.0 - self.alpha) * self.ema_bps
            self._last_time = now
            self._last_bytes = downloaded_bytes

        eta: Optional[int] = None
        if self.ema_bps and self.ema_bps > 1024 and total_bytes > downloaded_bytes:
            eta = max(1, int(round((total_bytes - downloaded_bytes) / self.ema_bps)))
        elif total_bytes > 0 and downloaded_bytes >= total_bytes:
            eta = 0

        speed = round(self.ema_bps, 1) if self.ema_bps is not None else None
        return speed, eta
