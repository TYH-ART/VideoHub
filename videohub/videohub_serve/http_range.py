from __future__ import annotations

from dataclasses import dataclass
from typing import Sequence


MAX_RANGE_DIGITS = 20


def _parse_range_int(raw_digits: str) -> int | None:
    if (
        not raw_digits
        or len(raw_digits) > MAX_RANGE_DIGITS
        or not (raw_digits.isascii() and raw_digits.isdigit())
    ):
        return None
    return int(raw_digits)


@dataclass(frozen=True)
class ByteRange:
    start: int
    end: int

    @property
    def length(self) -> int:
        return self.end - self.start + 1


@dataclass(frozen=True)
class RangeOutcome:
    kind: str
    byte_range: ByteRange | None = None


def parse_single_range(
    range_headers: Sequence[str],
    file_size: int,
) -> RangeOutcome:
    if not range_headers or len(range_headers) > 1:
        return RangeOutcome(kind="full")

    raw_header = range_headers[0].strip()
    if "=" not in raw_header:
        return RangeOutcome(kind="full")

    unit, spec = raw_header.split("=", 1)
    if unit.strip().lower() != "bytes":
        return RangeOutcome(kind="full")

    spec = spec.strip()
    if not spec or "," in spec:
        return RangeOutcome(kind="full")

    if "-" not in spec:
        return RangeOutcome(kind="unsatisfiable")

    start_str, end_str = spec.split("-", 1)
    start_str = start_str.strip()
    end_str = end_str.strip()

    if not start_str and not end_str:
        return RangeOutcome(kind="unsatisfiable")

    if file_size <= 0:
        return RangeOutcome(kind="unsatisfiable")

    if not start_str:
        suffix_length = _parse_range_int(end_str)
        if suffix_length is None or suffix_length <= 0:
            return RangeOutcome(kind="unsatisfiable")
        start = max(0, file_size - suffix_length)
        return RangeOutcome(
            kind="partial",
            byte_range=ByteRange(start=start, end=file_size - 1),
        )

    start = _parse_range_int(start_str)
    if start is None or start >= file_size:
        return RangeOutcome(kind="unsatisfiable")

    if not end_str:
        return RangeOutcome(
            kind="partial",
            byte_range=ByteRange(start=start, end=file_size - 1),
        )

    end = _parse_range_int(end_str)
    if end is None or start > end:
        return RangeOutcome(kind="unsatisfiable")

    return RangeOutcome(
        kind="partial",
        byte_range=ByteRange(start=start, end=min(end, file_size - 1)),
    )
