"""The Today board: short items a bot pins for the person (a deadline, an email
worth reading, a package arriving), kept in the profile's plugin data dir as
one JSON file. No network, no accounts: bots fill it from whatever they
already check (mail, calendar, school portals, tracking pages), and the
Grokbot Override shows it as the Today card in the bot's profile panel.
"""

from __future__ import annotations

import contextlib
import json
import os
import re
import secrets
import tempfile
import time
from datetime import date, datetime, timezone
from pathlib import Path
from typing import Any, Callable, Iterator

KINDS = ("deadline", "event", "email", "package", "task", "reminder", "note")
STATUSES = ("open", "done", "dismissed")
MAX_ITEMS = 200
MAX_TITLE = 140
MAX_DETAIL = 500
MAX_SOURCE = 60
MAX_KEY = 120
# Done or dismissed items stay listed for a day (so "done" can be undone),
# and are forgotten after a week.
SHOW_CLOSED_S = 24 * 3600
KEEP_CLOSED_S = 7 * 24 * 3600
ID_RE = re.compile(r"^td_[0-9a-f]{12}$")
DATE_RE = re.compile(r"^\d{4}-\d{2}-\d{2}$")


class TodayError(ValueError):
    """A request the board refuses; the message is shown as is."""


def now() -> float:
    return time.time()


def _text(value: Any, field: str, limit: int, required: bool = False) -> str:
    text = " ".join(str(value or "").split()) if field != "detail" else str(value or "").replace("\r\n", "\n").strip()
    if required and not text:
        raise TodayError(f"{field} is required")
    if len(text) > limit:
        raise TodayError(f"{field} is longer than {limit} characters")
    return text


def clean_due(value: Any) -> str:
    """A date (YYYY-MM-DD, all day) or an ISO date-time with a UTC offset."""
    text = str(value or "").strip()
    if not text:
        return ""
    if DATE_RE.match(text):
        try:
            date.fromisoformat(text)
        except ValueError:
            raise TodayError("due is not a real date") from None
        return text
    try:
        parsed = datetime.fromisoformat(text.replace("Z", "+00:00"))
    except ValueError:
        raise TodayError("due must be YYYY-MM-DD or an ISO date-time like 2026-12-04T17:00:00-05:00") from None
    if parsed.tzinfo is None:
        raise TodayError("due needs a UTC offset (for example -05:00 or Z), or use a plain date")
    return parsed.isoformat()


def clean_link(value: Any) -> str:
    text = str(value or "").strip()
    if not text:
        return ""
    if not re.match(r"^https?://[^\s]+$", text, re.I) or len(text) > 2000:
        raise TodayError("link must be an http(s) URL")
    return text


def due_ms(item: dict) -> float | None:
    due = item.get("due") or ""
    if not due:
        return None
    if DATE_RE.match(due):
        # An all-day item sorts at the end of its day, local time.
        return datetime.fromisoformat(due + "T23:59:00").timestamp() * 1000
    return datetime.fromisoformat(due).timestamp() * 1000


def _atomic_write(path: Path, data: Any) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    fd, tmp = tempfile.mkstemp(prefix=path.name + ".", suffix=".tmp", dir=str(path.parent))
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as handle:
            json.dump(data, handle, ensure_ascii=False, indent=2, sort_keys=True)
            handle.flush()
            os.fsync(handle.fileno())
        os.replace(tmp, path)
    except BaseException:
        with contextlib.suppress(OSError):
            os.unlink(tmp)
        raise


@contextlib.contextmanager
def _locked(path: Path, timeout: float = 5.0) -> Iterator[None]:
    path.parent.mkdir(parents=True, exist_ok=True)
    handle = open(path, "a+b")
    try:
        if os.name == "nt":  # pragma: no cover - Windows only
            import msvcrt

            deadline = time.monotonic() + timeout
            while True:
                try:
                    handle.seek(0)
                    msvcrt.locking(handle.fileno(), msvcrt.LK_NBLCK, 1)
                    break
                except OSError:
                    if time.monotonic() > deadline:
                        raise TodayError("The Today board is busy; try again")
                    time.sleep(0.05)
            try:
                yield
            finally:
                handle.seek(0)
                msvcrt.locking(handle.fileno(), msvcrt.LK_UNLCK, 1)
        else:
            import fcntl

            deadline = time.monotonic() + timeout
            while True:
                try:
                    fcntl.flock(handle.fileno(), fcntl.LOCK_EX | fcntl.LOCK_NB)
                    break
                except OSError:
                    if time.monotonic() > deadline:
                        raise TodayError("The Today board is busy; try again")
                    time.sleep(0.05)
            try:
                yield
            finally:
                fcntl.flock(handle.fileno(), fcntl.LOCK_UN)
    finally:
        handle.close()


class Board:
    def __init__(self, root: Callable[[], Path] | Path, clock: Callable[[], float] = now):
        self._root = root
        self._clock = clock

    @property
    def path(self) -> Path:
        root = self._root() if callable(self._root) else self._root
        return Path(root) / "today.json"

    def _read(self) -> list[dict]:
        try:
            data = json.loads(self.path.read_text(encoding="utf-8"))
        except FileNotFoundError:
            return []
        except (OSError, ValueError):
            return []
        items = data.get("items") if isinstance(data, dict) else None
        return [i for i in items if isinstance(i, dict) and ID_RE.match(str(i.get("id") or ""))] if isinstance(items, list) else []

    def _prune(self, items: list[dict]) -> list[dict]:
        t = self._clock()
        kept = [i for i in items if i.get("status") == "open" or t - float(i.get("closed_at") or t) < KEEP_CLOSED_S]
        if len(kept) > MAX_ITEMS:
            # Forget the oldest closed items first, then the oldest open ones.
            kept.sort(key=lambda i: (i.get("status") == "open", float(i.get("updated") or 0)))
            kept = kept[len(kept) - MAX_ITEMS:]
        return kept

    @contextlib.contextmanager
    def _change(self) -> Iterator[list[dict]]:
        with _locked(self.path.with_suffix(".lock")):
            items = self._read()
            yield items
            _atomic_write(self.path, {"version": 1, "items": self._prune(items)})

    def _find(self, items: list[dict], ref: dict) -> dict:
        item_id = str(ref.get("id") or "").strip()
        key = _text(ref.get("key"), "key", MAX_KEY)
        for item in items:
            if (item_id and item["id"] == item_id) or (key and item.get("key") == key):
                return item
        raise TodayError("No such Today item (give its id or key)")

    def add(self, args: dict, bot: str = "") -> dict:
        """Add an item, or update the open one with the same key."""
        title = _text(args.get("title"), "title", MAX_TITLE, required=True)
        kind = str(args.get("kind") or "note").strip().lower()
        if kind not in KINDS:
            raise TodayError(f"kind must be one of: {', '.join(KINDS)}")
        fields = {
            "title": title,
            "kind": kind,
            "detail": _text(args.get("detail"), "detail", MAX_DETAIL),
            "due": clean_due(args.get("due")),
            "link": clean_link(args.get("link")),
            "source": _text(args.get("source"), "source", MAX_SOURCE),
            "important": bool(args.get("important")),
        }
        key = _text(args.get("key"), "key", MAX_KEY)
        t = self._clock()
        with self._change() as items:
            existing = next((i for i in items if key and i.get("key") == key), None)
            if existing:
                existing.update(fields, updated=t)
                if existing.get("status") != "open" and args.get("reopen"):
                    existing.update(status="open", closed_at=None)
                return {"ok": True, "item": dict(existing), "updated": True}
            if sum(1 for i in items if i.get("status") == "open") >= MAX_ITEMS:
                raise TodayError(f"The Today board is full ({MAX_ITEMS} open items); mark some done first")
            item = {"id": "td_" + secrets.token_hex(6), "key": key, "status": "open", "bot": bot,
                    "created": t, "updated": t, "closed_at": None, **fields}
            items.append(item)
            return {"ok": True, "item": dict(item), "updated": False}

    def update(self, args: dict) -> dict:
        with self._change() as items:
            item = self._find(items, args)
            if "title" in args:
                item["title"] = _text(args.get("title"), "title", MAX_TITLE, required=True)
            if "kind" in args:
                kind = str(args.get("kind") or "").strip().lower()
                if kind not in KINDS:
                    raise TodayError(f"kind must be one of: {', '.join(KINDS)}")
                item["kind"] = kind
            for field, limit in (("detail", MAX_DETAIL), ("source", MAX_SOURCE)):
                if field in args:
                    item[field] = _text(args.get(field), field, limit)
            if "due" in args:
                item["due"] = clean_due(args.get("due"))
            if "link" in args:
                item["link"] = clean_link(args.get("link"))
            if "important" in args:
                item["important"] = bool(args.get("important"))
            item["updated"] = self._clock()
            return {"ok": True, "item": dict(item)}

    def set_status(self, args: dict, status: str) -> dict:
        if status not in STATUSES:
            raise TodayError("unknown status")
        with self._change() as items:
            item = self._find(items, args)
            t = self._clock()
            item.update(status=status, updated=t, closed_at=None if status == "open" else t)
            return {"ok": True, "item": dict(item)}

    def remove(self, args: dict) -> dict:
        with self._change() as items:
            item = self._find(items, args)
            items.remove(item)
            return {"ok": True, "removed": item["id"]}

    def list(self, include_closed: bool = True) -> dict:
        t = self._clock()
        items = self._prune(self._read())
        shown = [i for i in items if i.get("status") == "open"
                 or (include_closed and t - float(i.get("closed_at") or t) < SHOW_CLOSED_S)]

        def order(i: dict):
            due = due_ms(i)
            return (i.get("status") != "open", due is None, due or 0, not i.get("important"), -float(i.get("created") or 0))

        shown.sort(key=order)
        return {"ok": True, "now": t, "items": [dict(i) for i in shown],
                "open": sum(1 for i in items if i.get("status") == "open")}


READ_OPS = {"list"}
WRITE_OPS = {"done", "reopen", "dismiss", "remove"}


def handle(board: Board, op: str, params: dict) -> dict:
    """The card's operations: read the board, and mark an item done, undone
    or dismissed (or remove it). Adding stays with the bot's tool."""
    try:
        if op == "list":
            return board.list(include_closed=params.get("include_closed", True) is not False)
        if op == "done":
            return board.set_status(params, "done")
        if op == "reopen":
            return board.set_status(params, "open")
        if op == "dismiss":
            return board.set_status(params, "dismissed")
        if op == "remove":
            return board.remove(params)
        return {"ok": False, "error": f"Unknown operation {op!r}"}
    except TodayError as exc:
        return {"ok": False, "error": str(exc)}
