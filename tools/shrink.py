"""Makes vendor/minilm.gz: all-MiniLM-L6-v2 with 4 bits for each weight and 12,000 word parts.

    python tools/shrink.py <folder with model.safetensors and tokenizer.json>

Needs numpy. The model: https://huggingface.co/sentence-transformers/all-MiniLM-L6-v2
"""

import gzip
import json
import struct
import sys
from pathlib import Path

import numpy as np

KEEP, GROUP, LONGEST = 12_000, 64, 128

folder = Path(sys.argv[1])
raw = (folder / "model.safetensors").read_bytes()
size = struct.unpack("<Q", raw[:8])[0]
model = {
    name: np.frombuffer(raw, np.float32, int(np.prod(about["shape"])),
                        8 + size + about["data_offsets"][0]).reshape(about["shape"])
    for name, about in json.loads(raw[8:8 + size]).items()
    if name != "__metadata__" and about["dtype"] == "F32"}
word_of = {number: word for word, number in json.loads(
    (folder / "tokenizer.json").read_text("utf-8"))["model"]["vocab"].items()}
# The list has signs and letters first, then the word parts, the most common ones first.
first = [number for number in range(1996) if not word_of[number].startswith("[unused")]
kept = first + list(range(1996, 1996 + KEEP - len(first)))

parts, data = [], b""


def add(name: str, content: bytes, **about) -> None:
    global data
    data += b"\0" * (-len(data) % 4)
    parts.append({"name": name, "at": len(data), **about})
    data += content


def four_bits(name: str, values: np.ndarray) -> None:
    rows = values.reshape(-1, GROUP)
    scale = (np.abs(rows).max(1) / 7 + 1e-12).astype(np.float16)
    whole = np.round(rows / scale.astype(np.float32)[:, None]).clip(-7, 7) + 8
    whole = whole.astype(np.uint8).reshape(-1)
    add(name, scale.tobytes(), kind="scale")
    add(name, (whole[0::2] | whole[1::2] << 4).tobytes(), kind="q4", shape=list(values.shape))


four_bits("words", model["embeddings.word_embeddings.weight"][kept])
places = (model["embeddings.position_embeddings.weight"][:LONGEST]
          + model["embeddings.token_type_embeddings.weight"][0])
add("places", places.astype(np.float16).tobytes(), kind="f16", shape=list(places.shape))
for name, values in model.items():
    if name.startswith(("pooler", "embeddings.word", "embeddings.pos", "embeddings.token")):
        continue
    name = name.replace("encoder.layer.", "").replace("embeddings.", "e.")
    if values.ndim == 2:
        four_bits(name, values)
    else:
        add(name, values.astype(np.float16).tobytes(), kind="f16", shape=list(values.shape))

head = json.dumps({"vocab": "\n".join(word_of[number] for number in kept), "parts": parts,
                   "places": LONGEST}, ensure_ascii=False, separators=(",", ":")).encode()
head += b" " * (-len(head) % 4)
target = Path(__file__).resolve().parents[1] / "vendor" / "minilm.gz"
target.write_bytes(gzip.compress(struct.pack("<I", len(head)) + head + data, 9, mtime=0))
print(f"{target.name}: {target.stat().st_size / 1e6:.1f} MB")
