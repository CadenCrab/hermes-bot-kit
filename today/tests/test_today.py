"""today: the board, the bot's tool and the card's API (no Hermes needed).

    python3 -m unittest discover -s today/tests -p 'test_*.py'
"""

from __future__ import annotations

import importlib.util
import json
import sys
import tempfile
import unittest
from pathlib import Path

PLUGIN_DIR = Path(__file__).resolve().parents[1]


def _load_package():
    spec = importlib.util.spec_from_file_location(
        "today_plugin", PLUGIN_DIR / "__init__.py", submodule_search_locations=[str(PLUGIN_DIR)]
    )
    mod = importlib.util.module_from_spec(spec)
    sys.modules["today_plugin"] = mod
    spec.loader.exec_module(mod)
    return mod


plugin = _load_package()
board_mod = sys.modules["today_plugin.board"]


class Clock:
    def __init__(self, t=1_800_000_000.0):
        self.t = t

    def __call__(self):
        return self.t


class FakeCtx:
    def __init__(self):
        self.tools, self.commands, self.rpcs, self.skills = {}, {}, {}, {}

    def register_tool(self, name, toolset, schema, handler, description=""):
        self.tools[name] = handler

    def register_command(self, name, handler, description="", args_hint=""):
        self.commands[name] = handler

    def register_rpc(self, name, handler):
        self.rpcs[name] = handler

    def register_skill(self, name, path):
        self.skills[name] = path


class BoardTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.clock = Clock()
        self.board = board_mod.Board(Path(self.tmp.name), clock=self.clock)
        self.tool = plugin.tool_handler(self.board)
        self.rpc = plugin.rpc_handler(self.board)

    def tearDown(self):
        self.tmp.cleanup()

    def call(self, **args):
        return json.loads(self.tool(args))

    def test_add_list_and_key_updates_in_place(self):
        a = self.call(action="add", title="Essay due", kind="deadline", due="2027-01-15", key="canvas:1", source="Canvas")
        self.assertTrue(a["ok"])
        self.assertRegex(a["item"]["id"], r"^td_[0-9a-f]{12}$")
        b = self.call(action="add", title="Essay due 11:59pm", kind="deadline", due="2027-01-15", key="canvas:1")
        self.assertTrue(b["updated"])
        self.assertEqual(b["item"]["id"], a["item"]["id"])
        listing = self.rpc({"op": "list"})
        self.assertEqual([i["title"] for i in listing["items"]], ["Essay due 11:59pm"])
        self.assertEqual(listing["open"], 1)

    def test_order_due_first_then_undated(self):
        self.call(action="add", title="Note", kind="note")
        self.call(action="add", title="Later", kind="event", due="2027-02-01")
        self.call(action="add", title="Sooner", kind="deadline", due="2027-01-10T09:00:00-05:00")
        titles = [i["title"] for i in self.rpc({"op": "list"})["items"]]
        self.assertEqual(titles, ["Sooner", "Later", "Note"])

    def test_card_done_undo_dismiss_and_closed_items_age_out(self):
        item = self.call(action="add", title="Package arrives", kind="package")["item"]
        self.assertEqual(self.rpc({"op": "done", "id": item["id"]})["item"]["status"], "done")
        self.assertEqual(self.rpc({"op": "list"})["open"], 0)
        self.assertEqual(len(self.rpc({"op": "list"})["items"]), 1)  # still shown for a day, for undo
        self.assertEqual(self.rpc({"op": "reopen", "id": item["id"]})["item"]["status"], "open")
        self.rpc({"op": "dismiss", "id": item["id"]})
        self.clock.t += board_mod.SHOW_CLOSED_S + 1
        self.assertEqual(self.rpc({"op": "list"})["items"], [])
        self.clock.t += board_mod.KEEP_CLOSED_S
        self.call(action="add", title="Other", kind="note")
        raw = json.loads(self.board.path.read_text())
        self.assertEqual([i["title"] for i in raw["items"]], ["Other"])

    def test_refuses_bad_input(self):
        self.assertFalse(self.call(action="add", title="", kind="note")["ok"])
        self.assertFalse(self.call(action="add", title="x", kind="spam")["ok"])
        self.assertFalse(self.call(action="add", title="x", due="tomorrow")["ok"])
        self.assertFalse(self.call(action="add", title="x", due="2027-01-10T09:00:00")["ok"])
        self.assertFalse(self.call(action="add", title="x", link="javascript:alert(1)")["ok"])
        self.assertFalse(self.call(action="add", title="x" * 200)["ok"])
        self.assertFalse(self.call(action="done", id="td_000000000000")["ok"])
        self.assertFalse(self.call(action="fly")["ok"])
        self.assertFalse(self.rpc({"op": "add", "title": "card cannot add"})["ok"])

    def test_update_and_remove(self):
        item = self.call(action="add", title="Call dentist", kind="task", key="t1")["item"]
        upd = self.call(action="update", key="t1", title="Call dentist before 5", important=True)
        self.assertEqual(upd["item"]["title"], "Call dentist before 5")
        self.assertTrue(upd["item"]["important"])
        self.assertTrue(self.call(action="remove", id=item["id"])["ok"])
        self.assertEqual(self.rpc({"op": "list"})["items"], [])

    def test_corrupt_file_reads_as_empty(self):
        self.board.path.parent.mkdir(parents=True, exist_ok=True)
        self.board.path.write_text("{not json")
        self.assertEqual(self.rpc({"op": "list"})["items"], [])

    def test_slash_only_on_owner_surfaces(self):
        self.call(action="add", title="Essay due", kind="deadline", due="2027-01-15")
        slash = plugin.slash_handler(self.board)
        self.assertIn("Essay due", slash("", platform="desktop"))
        self.assertNotIn("Essay due", slash("", platform="slack"))
        self.assertNotIn("Essay due", slash("", platform=None))

    def test_register(self):
        ctx = FakeCtx()
        plugin.register(ctx)
        self.assertIn("today", ctx.tools)
        self.assertIn("api", ctx.rpcs)
        self.assertIn("today", ctx.commands)
        self.assertIn("today", ctx.skills)


if __name__ == "__main__":
    unittest.main()
