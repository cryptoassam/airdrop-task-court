"""Direct tests for contracts/task_court.py using the local SDK mock.

Run:  python -m unittest discover -s tests -v
"""

import importlib.util
import json
import pathlib
import sys
import unittest

sys.path.insert(0, str(pathlib.Path(__file__).parent))
import genlayer_mock  # noqa: E402

genlayer_mock.install()
STATE = genlayer_mock.STATE
UserError = genlayer_mock.UserError

_spec = importlib.util.spec_from_file_location(
    "task_court", pathlib.Path(__file__).parent.parent / "contracts" / "task_court.py"
)
tc = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(tc)

ESCROW = "0x" + "e" * 40
PROJECT = "0x" + "1" * 40
HUNTER = "0x" + "2" * 40
FUND_TX = "0x" + "f" * 64
PAY_TX = "0x" + "b" * 64
TWEET = "https://x.com/AirdropNxt/status/1234567890123"
RULE = "Quote our launch tweet, tag @ProjectX, at least 15 original words."


def transfers(*items):
    return json.dumps({"items": [
        {
            "token": {"address_hash": tc.USDC_BASE_SEPOLIA},
            "from": {"hash": f},
            "to": {"hash": t},
            "total": {"value": str(v), "decimals": "6"},
        }
        for f, t, v in items
    ]})


def tx_url(h):
    return f"{tc.BLOCKSCOUT_API}/transactions/{h}/token-transfers"


def tweet_json(text, handle="AirdropNxt"):
    return json.dumps({"code": 200, "tweet": {
        "text": text,
        "created_at": "Thu Dec 03 10:00:00 +0000 2026",
        "author": {"screen_name": handle, "joined": "Sat Sep 01 00:00:00 +0000 2018", "followers": 5200},
        "quote": {"url": "https://x.com/ProjectX/status/999", "text": "We are live"},
    }})


class TaskCourtTest(unittest.TestCase):
    def setUp(self):
        STATE.__init__()
        self.c = tc.TaskCourt(ESCROW)
        STATE.web_routes[tx_url(FUND_TX)] = transfers((PROJECT, ESCROW, 5_000_000))

    def fund(self, task_id="task-1"):
        self.c.create_task(task_id, "Quote our launch tweet", RULE, FUND_TX)

    def queue_verdicts(self, verdict, n=None):
        n = n if n is not None else STATE.validators + 1
        for _ in range(n):
            STATE.llm_answers.append({"verdict": verdict, "reason": "checked"})

    # --- funding --------------------------------------------------------

    def test_create_task_reads_payment_from_chain(self):
        self.fund()
        t = self.c.get_task("task-1")
        self.assertEqual(t["reward"], 5_000_000)
        self.assertEqual(t["funder"], PROJECT)
        self.assertEqual(t["status"], tc.OPEN)

    def test_payment_to_wrong_address_is_rejected(self):
        STATE.web_routes[tx_url(FUND_TX)] = transfers((PROJECT, "0x" + "9" * 40, 5_000_000))
        with self.assertRaises(UserError):
            self.fund()

    def test_same_payment_cannot_fund_two_tasks(self):
        self.fund("task-1")
        with self.assertRaises(UserError):
            self.fund("task-2")

    def test_bad_inputs(self):
        with self.assertRaises(UserError):
            self.c.create_task("task-1", "x", RULE, FUND_TX)           # title too short
        with self.assertRaises(UserError):
            self.c.create_task("task-1", "Title ok", RULE, "0x123")    # bad tx
        with self.assertRaises(UserError):
            self.c.create_task("../x", "Title ok", RULE, FUND_TX)  # bad id

    # --- judging --------------------------------------------------------

    def test_proof_release(self):
        self.fund()
        STATE.web_routes[f"{tc.FXTWITTER_API}/AirdropNxt/status/1234567890123"] = tweet_json(
            "Tried ProjectX testnet today, bridge took 20 seconds and fees were tiny. Worth farming early @ProjectX"
        )
        self.queue_verdicts("RELEASE")
        self.c.submit_proof("task-1", TWEET, HUNTER)
        t = self.c.get_task("task-1")
        self.assertEqual((t["verdict"], t["status"], t["hunter"]), ("RELEASE", tc.JUDGED, HUNTER))
        self.assertIn("ProjectX testnet", STATE.prompts[0])          # evidence reached the jury
        self.assertIn(RULE, STATE.prompts[0])

    def test_jury_disagreement_fails_transaction(self):
        self.fund()
        STATE.web_routes[f"{tc.FXTWITTER_API}/AirdropNxt/status/1234567890123"] = tweet_json("gm")
        STATE.llm_answers.append({"verdict": "RELEASE", "reason": "leader"})
        for _ in range(STATE.validators):
            STATE.llm_answers.append({"verdict": "REFUND", "reason": "validator"})
        with self.assertRaises(UserError):
            self.c.submit_proof("task-1", TWEET, HUNTER)
        self.assertEqual(self.c.get_task("task-1")["status"], tc.OPEN)   # nothing stored

    def test_non_tweet_proof_is_rendered(self):
        self.fund()
        url = "https://mirror.xyz/post/abc"
        STATE.render_routes[url] = "A long honest review of ProjectX..."
        self.queue_verdicts("REFUND")
        self.c.submit_proof("task-1", url, HUNTER)
        self.assertEqual(self.c.get_task("task-1")["verdict"], "REFUND")

    def test_http_proof_rejected(self):
        self.fund()
        with self.assertRaises(UserError):
            self.c.submit_proof("task-1", "http://insecure.example", HUNTER)

    def test_appeal_once(self):
        self.test_proof_release()
        self.queue_verdicts("REFUND")
        self.c.appeal("task-1", "The quote is copy-paste from another account")
        t = self.c.get_task("task-1")
        self.assertEqual((t["verdict"], t["status"], t["appeals"]), ("REFUND", tc.APPEALED, 1))
        self.assertIn("THIS IS AN APPEAL", STATE.prompts[-1])
        with self.assertRaises(UserError):
            self.c.appeal("task-1", "again")

    # --- cancel & settlement -------------------------------------------

    def test_only_creator_can_cancel(self):
        self.fund()
        STATE.sender = genlayer_mock.Address("0x" + "c" * 40)
        with self.assertRaises(UserError):
            self.c.cancel("task-1")
        STATE.sender = genlayer_mock.Address("0x" + "a" * 40)
        self.c.cancel("task-1")
        self.assertEqual(self.c.get_task("task-1")["status"], tc.CANCELLED)

    def test_settlement_verified_on_chain(self):
        self.test_proof_release()
        STATE.web_routes[tx_url(PAY_TX)] = transfers((ESCROW, HUNTER, 5_000_000))
        self.c.record_settlement("task-1", PAY_TX)
        t = self.c.get_task("task-1")
        self.assertEqual((t["status"], t["settle_tx"]), (tc.SETTLED, PAY_TX))

    def test_settlement_to_wrong_party_rejected(self):
        self.test_proof_release()
        STATE.web_routes[tx_url(PAY_TX)] = transfers((ESCROW, PROJECT, 5_000_000))  # refund instead of pay
        with self.assertRaises(UserError):
            self.c.record_settlement("task-1", PAY_TX)

    def test_partial_payout_rejected(self):
        self.test_proof_release()
        STATE.web_routes[tx_url(PAY_TX)] = transfers((ESCROW, HUNTER, 1_000_000))
        with self.assertRaises(UserError):
            self.c.record_settlement("task-1", PAY_TX)

    def test_refund_goes_to_funder(self):
        self.fund()
        self.c.cancel("task-1")
        STATE.web_routes[tx_url(PAY_TX)] = transfers((ESCROW, PROJECT, 5_000_000))
        self.c.record_settlement("task-1", PAY_TX)
        self.assertEqual(self.c.get_task("task-1")["status"], tc.SETTLED)


if __name__ == "__main__":
    unittest.main()
