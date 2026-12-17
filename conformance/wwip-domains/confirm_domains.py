"""Second implementation of the WalletWall commitment-domain registry draft.

This script is a second implementation of spec/COMMITMENT_DOMAINS.md
sections 5.1 (the relation of a byte string to a reserved prefix family),
7 (the machine-readable registry, its admission and the tag check) and
8 (the cross-language vectors), written from that document.

Status: experimental, pre-release and unaudited. It is not a verifier and it
is not part of WWIP 0.1. It confirms that the shipped registry file is
admitted, that the vector file was written against that registry file, and
that every shipped vector gives the documented result.

Standard library only (hashlib, json for printing only, os, re, sys). It
opens no network connection, starts no process and writes no file.

Usage:  python confirm_domains.py [REGISTRY_FILE [VECTOR_FILE]]

Exit status: 0 when every vector passes, 1 when a vector fails, 2 when the
registry or the vector file is refused or unreadable, when the vector file
was written against another registry file, or when the command line is wrong.
"""

import hashlib
import json
import os
import re
import sys

REGISTRY_TYPE = "walletwall.integrity.commitment-domain-registry"
REGISTRY_VERSION = "0.2-draft.1"
VECTORS_TYPE = "walletwall.integrity.commitment-domain-vectors"
VECTORS_VERSION = "0.2-draft.1"

REGISTRY_BYTE_LIMIT = 262144
VECTORS_BYTE_LIMIT = 1048576
REGISTRY_NESTING_BOUND = 5
VECTORS_NESTING_BOUND = 4

DEFAULT_REGISTRY_NAME = "registry-0.2-draft.json"
DEFAULT_VECTORS_NAME = "vectors-0.2-draft.json"


class Refusal(Exception):
    """One refusal of section 7.2: a code and a JSON Pointer (or None)."""

    def __init__(self, code, pointer=None):
        Exception.__init__(self, code)
        self.code = code
        self.pointer = pointer


class VectorFileRefusal(Exception):
    """A vector file this harness will not run, with the harness's own word.

    The refusal codes of section 7.2 belong to registries, so a vector file
    is never refused with one of them.
    """

    def __init__(self, word):
        Exception.__init__(self, word)
        self.word = word


# ---------------------------------------------------------------------------
# Text rules: TU-1 steps 2 and 3 (BOM, strict UTF-8)
# ---------------------------------------------------------------------------

def decode_text(data):
    """Return the text of `data`, or raise BOM_NOT_ALLOWED / INVALID_UTF8."""
    if data[:3] == b"\xef\xbb\xbf":
        raise Refusal("BOM_NOT_ALLOWED")
    try:
        return data.decode("utf-8", "strict")
    except UnicodeDecodeError:
        raise Refusal("INVALID_UTF8")


# ---------------------------------------------------------------------------
# Strict JSON reader: TU-1 steps 4 and 5
# ---------------------------------------------------------------------------

class JsonNumber(object):
    """A JSON number. It is kept as text and never converted."""

    __slots__ = ("text",)

    def __init__(self, text):
        self.text = text

    def __repr__(self):
        return "JsonNumber(%r)" % (self.text,)


_PLAIN_RUN = re.compile(r'[^"\\\x00-\x1f]+')
_HEX4 = re.compile(r"[0-9A-Fa-f]{4}")
_NUMBER = re.compile(r"-?(?:0|[1-9][0-9]*)(?:\.[0-9]+)?(?:[eE][+-]?[0-9]+)?")
_SURROGATE = re.compile("[\\ud800-\\udfff]")
_SIMPLE_ESCAPES = {
    '"': '"',
    "\\": "\\",
    "/": "/",
    "b": "\x08",
    "f": "\x0c",
    "n": "\x0a",
    "r": "\x0d",
    "t": "\x09",
}
_LITERALS = (("true", True), ("false", False), ("null", None))
_WHITESPACE = " \t\n\r"


class _Reader(object):
    """Reads one JSON value left to right.

    Every problem is raised at the place where it occurs, so the first
    problem raised is the first problem by text position:
    - JSON_SYNTAX where the text leaves the RFC 8259 grammar;
    - DUPLICATE_MEMBER where a member name ends that repeats an earlier name
      of the same object, before its value is read (names are compared after
      escapes are decoded, an escaped surrogate pair being one character);
    - NESTING_TOO_DEEP where a container opens whose level would exceed the
      bound (nesting counts containers; the root container is level 1).
    An unpaired surrogate is only noted here. It is reported by read_json,
    and only when this reader finds no problem: a text that also repeats a
    name, nests too deeply or breaks the grammar is refused for that.
    """

    def __init__(self, text, bound):
        self.text = text
        self.end = len(text)
        self.pos = 0
        self.bound = bound
        self.lone_surrogate = False

    def _skip_ws(self):
        text = self.text
        end = self.end
        pos = self.pos
        while pos < end and text[pos] in _WHITESPACE:
            pos += 1
        self.pos = pos

    def read_document(self):
        self._skip_ws()
        value = self._read_value(0)
        self._skip_ws()
        if self.pos != self.end:
            raise Refusal("JSON_SYNTAX")
        return value

    def _read_value(self, level):
        if self.pos >= self.end:
            raise Refusal("JSON_SYNTAX")
        ch = self.text[self.pos]
        if ch == "{":
            return self._read_object(level + 1)
        if ch == "[":
            return self._read_array(level + 1)
        if ch == '"':
            return self._read_string()
        if ch == "-" or "0" <= ch <= "9":
            return self._read_number()
        for word, value in _LITERALS:
            if self.text.startswith(word, self.pos):
                self.pos += len(word)
                return value
        raise Refusal("JSON_SYNTAX")

    def _read_object(self, level):
        if level > self.bound:
            raise Refusal("NESTING_TOO_DEEP")
        text = self.text
        end = self.end
        self.pos += 1
        result = {}
        self._skip_ws()
        if self.pos < end and text[self.pos] == "}":
            self.pos += 1
            return result
        while True:
            if self.pos >= end or text[self.pos] != '"':
                raise Refusal("JSON_SYNTAX")
            name = self._read_string()
            if name in result:
                raise Refusal("DUPLICATE_MEMBER")
            self._skip_ws()
            if self.pos >= end or text[self.pos] != ":":
                raise Refusal("JSON_SYNTAX")
            self.pos += 1
            self._skip_ws()
            result[name] = self._read_value(level)
            self._skip_ws()
            if self.pos >= end:
                raise Refusal("JSON_SYNTAX")
            ch = text[self.pos]
            if ch == ",":
                self.pos += 1
                self._skip_ws()
                continue
            if ch == "}":
                self.pos += 1
                return result
            raise Refusal("JSON_SYNTAX")

    def _read_array(self, level):
        if level > self.bound:
            raise Refusal("NESTING_TOO_DEEP")
        text = self.text
        end = self.end
        self.pos += 1
        result = []
        self._skip_ws()
        if self.pos < end and text[self.pos] == "]":
            self.pos += 1
            return result
        while True:
            result.append(self._read_value(level))
            self._skip_ws()
            if self.pos >= end:
                raise Refusal("JSON_SYNTAX")
            ch = text[self.pos]
            if ch == ",":
                self.pos += 1
                self._skip_ws()
                continue
            if ch == "]":
                self.pos += 1
                return result
            raise Refusal("JSON_SYNTAX")

    def _read_string(self):
        text = self.text
        end = self.end
        pos = self.pos + 1
        parts = []
        while True:
            run = _PLAIN_RUN.match(text, pos)
            if run is not None:
                parts.append(run.group(0))
                pos = run.end()
            if pos >= end:
                raise Refusal("JSON_SYNTAX")
            ch = text[pos]
            if ch == '"':
                pos += 1
                break
            if ch != "\\":
                # a raw control character U+0000 to U+001F
                raise Refusal("JSON_SYNTAX")
            pos += 1
            if pos >= end:
                raise Refusal("JSON_SYNTAX")
            esc = text[pos]
            if esc == "u":
                digits = _HEX4.match(text, pos + 1)
                if digits is None:
                    raise Refusal("JSON_SYNTAX")
                unit = int(digits.group(0), 16)
                pos = digits.end()
                if 0xD800 <= unit <= 0xDBFF and text.startswith("\\u", pos):
                    # A high surrogate escape directly followed by a low
                    # surrogate escape is one character, not two units.
                    second = _HEX4.match(text, pos + 2)
                    if second is not None:
                        low = int(second.group(0), 16)
                        if 0xDC00 <= low <= 0xDFFF:
                            unit = 0x10000 + ((unit - 0xD800) << 10) + (low - 0xDC00)
                            pos = second.end()
                parts.append(chr(unit))
            elif esc in _SIMPLE_ESCAPES:
                parts.append(_SIMPLE_ESCAPES[esc])
                pos += 1
            else:
                raise Refusal("JSON_SYNTAX")
        self.pos = pos
        value = "".join(parts)
        if _SURROGATE.search(value) is not None:
            # Pairs were joined above and strict UTF-8 admits no raw
            # surrogate, so any surrogate left here is unpaired.
            self.lone_surrogate = True
        return value

    def _read_number(self):
        found = _NUMBER.match(self.text, self.pos)
        if found is None:
            raise Refusal("JSON_SYNTAX")
        self.pos = found.end()
        return JsonNumber(found.group(0))


def read_json(text, bound):
    """TU-1 step 4, then step 5."""
    reader = _Reader(text, bound)
    value = reader.read_document()
    if reader.lone_surrogate:
        raise Refusal("LONE_SURROGATE")
    return value


# ---------------------------------------------------------------------------
# Grammars of section 7.1 (and Hex / digits of section 8)
# ---------------------------------------------------------------------------

_RE_TAG_TEXT = re.compile(r"[\x21-\x7e]{1,128}")
_RE_TAG_BYTES = re.compile(rb"[\x21-\x7e]{1,128}")
_RE_OWNER_ID = re.compile(r"[A-Z][A-Z0-9_]{1,39}")
_RE_REF = re.compile(r"[\x20-\x7e]{1,128}")
_RE_VERSION_TEXT = re.compile(r"[0-9A-Za-z][0-9A-Za-z.+-]{0,63}")
_RE_ID = re.compile(r"[a-z0-9][a-z0-9._-]{2,127}")
_RE_LITERAL = re.compile(r"[\x21-\x7e]{1,32}")
_RE_MEMBER_NUMBER = re.compile(r"[1-9][0-9]{0,19}")
_RE_HEX = re.compile(r"(?:[0-9a-f]{2})*")
_RE_HEX512 = re.compile(r"[0-9a-f]{128}")
_RE_DIGITS = re.compile(r"[0-9]+")


def _matches(pattern, value):
    return isinstance(value, str) and pattern.fullmatch(value) is not None


def _is_closed_object(value, names):
    """An object with exactly the members `names` (duplicates were refused)."""
    if not isinstance(value, dict) or len(value) != len(names):
        return False
    for name in names:
        if name not in value:
            return False
    return True


def _is_list(value, low, high):
    if not isinstance(value, list):
        return False
    if len(value) < low:
        return False
    return high is None or len(value) <= high


# ---------------------------------------------------------------------------
# Section 5.1: the relation of a byte string to a family
# ---------------------------------------------------------------------------

def family_relation(data, head, tail):
    """Return ("MEMBER", digit run), ("PARTIAL", None) or ("NONE", None).

    `data`, `head` and `tail` are bytes. Each byte of `data` is read at most
    once.
    """
    size = len(data)
    head_size = len(head)
    index = 0
    while index < head_size and index < size:
        if data[index] != head[index]:
            return ("NONE", None)
        index += 1
    if index < head_size:
        # data ended inside the head: a proper prefix of the head
        return ("PARTIAL", None)
    stop = head_size
    while stop < size and 0x30 <= data[stop] <= 0x39:
        stop += 1
    if stop == size:
        # the head followed only by digit bytes, possibly none
        return ("PARTIAL", None)
    if stop == head_size:
        # no digit after the head, and something else follows
        return ("NONE", None)
    tail_size = len(tail)
    seen = 0
    while seen < tail_size and stop + seen < size:
        if data[stop + seen] != tail[seen]:
            return ("NONE", None)
        seen += 1
    if seen == tail_size:
        return ("MEMBER", bytes(data[head_size:stop]))
    # data ended inside the tail after at least one tail byte
    return ("PARTIAL", None)


def classify(registry, data):
    """The classification of `data` against the registry (section 5.1)."""
    partial = False
    for family in registry["reservedPrefixFamilies"]:
        head = family["head"].encode("ascii")
        tail = family["tail"].encode("ascii")
        relation, run = family_relation(data, head, tail)
        if relation == "MEMBER":
            number = run.decode("ascii")
            if number[:1] == "0" or len(number) > 20:
                assignment = "NEVER_ASSIGNABLE"
            else:
                # that family lists a member whose number is exactly the
                # digit run
                assignment = "UNASSIGNED"
                for member in family["assigned"]:
                    if member["number"] == number:
                        assignment = "ASSIGNED"
                        break
            return {
                "relation": "MEMBER",
                "family": family["id"],
                "number": number,
                "assignment": assignment,
            }
        if relation == "PARTIAL":
            partial = True
    if partial:
        return {"relation": "PARTIAL"}
    return {"relation": "NONE"}


# ---------------------------------------------------------------------------
# Section 7.2: admission of a registry
# ---------------------------------------------------------------------------

def _registry_schema_ok(root):
    """Check 5: the closed schema, the grammars and the counts."""
    if not _is_closed_object(
            root, ("type", "registryVersion", "namespaces", "tags", "reservedPrefixFamilies")):
        return False
    namespaces = root["namespaces"]
    tags = root["tags"]
    families = root["reservedPrefixFamilies"]
    if not _is_list(namespaces, 1, 64):
        return False
    if not _is_list(tags, 0, 256):
        return False
    if not _is_list(families, 0, 16):
        return False
    for entry in namespaces:
        if not _is_closed_object(entry, ("prefix", "owner", "governance", "definedBy")):
            return False
        if not _matches(_RE_TAG_TEXT, entry["prefix"]):
            return False
        if not _matches(_RE_OWNER_ID, entry["owner"]):
            return False
        governance = entry["governance"]
        if not isinstance(governance, str) or governance not in ("CLOSED", "DELEGATED"):
            return False
        if not _matches(_RE_REF, entry["definedBy"]):
            return False
    for entry in tags:
        if not _is_closed_object(entry, ("tag", "status", "since")):
            return False
        if not _matches(_RE_TAG_TEXT, entry["tag"]):
            return False
        status = entry["status"]
        if not isinstance(status, str) or status not in ("ACTIVE", "RESERVED"):
            return False
        if not _matches(_RE_VERSION_TEXT, entry["since"]):
            return False
    for entry in families:
        if not _is_closed_object(
                entry, ("id", "owner", "head", "variable", "tail", "assigned")):
            return False
        if not _matches(_RE_ID, entry["id"]):
            return False
        if not _matches(_RE_OWNER_ID, entry["owner"]):
            return False
        head = entry["head"]
        if not _matches(_RE_LITERAL, head):
            return False
        if "0" <= head[-1] <= "9":
            return False
        variable = entry["variable"]
        if not isinstance(variable, str) or variable != "DECIMAL_DIGITS":
            return False
        tail = entry["tail"]
        if not _matches(_RE_LITERAL, tail):
            return False
        if "0" <= tail[0] <= "9":
            return False
        assigned = entry["assigned"]
        if not _is_list(assigned, 0, 64):
            return False
        for member in assigned:
            if not _is_closed_object(member, ("number", "prefix")):
                return False
            if not _matches(_RE_MEMBER_NUMBER, member["number"]):
                return False
            if not _matches(_RE_TAG_TEXT, member["prefix"]):
                return False
    return True


def _is_prefix(shorter, longer):
    return longer.startswith(shorter)


def _is_proper_prefix(shorter, longer):
    return len(longer) > len(shorter) and longer.startswith(shorter)


def _semantic_checks(root):
    """Check 6: code-major, each code over the whole registry in order."""
    namespaces = root["namespaces"]
    tags = root["tags"]
    families = root["reservedPrefixFamilies"]
    prefixes = [entry["prefix"].encode("ascii") for entry in namespaces]
    tag_bytes = [entry["tag"].encode("ascii") for entry in tags]
    family_ids = [entry["id"].encode("ascii") for entry in families]
    heads = [entry["head"].encode("ascii") for entry in families]
    tails = [entry["tail"].encode("ascii") for entry in families]

    # NOT_SORTED
    for i in range(1, len(prefixes)):
        if not prefixes[i] > prefixes[i - 1]:
            raise Refusal("NOT_SORTED", "/namespaces/%d" % i)
    for i in range(1, len(tag_bytes)):
        if not tag_bytes[i] > tag_bytes[i - 1]:
            raise Refusal("NOT_SORTED", "/tags/%d" % i)
    for i in range(len(families)):
        if i > 0 and not family_ids[i] > family_ids[i - 1]:
            raise Refusal("NOT_SORTED", "/reservedPrefixFamilies/%d" % i)
        assigned = families[i]["assigned"]
        for j in range(1, len(assigned)):
            later = int(assigned[j]["number"], 10)
            earlier = int(assigned[j - 1]["number"], 10)
            if not later > earlier:
                raise Refusal(
                    "NOT_SORTED", "/reservedPrefixFamilies/%d/assigned/%d" % (i, j))

    # NAMESPACE_ROOT
    root_text = b"walletwall."
    for i in range(len(prefixes)):
        rooted = prefixes[i].startswith(root_text) and prefixes[i].endswith(b"/")
        # at least one byte between the root and the final slash
        if not rooted or len(prefixes[i]) < len(root_text) + 2:
            raise Refusal("NAMESPACE_ROOT", "/namespaces/%d" % i)

    # NAMESPACE_OVERLAP
    for i in range(len(prefixes)):
        for j in range(i):
            if _is_prefix(prefixes[j], prefixes[i]):
                raise Refusal("NAMESPACE_OVERLAP", "/namespaces/%d" % i)

    # TAG_OUTSIDE_NAMESPACE
    for i in range(len(tag_bytes)):
        inside = False
        for prefix in prefixes:
            if _is_proper_prefix(prefix, tag_bytes[i]):
                inside = True
                break
        if not inside:
            raise Refusal("TAG_OUTSIDE_NAMESPACE", "/tags/%d" % i)

    # TAG_IN_DELEGATED_NAMESPACE
    for i in range(len(tag_bytes)):
        for k in range(len(prefixes)):
            if namespaces[k]["governance"] == "DELEGATED" and _is_proper_prefix(
                    prefixes[k], tag_bytes[i]):
                raise Refusal("TAG_IN_DELEGATED_NAMESPACE", "/tags/%d" % i)

    # TAG_PREFIX_CONFLICT
    for i in range(len(tag_bytes)):
        for j in range(i):
            if _is_prefix(tag_bytes[j], tag_bytes[i]):
                raise Refusal("TAG_PREFIX_CONFLICT", "/tags/%d" % i)

    # FAMILY_OVERLAP
    for i in range(len(heads)):
        for j in range(i):
            if _is_prefix(heads[i], heads[j]) or _is_prefix(heads[j], heads[i]):
                raise Refusal("FAMILY_OVERLAP", "/reservedPrefixFamilies/%d" % i)

    # ASSIGNMENT_MISMATCH
    for i in range(len(families)):
        assigned = families[i]["assigned"]
        for j in range(len(assigned)):
            wanted = heads[i] + assigned[j]["number"].encode("ascii") + tails[i]
            if assigned[j]["prefix"].encode("ascii") != wanted:
                raise Refusal(
                    "ASSIGNMENT_MISMATCH", "/reservedPrefixFamilies/%d/assigned/%d" % (i, j))

    # RESERVED_FAMILY_CONFLICT
    for i in range(len(prefixes)):
        for k in range(len(families)):
            relation, _run = family_relation(prefixes[i], heads[k], tails[k])
            if relation != "NONE":
                raise Refusal("RESERVED_FAMILY_CONFLICT", "/namespaces/%d" % i)


def admit_registry(data):
    """Section 7.2 over `data` (bytes). Return the registry or raise Refusal."""
    # 1
    if len(data) > REGISTRY_BYTE_LIMIT:
        raise Refusal("REGISTRY_TOO_LARGE")
    # 2
    text = decode_text(data)
    # 3
    root = read_json(text, REGISTRY_NESTING_BOUND)
    # 4
    if not isinstance(root, dict):
        raise Refusal("NOT_AN_OBJECT", "")
    kind = root.get("type")
    if not isinstance(kind, str) or kind != REGISTRY_TYPE:
        raise Refusal("WRONG_TYPE", "/type")
    version = root.get("registryVersion")
    if not isinstance(version, str) or version != REGISTRY_VERSION:
        raise Refusal("UNSUPPORTED_VERSION", "/registryVersion")
    # 5
    if not _registry_schema_ok(root):
        raise Refusal("MALFORMED")
    # 6
    _semantic_checks(root)
    return root


def registry_verdict(data):
    """The result of a REGISTRY vector."""
    try:
        admit_registry(data)
    except Refusal as refusal:
        return {"verdict": "REFUSED", "code": refusal.code, "pointer": refusal.pointer}
    return {"verdict": "VALID"}


# ---------------------------------------------------------------------------
# Section 7.3: checking a tag against the registry
# ---------------------------------------------------------------------------

def check_tag(registry, data):
    if _RE_TAG_BYTES.fullmatch(data) is None:
        return {"status": "MALFORMED_TAG", "owner": None}
    text = data.decode("ascii")
    for entry in registry["tags"]:
        if entry["tag"] == text:
            owner = None
            for namespace in registry["namespaces"]:
                if _is_proper_prefix(namespace["prefix"], text):
                    owner = namespace["owner"]
                    break
            if owner is None:
                raise RuntimeError("a listed tag lies under no namespace")
            return {"status": "REGISTERED_" + entry["status"], "owner": owner}
    for namespace in registry["namespaces"]:
        if namespace["governance"] == "DELEGATED" and _is_proper_prefix(
                namespace["prefix"], text):
            return {"status": "DELEGATED", "owner": namespace["owner"]}
    return {"status": "UNREGISTERED", "owner": None}


# ---------------------------------------------------------------------------
# Section 8: the vector file
# ---------------------------------------------------------------------------

_REFUSAL_CODES = frozenset((
    "REGISTRY_TOO_LARGE",
    "BOM_NOT_ALLOWED",
    "INVALID_UTF8",
    "JSON_SYNTAX",
    "DUPLICATE_MEMBER",
    "NESTING_TOO_DEEP",
    "LONE_SURROGATE",
    "NOT_AN_OBJECT",
    "WRONG_TYPE",
    "UNSUPPORTED_VERSION",
    "MALFORMED",
    "NOT_SORTED",
    "NAMESPACE_ROOT",
    "NAMESPACE_OVERLAP",
    "TAG_OUTSIDE_NAMESPACE",
    "TAG_IN_DELEGATED_NAMESPACE",
    "TAG_PREFIX_CONFLICT",
    "FAMILY_OVERLAP",
    "ASSIGNMENT_MISMATCH",
    "RESERVED_FAMILY_CONFLICT",
))
_TAG_STATUSES = frozenset((
    "MALFORMED_TAG",
    "REGISTERED_ACTIVE",
    "REGISTERED_RESERVED",
    "DELEGATED",
    "UNREGISTERED",
))
_ASSIGNMENTS = frozenset(("ASSIGNED", "NEVER_ASSIGNABLE", "UNASSIGNED"))
_KINDS = frozenset(("REGISTRY", "TAG", "LEADING"))


def _in_vocabulary(value, vocabulary):
    return isinstance(value, str) and value in vocabulary


def _expected_ok(kind, expected):
    if not isinstance(expected, dict):
        return False
    if kind == "REGISTRY":
        if _is_closed_object(expected, ("verdict",)):
            verdict = expected["verdict"]
            return isinstance(verdict, str) and verdict == "VALID"
        if _is_closed_object(expected, ("verdict", "code", "pointer")):
            verdict = expected["verdict"]
            if not isinstance(verdict, str) or verdict != "REFUSED":
                return False
            if not _in_vocabulary(expected["code"], _REFUSAL_CODES):
                return False
            pointer = expected["pointer"]
            return pointer is None or isinstance(pointer, str)
        return False
    if kind == "TAG":
        if not _is_closed_object(expected, ("status", "owner")):
            return False
        if not _in_vocabulary(expected["status"], _TAG_STATUSES):
            return False
        owner = expected["owner"]
        return owner is None or isinstance(owner, str)
    if kind == "LEADING":
        if _is_closed_object(expected, ("relation",)):
            return _in_vocabulary(expected["relation"], ("PARTIAL", "NONE"))
        if _is_closed_object(expected, ("relation", "family", "number", "assignment")):
            relation = expected["relation"]
            if not isinstance(relation, str) or relation != "MEMBER":
                return False
            if not _matches(_RE_ID, expected["family"]):
                return False
            if not _matches(_RE_DIGITS, expected["number"]):
                return False
            return _in_vocabulary(expected["assignment"], _ASSIGNMENTS)
        return False
    return False


def _is_literal(value, literal):
    return isinstance(value, str) and value == literal


def _vector_file_schema_ok(root):
    """The closed schema of section 8."""
    if not _is_closed_object(
            root, ("type", "vectorsVersion", "registryVersion", "registrySha512", "vectors")):
        return False
    if not _is_literal(root["type"], VECTORS_TYPE):
        return False
    if not _is_literal(root["vectorsVersion"], VECTORS_VERSION):
        return False
    if not _is_literal(root["registryVersion"], REGISTRY_VERSION):
        return False
    if not _matches(_RE_HEX512, root["registrySha512"]):
        return False
    vectors = root["vectors"]
    if not _is_list(vectors, 1, None):
        return False
    seen = set()
    for vector in vectors:
        if not _is_closed_object(vector, ("id", "kind", "input", "expected")):
            return False
        if not _matches(_RE_ID, vector["id"]):
            return False
        if vector["id"] in seen:
            return False
        seen.add(vector["id"])
        kind = vector["kind"]
        if not _in_vocabulary(kind, _KINDS):
            return False
        given = vector["input"]
        if _is_closed_object(given, ("hex",)):
            pass
        elif kind != "REGISTRY" and _is_closed_object(given, ("hex", "registry")):
            # a TAG or LEADING vector that carries its own registry
            if not _matches(_RE_HEX, given["registry"]):
                return False
        else:
            return False
        if not _matches(_RE_HEX, given["hex"]):
            return False
        if not _expected_ok(kind, vector["expected"]):
            return False
    return True


# This harness's own words for a vector file whose text fails checks 2 and 3
# of section 7.2. They are not refusal codes of that section.
_VECTOR_TEXT_WORDS = {
    "BOM_NOT_ALLOWED": "VECTORS_BOM",
    "INVALID_UTF8": "VECTORS_NOT_UTF8",
    "JSON_SYNTAX": "VECTORS_NOT_JSON",
    "DUPLICATE_MEMBER": "VECTORS_DUPLICATE_NAME",
    "NESTING_TOO_DEEP": "VECTORS_TOO_DEEP",
    "LONE_SURROGATE": "VECTORS_LONE_SURROGATE",
}


def admit_vectors(data):
    """Section 8: return the vector file (its root object).

    Raises VectorFileRefusal, with one of this harness's own words, when the
    text is too long, fails checks 2 and 3 of section 7.2 under nesting
    bound 4, or does not meet the closed schema.
    """
    if len(data) > VECTORS_BYTE_LIMIT:
        raise VectorFileRefusal("VECTORS_TOO_LARGE")
    try:
        text = decode_text(data)
        root = read_json(text, VECTORS_NESTING_BOUND)
    except Refusal as refusal:
        raise VectorFileRefusal(_VECTOR_TEXT_WORDS[refusal.code])
    if not _vector_file_schema_ok(root):
        raise VectorFileRefusal("VECTORS_SCHEMA")
    return root


class VectorRegistryRefused(Exception):
    """The registry a TAG or LEADING vector carries is refused by section 7.2.

    Such a vector fails.
    """

    def __init__(self, refusal):
        Exception.__init__(self, refusal.code)
        self.code = refusal.code
        self.pointer = refusal.pointer


def evaluate(shipped_registry, vector):
    """Run one vector and return its result.

    A REGISTRY vector runs section 7.2 over its bytes. A TAG or LEADING
    vector is evaluated against the shipped registry, unless its input has a
    `registry` member: then against the registry those bytes hold, which
    section 7.2 must admit.
    """
    given = vector["input"]
    data = bytes.fromhex(given["hex"])
    kind = vector["kind"]
    if kind == "REGISTRY":
        return registry_verdict(data)
    registry = shipped_registry
    if "registry" in given:
        try:
            registry = admit_registry(bytes.fromhex(given["registry"]))
        except Refusal as refusal:
            raise VectorRegistryRefused(refusal)
    if kind == "TAG":
        return check_tag(registry, data)
    if kind == "LEADING":
        return classify(registry, data)
    raise RuntimeError("unknown vector kind")


# ---------------------------------------------------------------------------
# Command line
# ---------------------------------------------------------------------------

def _emit(line):
    data = (line + "\n").encode("ascii", "backslashreplace")
    stream = getattr(sys.stdout, "buffer", None)
    if stream is not None:
        stream.write(data)
        stream.flush()
    else:
        sys.stdout.write(data.decode("ascii"))
        sys.stdout.flush()


def _printable(value):
    if isinstance(value, JsonNumber):
        return {"jsonNumber": value.text}
    return repr(value)


def _compact(value):
    return json.dumps(
        value, sort_keys=True, separators=(",", ":"), ensure_ascii=True, default=_printable)


def _read_limited(path, limit):
    """Read at most limit + 1 bytes, so that an oversize file is never held."""
    with open(path, "rb") as handle:
        return handle.read(limit + 1)


def _pointer_text(pointer):
    if pointer is None:
        return "-"
    if pointer == "":
        return '""'
    return pointer


def main(argv):
    arguments = argv[1:]
    if len(arguments) > 2:
        sys.stderr.write("usage: confirm_domains.py [REGISTRY_FILE [VECTOR_FILE]]\n")
        return 2
    here = os.path.dirname(os.path.abspath(__file__))
    registry_path = os.path.join(here, DEFAULT_REGISTRY_NAME)
    vectors_path = os.path.join(here, DEFAULT_VECTORS_NAME)
    if len(arguments) >= 1:
        registry_path = arguments[0]
    if len(arguments) == 2:
        vectors_path = arguments[1]

    # 1. the registry
    try:
        registry_bytes = _read_limited(registry_path, REGISTRY_BYTE_LIMIT)
    except OSError:
        _emit("registry: REFUSED UNREADABLE -")
        return 2
    try:
        registry = admit_registry(registry_bytes)
    except Refusal as refusal:
        _emit("registry: REFUSED %s %s" % (refusal.code, _pointer_text(refusal.pointer)))
        return 2
    registry_sha512 = hashlib.sha512(registry_bytes).hexdigest()
    _emit("registry: VALID sha512 " + registry_sha512)

    # 2. the vector file
    try:
        vectors_bytes = _read_limited(vectors_path, VECTORS_BYTE_LIMIT)
    except OSError:
        _emit("vectors: REFUSED UNREADABLE")
        return 2
    try:
        vector_file = admit_vectors(vectors_bytes)
    except VectorFileRefusal as refusal:
        _emit("vectors: REFUSED " + refusal.word)
        return 2
    if vector_file["registrySha512"] != registry_sha512:
        # The vectors were written against another registry file. A changed
        # registry is reported as that, not as a set of failing vectors.
        _emit("vectors: REFUSED REGISTRY_MISMATCH")
        return 2

    # 3. every vector
    total = 0
    passed = 0
    failed = 0
    for vector in vector_file["vectors"]:
        total += 1
        expected = vector["expected"]
        errored = False
        try:
            got = evaluate(registry, vector)
        except VectorRegistryRefused as refused:  # such a vector fails
            errored = True
            got = {"vectorRegistryRefused": {"code": refused.code, "pointer": refused.pointer}}
        except Exception as error:  # an error is a failure, never a pass
            errored = True
            got = {"confirmerError": "%s: %s" % (type(error).__name__, error)}
        if not errored and got == expected:
            passed += 1
        else:
            failed += 1
            _emit("FAIL %s: expected %s got %s" % (vector["id"], _compact(expected), _compact(got)))

    # 4. the summary
    _emit("domains-confirmer: total %d passed %d failed %d" % (total, passed, failed))
    if failed == 0:
        return 0
    return 1


if __name__ == "__main__":
    sys.exit(main(sys.argv))
