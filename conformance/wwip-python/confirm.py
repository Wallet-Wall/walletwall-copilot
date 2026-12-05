#!/usr/bin/env python3
"""Independent confirmer for the static layers of WWIP 0.1 (WalletWall Integrity Profile).

Written from the text of spec/INTEGRITY_PROFILE.md alone, in Python 3 (3.8 or later) with the
standard library only. It reads the conformance vector file, checks its shape against section
15.3, computes this implementation's own output for every vector and compares it with the
vector's `expected` object.

Usage:
    python confirm.py [VECTOR_FILE]

VECTOR_FILE defaults to ../wwip-vectors-0.1.json relative to this script.

Output: one line per failed vector, `FAIL <id>: expected <json> got <json>`, then the summary
line `confirmer: total N passed P failed F`.

Exit codes: 0 every vector passed; 1 at least one vector failed; 2 the vector file cannot be
read, or it does not match the vector-file schema (or the command line is wrong).

Status: experimental, pre-release and unaudited, like the profile it confirms.
"""

import hashlib
import json
import os
import re
import sys

# ---------------------------------------------------------------------------------------------
# Constants from the specification
# ---------------------------------------------------------------------------------------------

BOM = b"\xef\xbb\xbf"
MANIFEST_TAG = b"walletwall.integrity/0.1/manifest"   # section 8
VECTOR_FILE_BYTES = 33554432                          # section 15.3, V1
VECTOR_NESTING_DEPTH = 16                             # section 15.3, V4
MANIFEST_NESTING_DEPTH = 3                            # section 9.1 / LM-1 nestingDepth
JCS_VECTOR_NESTING_DEPTH = 16                         # section 15.3, JCS kind
JCS_WW_MAX_NESTING = 64                               # TU-4
FILES_MAX = 10000                                     # LM-1 filesMax
SIDECARS_MAX = 8                                      # LM-1 sidecarsMax
PATH_BYTES = 240                                      # LM-1 pathBytes
PATH_SEGMENTS = 16                                    # LM-1 pathSegments
SEGMENT_BYTES = 64                                    # LM-1 segmentBytes
U64_MAX = 18446744073709551615                        # DecU64

HEX_LOWER = frozenset("0123456789abcdef")
DIGITS = frozenset("0123456789")
LOWER_ALNUM = frozenset("abcdefghijklmnopqrstuvwxyz0123456789")
ID_TAIL_CHARS = frozenset("abcdefghijklmnopqrstuvwxyz0123456789._-")
SEGMENT_CHARS = frozenset("ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789._-")
RESERVED_STEMS = frozenset(
    ["CON", "PRN", "AUX", "NUL"]
    + ["COM%d" % d for d in range(10)]
    + ["LPT%d" % d for d in range(10)]
)


# ---------------------------------------------------------------------------------------------
# Small helpers
# ---------------------------------------------------------------------------------------------

def ascii_upper(text):
    """Upper-case ASCII letters only (ASCII case folding; no Unicode case mapping)."""
    return "".join(chr(ord(c) - 32) if "a" <= c <= "z" else c for c in text)


def ascii_lower_bytes(data):
    """Lower-case ASCII letters only, on bytes."""
    return bytes(b + 32 if 0x41 <= b <= 0x5A else b for b in data)


def is_hex_exact(value, length):
    """Exactly `length` characters from [0-9a-f] (Hex512 / Hex256 of section 3.3)."""
    return isinstance(value, str) and len(value) == length and all(c in HEX_LOWER for c in value)


def is_hex_bytes_text(value):
    """`Hex` of section 15.3: lowercase hexadecimal, an even number of digits, possibly empty."""
    return isinstance(value, str) and len(value) % 2 == 0 and all(c in HEX_LOWER for c in value)


def decu64_syntax(value):
    """The DecU64 grammar without its value bound: `0`, or [1-9][0-9]{0,19}."""
    if value == "0":
        return True
    if not 1 <= len(value) <= 20:
        return False
    if value[0] == "0" or value[0] not in DIGITS:
        return False
    return all(c in DIGITS for c in value)


def is_decu64(value):
    """Full DecU64 (section 3.3): the grammar and a value of at most 2^64 - 1."""
    return isinstance(value, str) and decu64_syntax(value) and int(value) <= U64_MAX


def is_id(value):
    """`Id` of section 3.3: [a-z0-9][a-z0-9._-]{2,127}."""
    if not isinstance(value, str) or not 3 <= len(value) <= 128:
        return False
    if value[0] not in LOWER_ALNUM:
        return False
    return all(c in ID_TAIL_CHARS for c in value[1:])


def utf16_key(name):
    """Sort key: the UTF-16 code units of a name (RFC 8785 section 3.2.3)."""
    return name.encode("utf-16-be", "surrogatepass")


def strict_utf8(data):
    """TU-1 step 3: strict UTF-8 (RFC 3629). Returns the text, or None when ill-formed.

    Python's 'utf-8' codec in strict mode refuses overlong forms, encoded surrogates, code
    points above U+10FFFF, truncated sequences, stray continuation bytes and CESU-8 pairs, and
    never substitutes a replacement character. The BOM test (TU-1 step 2) is the caller's.
    """
    try:
        return data.decode("utf-8", "strict")
    except UnicodeDecodeError:
        return None


# ---------------------------------------------------------------------------------------------
# Strict JSON reader (TU-1 step 4): RFC 8259, one value, nesting bound, duplicate names refused
# after escape decoding, first problem by text position. Unpaired surrogates produced by \u
# escapes are NOT a parse error here; they are recorded and refused by the caller (TU-1 step 5).
# ---------------------------------------------------------------------------------------------

class JNumber(object):
    """A JSON number, kept as its text (numbers are refused later, never converted)."""
    __slots__ = ("text",)

    def __init__(self, text):
        self.text = text

    def __repr__(self):
        return "JNumber(%r)" % self.text


class JsonProblem(Exception):
    """A TU-1 step 4 problem: code is JSON_SYNTAX, DUPLICATE_MEMBER or NESTING_TOO_DEEP."""

    def __init__(self, code, position):
        Exception.__init__(self, "%s at %d" % (code, position))
        self.code = code
        self.position = position


_JSON_WS = " \t\n\r"
_JSON_HEX = frozenset("0123456789abcdefABCDEF")
_STR_PLAIN = re.compile(r'[^"\\\x00-\x1f]+')
_NUMBER = re.compile(r"-?(?:0|[1-9][0-9]*)(?:\.[0-9]+)?(?:[eE][+-]?[0-9]+)?")
_SIMPLE_ESCAPES = {
    '"': '"',
    "\\": "\\",
    "/": "/",
    "b": "\b",
    "f": "\f",
    "n": "\n",
    "r": "\r",
    "t": "\t",
}


class _StrictJsonReader(object):
    def __init__(self, text, max_depth):
        self.s = text
        self.n = len(text)
        self.max_depth = max_depth
        self.lone_surrogate = False

    def skip_ws(self, i):
        s = self.s
        n = self.n
        while i < n and s[i] in _JSON_WS:
            i += 1
        return i

    def value(self, i, depth):
        """Parse one value at i; `depth` is the number of containers enclosing it."""
        if i >= self.n:
            raise JsonProblem("JSON_SYNTAX", i)
        c = self.s[i]
        if c == "{":
            return self.obj(i, depth + 1)
        if c == "[":
            return self.arr(i, depth + 1)
        if c == '"':
            return self.string(i)
        if c == "t":
            return self.literal(i, "true", True)
        if c == "f":
            return self.literal(i, "false", False)
        if c == "n":
            return self.literal(i, "null", None)
        if c == "-" or "0" <= c <= "9":
            return self.number(i)
        raise JsonProblem("JSON_SYNTAX", i)

    def literal(self, i, word, result):
        if self.s.startswith(word, i):
            return result, i + len(word)
        raise JsonProblem("JSON_SYNTAX", i)

    def number(self, i):
        m = _NUMBER.match(self.s, i)
        if m is None:
            raise JsonProblem("JSON_SYNTAX", i)
        return JNumber(m.group(0)), m.end()

    def obj(self, i, depth):
        if depth > self.max_depth:
            raise JsonProblem("NESTING_TOO_DEEP", i)
        s = self.s
        result = {}
        i = self.skip_ws(i + 1)
        if i < self.n and s[i] == "}":
            return result, i + 1
        while True:
            if i >= self.n or s[i] != '"':
                raise JsonProblem("JSON_SYNTAX", i)
            name_position = i
            name, i = self.string(i)
            if name in result:
                raise JsonProblem("DUPLICATE_MEMBER", name_position)
            i = self.skip_ws(i)
            if i >= self.n or s[i] != ":":
                raise JsonProblem("JSON_SYNTAX", i)
            i = self.skip_ws(i + 1)
            member_value, i = self.value(i, depth)
            result[name] = member_value
            i = self.skip_ws(i)
            if i < self.n and s[i] == ",":
                i = self.skip_ws(i + 1)
                continue
            if i < self.n and s[i] == "}":
                return result, i + 1
            raise JsonProblem("JSON_SYNTAX", i)

    def arr(self, i, depth):
        if depth > self.max_depth:
            raise JsonProblem("NESTING_TOO_DEEP", i)
        s = self.s
        result = []
        i = self.skip_ws(i + 1)
        if i < self.n and s[i] == "]":
            return result, i + 1
        while True:
            element, i = self.value(i, depth)
            result.append(element)
            i = self.skip_ws(i)
            if i < self.n and s[i] == ",":
                i = self.skip_ws(i + 1)
                continue
            if i < self.n and s[i] == "]":
                return result, i + 1
            raise JsonProblem("JSON_SYNTAX", i)

    def hex4(self, i):
        """Four hex digits at i, or None (never raises)."""
        if i + 4 > self.n:
            return None
        chunk = self.s[i:i + 4]
        if all(c in _JSON_HEX for c in chunk):
            return int(chunk, 16)
        return None

    def string(self, i):
        s = self.s
        n = self.n
        i += 1  # opening quote
        parts = []
        while True:
            m = _STR_PLAIN.match(s, i)
            if m is not None:
                parts.append(m.group(0))
                i = m.end()
            if i >= n:
                raise JsonProblem("JSON_SYNTAX", i)
            c = s[i]
            if c == '"':
                return "".join(parts), i + 1
            if c != "\\":
                # a raw control character U+0000..U+001F
                raise JsonProblem("JSON_SYNTAX", i)
            if i + 1 >= n:
                raise JsonProblem("JSON_SYNTAX", i + 1)
            e = s[i + 1]
            if e in _SIMPLE_ESCAPES:
                parts.append(_SIMPLE_ESCAPES[e])
                i += 2
                continue
            if e != "u":
                raise JsonProblem("JSON_SYNTAX", i + 1)
            unit = self.hex4(i + 2)
            if unit is None:
                raise JsonProblem("JSON_SYNTAX", i + 2)
            i += 6
            if 0xD800 <= unit <= 0xDBFF:
                # a high surrogate pairs only with an immediately following \u low surrogate
                if i + 1 < n and s[i] == "\\" and s[i + 1] == "u":
                    low = self.hex4(i + 2)
                    if low is not None and 0xDC00 <= low <= 0xDFFF:
                        parts.append(chr(0x10000 + ((unit - 0xD800) << 10) + (low - 0xDC00)))
                        i += 6
                        continue
                parts.append(chr(unit))
                self.lone_surrogate = True
                continue
            if 0xDC00 <= unit <= 0xDFFF:
                parts.append(chr(unit))
                self.lone_surrogate = True
                continue
            parts.append(chr(unit))


def parse_strict_json(text, max_depth):
    """Parse exactly one JSON value. Returns (value, has_lone_surrogate); raises JsonProblem.

    Representation: object -> dict (insertion order kept, names unique), array -> list,
    string -> str (a valid \\u surrogate pair becomes one supplementary character; an unpaired
    surrogate stays a lone surrogate code point), number -> JNumber, true/false -> bool,
    null -> None.
    """
    reader = _StrictJsonReader(text, max_depth)
    i = reader.skip_ws(0)
    result, i = reader.value(i, 0)
    i = reader.skip_ws(i)
    if i != reader.n:
        raise JsonProblem("JSON_SYNTAX", i)
    return result, reader.lone_surrogate


def json_kind(value):
    """The JSON type of a parsed value."""
    if value is None:
        return "null"
    if value is True or value is False:
        return "boolean"
    if isinstance(value, str):
        return "string"
    if isinstance(value, JNumber):
        return "number"
    if isinstance(value, list):
        return "array"
    if isinstance(value, dict):
        return "object"
    raise TypeError("not a parsed JSON value: %r" % (value,))


# ---------------------------------------------------------------------------------------------
# JCS-WW (TU-4): RFC 8785 restricted to null, booleans, strings, arrays and objects
# ---------------------------------------------------------------------------------------------

class NotJcs(Exception):
    """The value has a number, an unpaired surrogate, or nesting above 64."""


_JCS_ESCAPES = {
    '"': '\\"',
    "\\": "\\\\",
    "\b": "\\b",
    "\f": "\\f",
    "\n": "\\n",
    "\r": "\\r",
    "\t": "\\t",
}


def _jcs_string(text, out):
    parts = ['"']
    for ch in text:
        code = ord(ch)
        if ch in _JCS_ESCAPES:
            parts.append(_JCS_ESCAPES[ch])
        elif code < 0x20:
            parts.append("\\u%04x" % code)
        elif 0xD800 <= code <= 0xDFFF:
            raise NotJcs("unpaired surrogate")
        else:
            parts.append(ch)
    parts.append('"')
    out.append("".join(parts))


def _jcs_value(value, out, depth):
    if value is None:
        out.append("null")
    elif value is True:
        out.append("true")
    elif value is False:
        out.append("false")
    elif isinstance(value, str):
        _jcs_string(value, out)
    elif isinstance(value, JNumber):
        raise NotJcs("number")
    elif isinstance(value, list):
        if depth + 1 > JCS_WW_MAX_NESTING:
            raise NotJcs("nesting")
        out.append("[")
        for index, element in enumerate(value):
            if index:
                out.append(",")
            _jcs_value(element, out, depth + 1)
        out.append("]")
    elif isinstance(value, dict):
        if depth + 1 > JCS_WW_MAX_NESTING:
            raise NotJcs("nesting")
        out.append("{")
        for index, name in enumerate(sorted(value.keys(), key=utf16_key)):
            if index:
                out.append(",")
            _jcs_string(name, out)
            out.append(":")
            _jcs_value(value[name], out, depth + 1)
        out.append("}")
    else:
        raise TypeError("not a parsed JSON value: %r" % (value,))


def jcs_ww(value):
    """The JCS-WW text of a parsed value (a str); raises NotJcs."""
    out = []
    _jcs_value(value, out, 0)
    return "".join(out)


# ---------------------------------------------------------------------------------------------
# Vector kinds
# ---------------------------------------------------------------------------------------------

def run_l0(vector_input):
    """L0 (section 7): SHA-512 of the hex bytes repeated `repeat` times."""
    data = bytes.fromhex(vector_input["hex"])
    repeat = int(vector_input["repeat"])
    h = hashlib.sha512()
    if data and repeat:
        per_chunk = max(1, (1 << 20) // len(data))
        full, rest = divmod(repeat, per_chunk)
        chunk = data * per_chunk
        for _ in range(full):
            h.update(chunk)
        if rest:
            h.update(data * rest)
    return {"digest": h.hexdigest()}


def run_jcs(vector_input):
    """JCS (section 15.3): TU-1 steps 2 to 4 (bound 16) -> NOT_JSON; number/lone -> NOT_JCS."""
    data = bytes.fromhex(vector_input["hex"])
    if data.startswith(BOM):
        return {"refused": "NOT_JSON"}
    text = strict_utf8(data)
    if text is None:
        return {"refused": "NOT_JSON"}
    try:
        value, lone = parse_strict_json(text, JCS_VECTOR_NESTING_DEPTH)
    except JsonProblem:
        return {"refused": "NOT_JSON"}
    if lone:
        return {"refused": "NOT_JCS"}
    try:
        canonical = jcs_ww(value)
    except NotJcs:
        return {"refused": "NOT_JCS"}
    return {"canonical": canonical.encode("utf-8").hex()}


# ---------------------------------------------------------------------------------------------
# Manifest admission (section 9.2 steps 10 to 19)
# ---------------------------------------------------------------------------------------------

MANIFEST_TYPE = "walletwall.integrity.manifest"
MANIFEST_VERSION = "0.1"
KINDS = frozenset(["RELEASE", "EVIDENCE_PACKAGE", "DATASET_EXPORT", "PUBLICATION",
                   "ASSURANCE_ARTIFACT"])
ROOT_SCHEMA = ("type", "manifestVersion", "subject", "files", "selfPath", "sidecarPaths")
ROOT_REQUIRED = ("type", "manifestVersion", "subject", "files")
ROOT_JSON_KIND = {
    "type": "string",
    "manifestVersion": "string",
    "subject": "object",
    "files": "array",
    "selfPath": "string",
    "sidecarPaths": "array",
}
SUBJECT_SCHEMA = ("kind", "id")
SUBJECT_REQUIRED = ("kind", "id")
ENTRY_SCHEMA = ("path", "bytes", "sha512", "sha256")
ENTRY_REQUIRED = ("path", "bytes", "sha512")


class Refused(Exception):
    """A manifest admission error: exactly one is reported (section 9.2)."""

    def __init__(self, error_class, code, reason, pointer):
        Exception.__init__(self, "%s %s" % (error_class, code))
        self.error_class = error_class
        self.code = code
        self.reason = reason
        self.pointer = pointer

    def as_expected(self):
        return {
            "admission": "REFUSED",
            "class": self.error_class,
            "code": self.code,
            "reason": self.reason,
            "pointer": self.pointer,
        }


def _unknown_members(obj, schema):
    """Members not in the schema, in ascending order of their names' UTF-16 code units."""
    return sorted((name for name in obj if name not in schema), key=utf16_key)


def relpath_reason(path):
    """The first failing INVALID_PATH reason of A-ORDER-5 over the whole path, or None.

    RelPath (section 6.1): 1 to 16 segments joined by "/", at most 240 bytes; a segment is 1 to
    64 characters from ALPHA / DIGIT / "." / "_" / "-", is not "." or "..", does not begin with
    "-", does not end with ".", and its stem (before its first ".") is not a reserved device
    name, ignoring ASCII case.
    """
    segments = path.split("/")
    if any(seg == "" for seg in segments):
        return "EMPTY_SEGMENT"
    if any(seg in (".", "..") for seg in segments):
        return "DOT_SEGMENT"
    if any(seg.endswith(".") for seg in segments):
        return "TRAILING_DOT"
    if any(seg.startswith("-") for seg in segments):
        return "LEADING_HYPHEN"
    if any(ch not in SEGMENT_CHARS for seg in segments for ch in seg):
        return "CHARACTER"
    if any(len(seg.encode("utf-8")) > SEGMENT_BYTES for seg in segments):
        return "SEGMENT_TOO_LONG"
    if len(segments) > PATH_SEGMENTS:
        return "TOO_MANY_SEGMENTS"
    if len(path.encode("utf-8")) > PATH_BYTES:
        return "PATH_TOO_LONG"
    if any(ascii_upper(seg.split(".", 1)[0]) in RESERVED_STEMS for seg in segments):
        return "RESERVED_NAME"
    return None


def _check_c4(root):
    """C4 selector (A-ORDER-3, A-PTR-2)."""
    if not isinstance(root, dict):
        raise Refused("C4", "NOT_AN_OBJECT", None, "")
    value = root.get("type")             # absent -> None, which is not a string
    if not (isinstance(value, str) and value == MANIFEST_TYPE):
        raise Refused("C4", "WRONG_TYPE", None, "/type")
    value = root.get("manifestVersion")  # absent -> None, which is not a string
    if not (isinstance(value, str) and value == MANIFEST_VERSION):
        raise Refused("C4", "UNSUPPORTED_VERSION", None, "/manifestVersion")


def _check_c5(root):
    """C5 root shape (A-ORDER-1, A-ORDER-4, A-PTR-3), code-major."""
    if _unknown_members(root, ROOT_SCHEMA):
        raise Refused("C5", "UNKNOWN_MEMBER", None, "")
    for name in ROOT_REQUIRED:
        if name not in root:
            raise Refused("C5", "MISSING_MEMBER", None, "/" + name)
    for name in ROOT_SCHEMA:
        if name in root and isinstance(root[name], JNumber):
            raise Refused("C5", "NUMBER_NOT_ALLOWED", None, "/" + name)
    for name in ROOT_SCHEMA:
        if name in root and json_kind(root[name]) != ROOT_JSON_KIND[name]:
            raise Refused("C5", "WRONG_JSON_TYPE", None, "/" + name)


def _check_c6(root):
    """C6 counts (A-PTR-4); runs only after C5 passed."""
    files = root["files"]
    if len(files) == 0:
        raise Refused("C6", "FILES_EMPTY", None, "/files")
    if len(files) > FILES_MAX:
        raise Refused("C6", "TOO_MANY_FILES", None, "/files")
    if "sidecarPaths" in root:
        sidecars = root["sidecarPaths"]
        if len(sidecars) == 0:
            raise Refused("C6", "SIDECARS_EMPTY", None, "/sidecarPaths")
        if len(sidecars) > SIDECARS_MAX:
            raise Refused("C6", "TOO_MANY_SIDECARS", None, "/sidecarPaths")


def _c7_slots(root):
    """Schema slots of class C7 in A-ORDER-2 traversal order: (pointer, value, JSON kind)."""
    slots = []
    subject = root["subject"]
    for name in SUBJECT_SCHEMA:
        if name in subject:
            slots.append(("/subject/" + name, subject[name], "string"))
    for index, entry in enumerate(root["files"]):
        slots.append(("/files/%d" % index, entry, "object"))
        if isinstance(entry, dict):
            for name in ENTRY_SCHEMA:
                if name in entry:
                    slots.append(("/files/%d/%s" % (index, name), entry[name], "string"))
    if "sidecarPaths" in root:
        for index, element in enumerate(root["sidecarPaths"]):
            slots.append(("/sidecarPaths/%d" % index, element, "string"))
    return slots


def _check_c7(root):
    """C7 nested shape: subject, the files array, each entry, the sidecarPaths array."""
    subject = root["subject"]
    files = root["files"]
    # UNKNOWN_MEMBER: pointer of the containing object
    if _unknown_members(subject, SUBJECT_SCHEMA):
        raise Refused("C7", "UNKNOWN_MEMBER", None, "/subject")
    for index, entry in enumerate(files):
        if isinstance(entry, dict) and _unknown_members(entry, ENTRY_SCHEMA):
            raise Refused("C7", "UNKNOWN_MEMBER", None, "/files/%d" % index)
    # MISSING_MEMBER: pointer of the absent member
    for name in SUBJECT_REQUIRED:
        if name not in subject:
            raise Refused("C7", "MISSING_MEMBER", None, "/subject/" + name)
    for index, entry in enumerate(files):
        if isinstance(entry, dict):
            for name in ENTRY_REQUIRED:
                if name not in entry:
                    raise Refused("C7", "MISSING_MEMBER", None, "/files/%d/%s" % (index, name))
    slots = _c7_slots(root)
    for pointer, value, _expected in slots:
        if isinstance(value, JNumber):
            raise Refused("C7", "NUMBER_NOT_ALLOWED", None, pointer)
    for pointer, value, expected in slots:
        if json_kind(value) != expected:
            raise Refused("C7", "WRONG_JSON_TYPE", None, pointer)


def _check_c8(root):
    """C8 values (A-ORDER-5, A-PTR-4), code-major in A-ORDER-2 traversal order."""
    subject = root["subject"]
    files = root["files"]
    if subject["kind"] not in KINDS:
        raise Refused("C8", "INVALID_KIND", None, "/subject/kind")
    if not is_id(subject["id"]):
        raise Refused("C8", "INVALID_ID", None, "/subject/id")
    for index, entry in enumerate(files):
        reason = relpath_reason(entry["path"])
        if reason is not None:
            raise Refused("C8", "INVALID_PATH", reason, "/files/%d/path" % index)
    if "selfPath" in root:
        reason = relpath_reason(root["selfPath"])
        if reason is not None:
            raise Refused("C8", "INVALID_PATH", reason, "/selfPath")
    for index, element in enumerate(root.get("sidecarPaths", [])):
        reason = relpath_reason(element)
        if reason is not None:
            raise Refused("C8", "INVALID_PATH", reason, "/sidecarPaths/%d" % index)
    for index, entry in enumerate(files):
        if not decu64_syntax(entry["bytes"]):
            raise Refused("C8", "INVALID_DECIMAL", None, "/files/%d/bytes" % index)
    for index, entry in enumerate(files):
        if int(entry["bytes"]) > U64_MAX:
            raise Refused("C8", "DECIMAL_OUT_OF_RANGE", None, "/files/%d/bytes" % index)
    for index, entry in enumerate(files):
        if not is_hex_exact(entry["sha512"], 128):
            raise Refused("C8", "INVALID_HEX", None, "/files/%d/sha512" % index)
        if "sha256" in entry and not is_hex_exact(entry["sha256"], 64):
            raise Refused("C8", "INVALID_HEX", None, "/files/%d/sha256" % index)


def _segment_prefixes(path_bytes):
    """All k-segment prefixes, k = 1 .. number of segments (the last is the path itself)."""
    segments = path_bytes.split(b"/")
    return [b"/".join(segments[:k]) for k in range(1, len(segments) + 1)]


def _check_c9(root):
    """C9 path set (section 6.2), in check order.

    Pointer reading used here (see README): "the element at i" / "the element j" is the JSON
    array element that holds the path: /files/<i> for a files entry, /sidecarPaths/<i> for a
    sidecar, and /selfPath for the self path.
    """
    files = [entry["path"].encode("utf-8") for entry in root["files"]]
    sidecars = [element.encode("utf-8") for element in root.get("sidecarPaths", [])]
    has_self = "selfPath" in root
    self_path = root["selfPath"].encode("utf-8") if has_self else None

    for index in range(1, len(files)):
        if files[index] < files[index - 1]:
            raise Refused("C9", "NOT_SORTED", None, "/files/%d" % index)
    for index in range(1, len(sidecars)):
        if sidecars[index] < sidecars[index - 1]:
            raise Refused("C9", "NOT_SORTED", None, "/sidecarPaths/%d" % index)

    for index in range(1, len(files)):
        if files[index] == files[index - 1]:
            raise Refused("C9", "DUPLICATE_PATH", None, "/files/%d" % index)
    for index in range(1, len(sidecars)):
        if sidecars[index] == sidecars[index - 1]:
            raise Refused("C9", "DUPLICATE_PATH", None, "/sidecarPaths/%d" % index)

    declared = [(path, "/files/%d" % index) for index, path in enumerate(files)]
    if has_self:
        declared.append((self_path, "/selfPath"))
    declared.extend((path, "/sidecarPaths/%d" % index) for index, path in enumerate(sidecars))

    # CASE_FOLD_COLLISION. A folded k-segment prefix has exactly k segments, so one map over
    # all prefixes suffices; while no collision has been found, every folded prefix seen so far
    # has exactly one byte spelling.
    seen = {}
    for path, pointer in declared:
        prefixes = _segment_prefixes(path)
        for prefix in prefixes:
            folded = ascii_lower_bytes(prefix)
            if folded in seen and seen[folded] != prefix:
                raise Refused("C9", "CASE_FOLD_COLLISION", None, pointer)
        for prefix in prefixes:
            seen.setdefault(ascii_lower_bytes(prefix), prefix)

    # PATH_PREFIX_CONFLICT: some earlier i is a segment prefix of j, or j of i.
    earlier_paths = set()
    earlier_proper_prefixes = set()
    for path, pointer in declared:
        proper = _segment_prefixes(path)[:-1]
        if path in earlier_proper_prefixes or any(p in earlier_paths for p in proper):
            raise Refused("C9", "PATH_PREFIX_CONFLICT", None, pointer)
        earlier_paths.add(path)
        earlier_proper_prefixes.update(proper)

    file_set = set(files)
    if has_self and (self_path in file_set or self_path in set(sidecars)):
        raise Refused("C9", "SELF_PATH_CONFLICT", None, "/selfPath")
    for index, path in enumerate(sidecars):
        if path in file_set:
            raise Refused("C9", "SIDECAR_CONFLICT", None, "/sidecarPaths/%d" % index)


def admit_manifest(data):
    """Section 9.2 steps 10 to 19 over the manifest bytes; returns the expected-shaped object."""
    try:
        if data.startswith(BOM):
            raise Refused("C2", "BOM_NOT_ALLOWED", None, None)
        text = strict_utf8(data)
        if text is None:
            raise Refused("C2", "INVALID_UTF8", None, None)
        try:
            root, lone = parse_strict_json(text, MANIFEST_NESTING_DEPTH)
        except JsonProblem as problem:
            raise Refused("C3", problem.code, None, None)
        if lone:
            raise Refused("C3a", "LONE_SURROGATE", None, None)
        _check_c4(root)
        _check_c5(root)
        _check_c6(root)
        _check_c7(root)
        _check_c8(root)
        _check_c9(root)
    except Refused as refusal:
        return refusal.as_expected()
    canonical = jcs_ww(root).encode("utf-8")
    identity = hashlib.sha512(MANIFEST_TAG + b"\x00" + canonical).hexdigest()
    return {"admission": "ADMITTED", "canonical": canonical.hex(), "identity": identity}


def run_manifest(vector_input):
    return admit_manifest(bytes.fromhex(vector_input["hex"]))


# ---------------------------------------------------------------------------------------------
# Expectations (section 13: EP-3, EP-4, EP-5)
# ---------------------------------------------------------------------------------------------

class InputNotUtf8(Exception):
    """An EXPECTATION_ARGUMENT input that is not UTF-8 text: the profile defines no outcome."""


def _expectation_malformed(reason):
    return {"admission": "REFUSED", "class": "E3", "code": "EXPECTATION_MALFORMED",
            "reason": reason}


def run_expectation_argument(vector_input):
    """EP-3: exactly 128 characters (Unicode scalar values) from 0123456789abcdef."""
    text = strict_utf8(bytes.fromhex(vector_input["hex"]))
    if text is None:
        raise InputNotUtf8("argument bytes are not UTF-8")
    if len(text) != 128:
        return _expectation_malformed("DIGEST_LENGTH")
    if not all(c in HEX_LOWER for c in text):
        return _expectation_malformed("DIGEST_CHARACTER")
    return {"admission": "ADMITTED"}


def _sums_refused(error_class, code, reason):
    return {"admission": "REFUSED", "class": error_class, "code": code, "reason": reason}


def admit_sums_file(data, argument, platform):
    """Classes E2 to E4 over a sums file's bytes (EP-4, EP-5)."""
    # E2 (TU-1 steps 2 and 3)
    if data.startswith(BOM):
        return _sums_refused("E2", "BOM_NOT_ALLOWED", None)
    text = strict_utf8(data)
    if text is None:
        return _sums_refused("E2", "INVALID_UTF8", None)
    # E3 (EP-4), first failing reason in the listed order
    if text.count("\n") != 1 or not text.endswith("\n"):
        return _expectation_malformed("LINE_COUNT")
    if "\r" in text:
        return _expectation_malformed("CARRIAGE_RETURN")
    line = text[:-1]
    if line.startswith("\\"):
        return _expectation_malformed("ESCAPED_NAME")
    space = line.find(" ")
    digest = line if space < 0 else line[:space]
    if len(digest) != 128:
        return _expectation_malformed("DIGEST_LENGTH")
    if not all(c in HEX_LOWER for c in digest):
        return _expectation_malformed("DIGEST_CHARACTER")
    separator = line[128:130]
    if separator not in ("  ", " *"):
        return _expectation_malformed("SEPARATOR")
    name = line[130:]
    if name == "":
        return _expectation_malformed("NAME_EMPTY")
    if not all(0x20 <= ord(c) <= 0x7E for c in name):
        return _expectation_malformed("NAME_CHARACTER")
    # E4 (EP-5): last component of name (after its last "/") against the last component of the
    # path argument ("/" and, on Windows, also "\" separate components), byte for byte.
    name_last = name.rsplit("/", 1)[-1].encode("ascii")
    argument_components = argument
    if platform == "WINDOWS":
        argument_components = argument_components.replace(b"\\", b"/")
    argument_last = argument_components.rsplit(b"/", 1)[-1]
    if name_last != argument_last:
        return _sums_refused("E4", "EXPECTATION_NAME_MISMATCH", None)
    return {"admission": "ADMITTED", "digest": digest}


def run_sums_file(vector_input):
    return admit_sums_file(bytes.fromhex(vector_input["hex"]),
                           bytes.fromhex(vector_input["argument"]),
                           vector_input["platform"])


# ---------------------------------------------------------------------------------------------
# PathRef (NP-2, NP-3)
# ---------------------------------------------------------------------------------------------

def is_class_a_segment(name):
    """NP-2 class (a): a `Segment` of the RelPath grammar, with every rule of section 6.1."""
    if not 1 <= len(name) <= SEGMENT_BYTES:
        return False
    if not all(0 <= b < 0x80 and chr(b) in SEGMENT_CHARS for b in name):
        return False
    text = name.decode("ascii")
    if text in (".", "..") or text.startswith("-") or text.endswith("."):
        return False
    if ascii_upper(text.split(".", 1)[0]) in RESERVED_STEMS:
        return False
    return True


def path_ref(relative):
    """NP-3: the RelPath when every level is class (a) and the RelPath limits hold, else ~hex:."""
    levels = relative.split(b"/")
    if (all(is_class_a_segment(level) for level in levels)
            and len(levels) <= PATH_SEGMENTS and len(relative) <= PATH_BYTES):
        return relative.decode("ascii")
    return "~hex:" + relative.hex()


def run_pathref(vector_input):
    return {"pathRef": path_ref(bytes.fromhex(vector_input["hex"]))}


RUNNERS = {
    "L0": run_l0,
    "JCS": run_jcs,
    "MANIFEST": run_manifest,
    "EXPECTATION_ARGUMENT": run_expectation_argument,
    "SUMS_FILE": run_sums_file,
    "PATHREF": run_pathref,
}


# ---------------------------------------------------------------------------------------------
# The vector file (section 15.3): V1, V3, V4, V5. V0 is the operating system's open/read here;
# V2 (the pin built into a verifier) does not apply to this confirmer, which has no pin.
# ---------------------------------------------------------------------------------------------

class VectorFileError(Exception):
    """The vector file cannot be read or does not match the vector-file schema (exit 2)."""


VECTOR_FILE_MEMBERS = frozenset(["type", "vectorsVersion", "profileVersion", "vectors"])
VECTOR_MEMBERS = frozenset(["id", "kind", "input", "expected"])
VECTOR_KINDS = ("L0", "JCS", "MANIFEST", "EXPECTATION_ARGUMENT", "SUMS_FILE", "PATHREF")


def _require(condition, where, what):
    if not condition:
        raise VectorFileError("VECTOR_FILE_MALFORMED: %s: %s" % (where, what))


def _require_members(obj, members, where):
    _require(isinstance(obj, dict), where, "not an object")
    _require(set(obj.keys()) == set(members), where,
             "members %s, expected exactly %s" % (sorted(obj.keys()), sorted(members)))


def _require_string(obj, name, where):
    _require(isinstance(obj[name], str), where, "%s is not a string" % name)


def _require_string_or_null(obj, name, where):
    _require(obj[name] is None or isinstance(obj[name], str), where,
             "%s is not a string or null" % name)


def _require_hex(obj, name, where):
    _require(is_hex_bytes_text(obj[name]), where, "%s is not Hex" % name)


def _check_vector(vector, where):
    _require_members(vector, VECTOR_MEMBERS, where)
    _require(is_id(vector["id"]), where, "id is not an Id")
    where = "vector %s" % vector["id"]
    kind = vector["kind"]
    _require(isinstance(kind, str) and kind in VECTOR_KINDS, where, "unknown kind")
    vin = vector["input"]
    exp = vector["expected"]
    _require(isinstance(vin, dict), where, "input is not an object")
    _require(isinstance(exp, dict), where, "expected is not an object")
    if kind == "L0":
        _require_members(vin, ("hex", "repeat"), where + " input")
        _require_hex(vin, "hex", where)
        _require(is_decu64(vin["repeat"]) and vin["repeat"] != "0", where,
                 "repeat is not a DecU64 of at least 1")
        _require_members(exp, ("digest",), where + " expected")
        _require(is_hex_exact(exp["digest"], 128), where, "digest is not Hex512")
    elif kind == "JCS":
        _require_members(vin, ("hex",), where + " input")
        _require_hex(vin, "hex", where)
        if "canonical" in exp:
            _require_members(exp, ("canonical",), where + " expected")
            _require_hex(exp, "canonical", where)
        else:
            _require_members(exp, ("refused",), where + " expected")
            _require(exp["refused"] in ("NOT_JSON", "NOT_JCS"), where, "refused value")
    elif kind == "MANIFEST":
        _require_members(vin, ("hex",), where + " input")
        _require_hex(vin, "hex", where)
        _require("admission" in exp, where, "expected has no admission")
        if exp["admission"] == "ADMITTED":
            _require_members(exp, ("admission", "canonical", "identity"), where + " expected")
            _require_hex(exp, "canonical", where)
            _require(is_hex_exact(exp["identity"], 128), where, "identity is not Hex512")
        else:
            _require(exp["admission"] == "REFUSED", where, "admission value")
            _require_members(exp, ("admission", "class", "code", "reason", "pointer"),
                             where + " expected")
            _require_string(exp, "class", where)
            _require_string(exp, "code", where)
            _require_string_or_null(exp, "reason", where)
            _require_string_or_null(exp, "pointer", where)
    elif kind == "EXPECTATION_ARGUMENT":
        _require_members(vin, ("hex",), where + " input")
        _require_hex(vin, "hex", where)
        _require("admission" in exp, where, "expected has no admission")
        if exp["admission"] == "ADMITTED":
            _require_members(exp, ("admission",), where + " expected")
        else:
            _require(exp["admission"] == "REFUSED", where, "admission value")
            _require_members(exp, ("admission", "class", "code", "reason"), where + " expected")
            _require(exp["class"] == "E3", where, "class is not E3")
            _require(exp["code"] == "EXPECTATION_MALFORMED", where, "code")
            _require_string(exp, "reason", where)
    elif kind == "SUMS_FILE":
        _require_members(vin, ("hex", "argument", "platform"), where + " input")
        _require_hex(vin, "hex", where)
        _require_hex(vin, "argument", where)
        _require(vin["platform"] in ("POSIX", "WINDOWS"), where, "platform")
        _require("admission" in exp, where, "expected has no admission")
        if exp["admission"] == "ADMITTED":
            _require_members(exp, ("admission", "digest"), where + " expected")
            _require(is_hex_exact(exp["digest"], 128), where, "digest is not Hex512")
        else:
            _require(exp["admission"] == "REFUSED", where, "admission value")
            _require_members(exp, ("admission", "class", "code", "reason"), where + " expected")
            _require_string(exp, "class", where)
            _require_string(exp, "code", where)
            _require_string_or_null(exp, "reason", where)
    else:  # PATHREF
        _require_members(vin, ("hex",), where + " input")
        _require_hex(vin, "hex", where)
        _require_members(exp, ("pathRef",), where + " expected")
        _require_string(exp, "pathRef", where)


def load_vector_file(path):
    """Read and admit the vector file; returns the parsed document or raises VectorFileError."""
    try:
        with open(path, "rb") as handle:
            data = handle.read(VECTOR_FILE_BYTES + 1)   # bounded read (AX-6 spirit)
    except (IOError, OSError) as error:
        raise VectorFileError("cannot read the vector file: %s" % (error,))
    if len(data) > VECTOR_FILE_BYTES:
        raise VectorFileError("VECTOR_FILE_TOO_LARGE")
    if data.startswith(BOM):
        raise VectorFileError("BOM_NOT_ALLOWED")
    text = strict_utf8(data)
    if text is None:
        raise VectorFileError("INVALID_UTF8")
    try:
        doc, lone = parse_strict_json(text, VECTOR_NESTING_DEPTH)
    except JsonProblem as problem:
        raise VectorFileError("%s at character offset %d" % (problem.code, problem.position))
    if lone:
        raise VectorFileError("LONE_SURROGATE")
    _require_members(doc, VECTOR_FILE_MEMBERS, "root")
    _require(doc["type"] == "walletwall.integrity.conformance-vectors", "root", "type")
    _require(doc["vectorsVersion"] == "0.1", "root", "vectorsVersion")
    _require(doc["profileVersion"] == "0.1", "root", "profileVersion")
    vectors = doc["vectors"]
    _require(isinstance(vectors, list) and len(vectors) >= 1, "root", "vectors is not a "
             "non-empty array")
    seen_ids = set()
    for index, vector in enumerate(vectors):
        _check_vector(vector, "vectors[%d]" % index)
        _require(vector["id"] not in seen_ids, "vectors[%d]" % index,
                 "repeated id %s" % vector["id"])
        seen_ids.add(vector["id"])
    return doc


# ---------------------------------------------------------------------------------------------
# Command line
# ---------------------------------------------------------------------------------------------

def _dump(obj):
    return json.dumps(obj, sort_keys=True, separators=(",", ":"), ensure_ascii=True)


def _same(expected, got):
    """Exact member set and values; values are strings or null."""
    if not isinstance(got, dict) or set(expected.keys()) != set(got.keys()):
        return False
    for name, value in expected.items():
        other = got[name]
        if value is None or other is None:
            if not (value is None and other is None):
                return False
        elif not (isinstance(value, str) and isinstance(other, str) and value == other):
            return False
    return True


def main(argv):
    if len(argv) == 1 and argv[0] in ("-h", "--help"):
        sys.stdout.write(__doc__)
        return 0
    if len(argv) > 1:
        sys.stderr.write("usage: python confirm.py [VECTOR_FILE]\n")
        return 2
    if argv:
        path = argv[0]
    else:
        path = os.path.join(os.path.dirname(os.path.abspath(__file__)), os.pardir,
                            "wwip-vectors-0.1.json")
    try:
        doc = load_vector_file(path)
    except VectorFileError as error:
        sys.stderr.write("confirmer: vector file refused: %s\n" % (error,))
        return 2
    total = passed = failed = 0
    for vector in doc["vectors"]:
        total += 1
        try:
            got = RUNNERS[vector["kind"]](vector["input"])
        except Exception as error:  # an implementation fault is a failed vector, never a pass
            got = {"confirmerError": "%s: %s" % (type(error).__name__, error)}
        if _same(vector["expected"], got):
            passed += 1
        else:
            failed += 1
            sys.stdout.write("FAIL %s: expected %s got %s\n"
                             % (vector["id"], _dump(vector["expected"]), _dump(got)))
    sys.stdout.write("confirmer: total %d passed %d failed %d\n" % (total, passed, failed))
    return 0 if failed == 0 else 1


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
