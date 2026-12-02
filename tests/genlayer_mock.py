"""
A tiny stand-in for the `genlayer` Python SDK so the contract's business
logic can be unit-tested with plain `python -m unittest`, without GenVM.

It is NOT a GenVM emulator: web calls and LLM calls are answered by the
test (see `web_routes` and `llm_answers`), and consensus is simulated as
"leader runs, then N validators run the validator function".
For real end-to-end runs use GenLayer Studio or `genlayer-test`.
"""

import sys
import types
import typing


class UserError(Exception):
    pass


class Return:
    def __init__(self, calldata):
        self.calldata = calldata


class TreeMap(dict):
    __class_getitem__ = classmethod(lambda cls, item: cls)


class DynArray(list):
    __class_getitem__ = classmethod(lambda cls, item: cls)


class Address(str):
    pass


def u256(v=0):
    v = int(v)
    if v < 0:
        raise OverflowError("u256 cannot be negative")
    return v


def allow_storage(cls):
    return cls


class _Response:
    def __init__(self, body: str, status_code: int = 200):
        self.body = body.encode("utf-8")
        self.status_code = status_code


class _State:
    def __init__(self):
        self.sender = Address("0x" + "a" * 40)
        self.web_routes = {}      # url -> body (str) or callable(url) -> str
        self.render_routes = {}   # url -> text
        self.llm_answers = []     # queue of dicts / callables(prompt) -> dict
        self.validators = 4       # how many validators re-run the leader
        self.prompts = []

    def web_get(self, url):
        if url not in self.web_routes:
            raise RuntimeError(f"no mock for GET {url}")
        body = self.web_routes[url]
        return _Response(body(url) if callable(body) else body)

    def render(self, url, mode="text"):
        if url not in self.render_routes:
            raise RuntimeError(f"no mock for render {url}")
        return self.render_routes[url]

    def exec_prompt(self, prompt, response_format=None):
        self.prompts.append(prompt)
        if not self.llm_answers:
            raise RuntimeError("no LLM answer queued")
        ans = self.llm_answers.pop(0)
        return ans(prompt) if callable(ans) else ans


STATE = _State()


def _strict_eq(fn):
    leader = fn()
    for _ in range(STATE.validators):
        if fn() != leader:
            raise UserError("consensus failed (strict_eq)")
    return leader


def _run_nondet_unsafe(leader_fn, validator_fn):
    result = leader_fn()
    agree = sum(1 for _ in range(STATE.validators) if validator_fn(Return(result)))
    if agree * 2 <= STATE.validators:   # need a majority of validators
        raise UserError("consensus failed (validators disagreed)")
    return result


class _Write:
    def __call__(self, fn):
        return fn

    def payable(self, fn):
        return fn


class _Public:
    write = _Write()

    @staticmethod
    def view(fn):
        return fn


class _Message:
    @property
    def sender_address(self):
        return STATE.sender


class Contract:
    def __new__(cls, *args, **kwargs):
        obj = super().__new__(cls)
        for name, ann in typing.get_type_hints(cls).items():
            if ann is TreeMap:
                setattr(obj, name, TreeMap())
            elif ann is DynArray:
                setattr(obj, name, DynArray())
        return obj


gl = types.SimpleNamespace(
    Contract=Contract,
    public=_Public(),
    message=_Message(),
    nondet=types.SimpleNamespace(
        web=types.SimpleNamespace(get=lambda url: STATE.web_get(url), render=lambda url, mode="text": STATE.render(url, mode)),
        exec_prompt=lambda prompt, response_format=None: STATE.exec_prompt(prompt, response_format),
    ),
    eq_principle=types.SimpleNamespace(strict_eq=_strict_eq),
    vm=types.SimpleNamespace(UserError=UserError, Return=Return, run_nondet_unsafe=_run_nondet_unsafe),
)


def install():
    mod = types.ModuleType("genlayer")
    for name in ("gl", "TreeMap", "DynArray", "Address", "u256", "allow_storage"):
        setattr(mod, name, globals()[name])
    mod.__all__ = ["gl", "TreeMap", "DynArray", "Address", "u256", "allow_storage"]
    sys.modules["genlayer"] = mod
    return mod
