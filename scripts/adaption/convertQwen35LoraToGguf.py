#!/usr/bin/env python3
"""Convert a Hugging Face PEFT LoRA checkpoint for Qwen3.5 into GGUF v3 LoRA format.

Zero external dependencies (Python standard library only). Supports F32 and BF16
safetensors inputs and outputs an F32 GGUF adapter compatible with llama.cpp
(`llama-server --lora ...`).
"""

from __future__ import annotations

import argparse
import json
import re
import struct
import sys
from pathlib import Path

GGUF_MAGIC = b"GGUF"
GGUF_VERSION = 3
GGUF_DEFAULT_ALIGNMENT = 32

GGUF_TYPE_FLOAT32 = 6
GGUF_TYPE_STRING = 8
GGML_TYPE_F32 = 0

LAYER_MAP: list[tuple[re.Pattern[str], str]] = [
    (
        re.compile(r"^(?:base_model\.model\.)?(?:model\.)?(?:language_model\.)?layers\.(\d+)\.mlp\.gate_proj\.lora_(A|B)\.weight$"),
        "blk.{layer}.ffn_gate.weight.lora_{ab}",
    ),
    (
        re.compile(r"^(?:base_model\.model\.)?(?:model\.)?(?:language_model\.)?layers\.(\d+)\.mlp\.up_proj\.lora_(A|B)\.weight$"),
        "blk.{layer}.ffn_up.weight.lora_{ab}",
    ),
    (
        re.compile(r"^(?:base_model\.model\.)?(?:model\.)?(?:language_model\.)?layers\.(\d+)\.mlp\.down_proj\.lora_(A|B)\.weight$"),
        "blk.{layer}.ffn_down.weight.lora_{ab}",
    ),
    (
        re.compile(r"^(?:base_model\.model\.)?(?:model\.)?(?:language_model\.)?layers\.(\d+)\.self_attn\.q_proj\.lora_(A|B)\.weight$"),
        "blk.{layer}.attn_q.weight.lora_{ab}",
    ),
    (
        re.compile(r"^(?:base_model\.model\.)?(?:model\.)?(?:language_model\.)?layers\.(\d+)\.self_attn\.k_proj\.lora_(A|B)\.weight$"),
        "blk.{layer}.attn_k.weight.lora_{ab}",
    ),
    (
        re.compile(r"^(?:base_model\.model\.)?(?:model\.)?(?:language_model\.)?layers\.(\d+)\.self_attn\.v_proj\.lora_(A|B)\.weight$"),
        "blk.{layer}.attn_v.weight.lora_{ab}",
    ),
    (
        re.compile(r"^(?:base_model\.model\.)?(?:model\.)?(?:language_model\.)?layers\.(\d+)\.self_attn\.o_proj\.lora_(A|B)\.weight$"),
        "blk.{layer}.attn_output.weight.lora_{ab}",
    ),
]


def pack_gguf_str(text: str) -> bytes:
    raw = text.encode("utf-8")
    return struct.pack("<Q", len(raw)) + raw


def map_peft_name(peft_name: str) -> str:
    for pattern, template in LAYER_MAP:
        m = pattern.match(peft_name)
        if m:
            layer_idx, ab = m.group(1), m.group(2).lower()
            return template.format(layer=layer_idx, ab=ab)
    raise ValueError(f"Unmapped PEFT LoRA tensor name: {peft_name}")


def align_up(value: int, alignment: int = GGUF_DEFAULT_ALIGNMENT) -> int:
    rem = value % alignment
    return value if rem == 0 else value + (alignment - rem)


def bf16_bytes_to_f32_bytes(raw: bytes) -> bytes:
    if len(raw) % 2 != 0:
        raise ValueError("Invalid BF16 byte buffer length")
    count = len(raw) // 2
    u16_vals = struct.unpack(f"<{count}H", raw)
    return struct.pack(f"<{count}I", *(v << 16 for v in u16_vals))


def read_safetensors_header(path: Path) -> tuple[dict[str, dict], int]:
    with path.open("rb") as f:
        header_len_bytes = f.read(8)
        if len(header_len_bytes) != 8:
            raise ValueError(f"Invalid safetensors file: {path}")
        (header_len,) = struct.unpack("<Q", header_len_bytes)
        header_raw = f.read(header_len)
        header = json.loads(header_raw.decode("utf-8"))
        data_base_offset = 8 + header_len
    return header, data_base_offset


def convert_peft_to_gguf(checkpoint_dir: Path, out_file: Path) -> dict[str, object]:
    adapter_cfg_path = checkpoint_dir / "adapter_config.json"
    safetensors_path = checkpoint_dir / "adapter_model.safetensors"
    if not adapter_cfg_path.exists():
        raise FileNotFoundError(f"Missing adapter_config.json in {checkpoint_dir}")
    if not safetensors_path.exists():
        raise FileNotFoundError(f"Missing adapter_model.safetensors in {checkpoint_dir}")

    adapter_cfg = json.loads(adapter_cfg_path.read_text(encoding="utf-8"))
    if adapter_cfg.get("peft_type") != "LORA":
        raise ValueError(f"Unsupported peft_type: {adapter_cfg.get('peft_type')}")
    if adapter_cfg.get("use_dora"):
        raise ValueError("DoRA adapters are not supported by this converter")

    lora_alpha = float(adapter_cfg["lora_alpha"])
    rank = int(adapter_cfg["r"])

    header, data_base_offset = read_safetensors_header(safetensors_path)

    tensors: list[dict[str, object]] = []
    rel_offset = 0
    dtype_counts: dict[str, int] = {}

    for peft_name, meta in header.items():
        if peft_name == "__metadata__":
            continue
        dtype = str(meta["dtype"])
        shape = [int(d) for d in meta["shape"]]
        start, end = int(meta["data_offsets"][0]), int(meta["data_offsets"][1])
        if len(shape) != 2:
            raise ValueError(f"Expected 2D tensor for {peft_name}, got shape {shape}")
        if dtype not in ("F32", "BF16"):
            raise ValueError(f"Unsupported safetensors dtype {dtype} on {peft_name}")

        gguf_name = map_peft_name(peft_name)
        gguf_ne = list(reversed(shape))  # PyTorch [rows, cols] -> GGML [ne0=cols, ne1=rows]
        n_elems = shape[0] * shape[1]
        out_nbytes = n_elems * 4  # written as GGML_TYPE_F32

        tensors.append(
            {
                "peft_name": peft_name,
                "gguf_name": gguf_name,
                "dtype": dtype,
                "src_start": data_base_offset + start,
                "src_nbytes": end - start,
                "ne": gguf_ne,
                "out_offset": rel_offset,
                "out_nbytes": out_nbytes,
            }
        )
        dtype_counts[dtype] = dtype_counts.get(dtype, 0) + 1
        rel_offset = align_up(rel_offset + out_nbytes)

    if not tensors:
        raise ValueError("No LoRA tensors found in safetensors file")

    # Verify every layer has paired lora_a and lora_b with matching rank
    pair_check: dict[str, dict[str, list[int]]] = {}
    for t in tensors:
        gname = str(t["gguf_name"])
        base, suffix = gname.rsplit(".", 1)
        pair_check.setdefault(base, {})[suffix] = t["ne"]  # type: ignore[assignment]
    for base, sides in pair_check.items():
        if "lora_a" not in sides or "lora_b" not in sides:
            raise ValueError(f"Unpaired LoRA tensor for {base}: {list(sides.keys())}")
        if sides["lora_a"][1] != sides["lora_b"][0]:
            raise ValueError(
                f"Rank mismatch on {base}: lora_a ne={sides['lora_a']}, lora_b ne={sides['lora_b']}"
            )

    kvs: list[tuple[str, int, bytes]] = [
        ("general.type", GGUF_TYPE_STRING, pack_gguf_str("adapter")),
        ("general.architecture", GGUF_TYPE_STRING, pack_gguf_str("qwen35")),
        ("adapter.type", GGUF_TYPE_STRING, pack_gguf_str("lora")),
        ("adapter.lora.alpha", GGUF_TYPE_FLOAT32, struct.pack("<f", lora_alpha)),
    ]

    out_file.parent.mkdir(parents=True, exist_ok=True)
    with safetensors_path.open("rb") as src_f, out_file.open("wb") as dst_f:
        dst_f.write(GGUF_MAGIC)
        dst_f.write(struct.pack("<I", GGUF_VERSION))
        dst_f.write(struct.pack("<Q", len(tensors)))
        dst_f.write(struct.pack("<Q", len(kvs)))

        for key, vtype, val_bytes in kvs:
            dst_f.write(pack_gguf_str(key))
            dst_f.write(struct.pack("<I", vtype))
            dst_f.write(val_bytes)

        for t in tensors:
            ne = t["ne"]  # type: ignore[assignment]
            dst_f.write(pack_gguf_str(str(t["gguf_name"])))
            dst_f.write(struct.pack("<I", len(ne)))
            for dim in ne:
                dst_f.write(struct.pack("<Q", int(dim)))
            dst_f.write(struct.pack("<I", GGML_TYPE_F32))
            dst_f.write(struct.pack("<Q", int(t["out_offset"])))  # type: ignore[arg-type]

        cur_pos = dst_f.tell()
        header_pad = align_up(cur_pos) - cur_pos
        if header_pad:
            dst_f.write(b"\x00" * header_pad)

        data_start = dst_f.tell()
        for t in tensors:
            expected_pos = data_start + int(t["out_offset"])  # type: ignore[arg-type]
            pad_before = expected_pos - dst_f.tell()
            if pad_before < 0:
                raise RuntimeError("GGUF write offset underflow")
            if pad_before:
                dst_f.write(b"\x00" * pad_before)

            src_f.seek(int(t["src_start"]))  # type: ignore[arg-type]
            raw = src_f.read(int(t["src_nbytes"]))  # type: ignore[arg-type]
            if len(raw) != int(t["src_nbytes"]):  # type: ignore[arg-type]
                raise IOError(f"Short read for {t['peft_name']}")
            if t["dtype"] == "BF16":
                raw = bf16_bytes_to_f32_bytes(raw)
            dst_f.write(raw)

        end_pad = align_up(dst_f.tell() - data_start) - (dst_f.tell() - data_start)
        if end_pad:
            dst_f.write(b"\x00" * end_pad)

    return {
        "checkpointDir": str(checkpoint_dir),
        "outFile": str(out_file),
        "tensorCount": len(tensors),
        "pairCount": len(pair_check),
        "rank": rank,
        "loraAlpha": lora_alpha,
        "inputDtypes": dtype_counts,
        "outputBytes": out_file.stat().st_size,
    }


def main() -> int:
    parser = argparse.ArgumentParser(description="Convert Qwen3.5 PEFT LoRA safetensors to GGUF v3.")
    parser.add_argument(
        "--checkpoint-dir",
        type=Path,
        default=Path("datasets/checkpoints/qwen35-4b-iter1"),
        help="Directory containing adapter_config.json and adapter_model.safetensors",
    )
    parser.add_argument(
        "--out-file",
        type=Path,
        default=Path("datasets/checkpoints/qwen35-4b-iter1/qwen35-4b-iter1-lora.gguf"),
        help="Destination GGUF adapter file path",
    )
    args = parser.parse_args()

    try:
        summary = convert_peft_to_gguf(args.checkpoint_dir.resolve(), args.out_file.resolve())
        print("[convertQwen35LoraToGguf] Success:", json.dumps(summary, indent=2))
        return 0
    except Exception as exc:  # noqa: BLE001
        print(f"[convertQwen35LoraToGguf] Error: {exc}", file=sys.stderr)
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
