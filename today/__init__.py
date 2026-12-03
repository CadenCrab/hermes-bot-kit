"""today: a short "Today" list a bot keeps for the person.

Registers one tool for the bot (``today``: add, update, done, remove, list),
the bot instructions as a plugin skill, and the card's way in:
``plugin.today.api`` (plugin RPC), which the Grokbot Override's Today card in
the bot's profile panel reads. ``/today`` lists the board for a person typing
it in Hermes Desktop, the TUI or the CLI.

Nothing here reads mail, calendars or tracking pages: the bot adds what it
finds with the tools it already has, so the plugin needs no accounts.
"""

from __future__ import annotations

import json
import logging
from pathlib import Path
from typing import Any

from .board import KINDS, READ_OPS, WRITE_OPS, Board, TodayError, handle

logger = logging.getLogger(__name__)

PLUGIN_NAME = "today"
TOOLSET = "today"
# Who may read the board through the slash command (it can hold mail
# subjects): the owner's own surfaces, never a messaging platform.
READ_PLATFORMS = {"desktop", "tui", "cli"}

TODAY_TOOL = {
    "name": "today",
    "description": (
        "Keep the user's Today list: short items they should see today, shown on the Today card in "
        "Hermes Desktop (a deadline, an event, an email worth reading, a package arriving, a task). "
        "action=add pins an item (give `key` so checking again updates it instead of adding a copy); "
        "update changes one; done marks it handled; remove deletes it; list shows the board. "
        "Only add what the user would want to see; one item per thing; no secrets or codes."
    ),
    "parameters": {
        "type": "object",
        "properties": {
            "action": {"type": "string", "enum": ["add", "update", "done", "remove", "list"]},
            "id": {"type": "string", "description": "The item's id (td_...), for update, done and remove."},
            "key": {
                "type": "string",
                "description": "Your own stable id for the thing (e.g. 'canvas:assignment:123', 'mail:<message-id>', "
                "'package:<tracking number>'). add with an existing key updates that item.",
            },
            "title": {"type": "string", "description": "One short line, e.g. 'Essay draft due 11:59pm'."},
            "kind": {"type": "string", "enum": list(KINDS)},
            "detail": {"type": "string", "description": "Optional second line or two of context."},
            "due": {
                "type": "string",
                "description": "When it is due or happens: YYYY-MM-DD (all day) or an ISO date-time with offset.",
            },
            "link": {"type": "string", "description": "Optional http(s) link to open it."},
            "source": {"type": "string", "description": "Where it came from, e.g. 'Gmail', 'Canvas', 'UPS'."},
            "important": {"type": "boolean", "description": "Highlight it on the card."},
            "reopen": {"type": "boolean", "description": "With add: reopen the keyed item if it was done."},
        },
        "required": ["action"],
    },
}


def _data_dir() -> Path:
    from plugins.plugin_storage import plugin_data_dir

    return plugin_data_dir(PLUGIN_NAME)


def build_board() -> Board:
    return Board(_data_dir)


def tool_handler(board: Board):
    def run(args: dict, **kwargs: Any) -> str:
        args = args if isinstance(args, dict) else {}
        action = str(args.get("action") or "").strip().lower()
        try:
            if action == "add":
                result = board.add(args)
            elif action == "update":
                result = board.update(args)
            elif action == "done":
                result = board.set_status(args, "done")
            elif action == "remove":
                result = board.remove(args)
            elif action == "list":
                result = board.list(include_closed=False)
            else:
                result = {"ok": False, "error": "action must be add, update, done, remove or list"}
        except TodayError as exc:
            result = {"ok": False, "error": str(exc)}
        except Exception as exc:
            logger.exception("today: %s failed", action)
            result = {"ok": False, "error": f"{type(exc).__name__}: {exc}"}
        return json.dumps(result, ensure_ascii=False)

    return run


def _line(item: dict) -> str:
    due = f" (due {item['due']})" if item.get("due") else ""
    mark = "x" if item.get("status") != "open" else " "
    return f"[{mark}] {item['title']}{due}  {item['id']}"


def slash_handler(board: Board):
    def run(raw_args: str, platform: str | None = None, **kwargs: Any) -> str:
        if str(platform or "").lower() not in READ_PLATFORMS:
            return "The Today list is on the Today card in Hermes Desktop."
        listing = board.list(include_closed=False)
        lines = [f"Today ({listing['open']} open)"]
        lines += [_line(i) for i in listing["items"]] or ["Nothing on the list."]
        return "\n".join(lines)

    return run


def rpc_handler(board: Board):
    def run(params: Any, session_id: str | None = None, **kwargs: Any) -> dict:
        params = params if isinstance(params, dict) else {}
        op = str(params.get("op") or "")
        if op not in READ_OPS and op not in WRITE_OPS:
            return {"ok": False, "error": f"Unknown operation {op!r}"}
        body = {k: v for k, v in params.items() if k not in ("op", "session_id")}
        return handle(board, op, body)

    return run


def register(ctx: Any) -> None:
    board = build_board()
    ctx.register_tool(
        name=TODAY_TOOL["name"], toolset=TOOLSET, schema=TODAY_TOOL, handler=tool_handler(board),
        description=TODAY_TOOL["description"],
    )
    if callable(getattr(ctx, "register_command", None)):
        ctx.register_command("today", slash_handler(board), description="List the Today board", args_hint="")
    if callable(getattr(ctx, "register_rpc", None)):
        try:
            ctx.register_rpc("api", rpc_handler(board))
        except Exception as exc:  # pragma: no cover - older or isolated hosts
            logger.debug("today: plugin RPC unavailable: %s", exc)
    skills = Path(__file__).parent / "skills"
    if callable(getattr(ctx, "register_skill", None)) and skills.is_dir():
        for child in sorted(skills.iterdir()):
            if (child / "SKILL.md").is_file():
                ctx.register_skill(child.name, child / "SKILL.md")


__all__ = ["register", "build_board", "tool_handler", "slash_handler", "rpc_handler", "TODAY_TOOL"]
