"""Bounded ZIP validation/extraction into a fresh private staging directory only."""
import argparse
import json
import re
import stat
from pathlib import Path, PurePosixPath
from zipfile import ZIP_STORED, ZIP_DEFLATED, ZipFile

MAX_ENTRIES = 30000
MAX_BYTES = 2 * 1024 * 1024 * 1024
MAX_JSON = 150 * 1024 * 1024
UUID = r"[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}"
ALLOWED = re.compile(r"(?:journal\.json|assets/photos/[a-z0-9][a-z0-9._-]{0,160}\.(?:webp|jpe?g|png)|assets/live/[a-z0-9][a-z0-9._-]{0,160}\.mp4|media/" + UUID + r"\.(?:webp|jpe?g|png|gif|avif|mp4|webm))", re.IGNORECASE)


def extract(archive, staging):
    staging = Path(staging).resolve(strict=True)
    if not staging.is_dir() or any(staging.iterdir()):
        raise ValueError("恢复暂存目录必须是空目录")
    with ZipFile(archive) as bundle:
        entries = bundle.infolist()
        if len(entries) > MAX_ENTRIES:
            raise ValueError("ZIP 文件数量超过 30000 条上限")
        names = set()
        total = 0
        for entry in entries:
            name = entry.filename
            if (not ALLOWED.fullmatch(name) or "\\" in name or "\x00" in name
                    or any(part in (".", "..", "") for part in name.split("/"))
                    or PurePosixPath(name).is_absolute()):
                raise ValueError("ZIP 含不支持或越界的文件路径")
            if name.casefold() in names:
                raise ValueError("ZIP 包含重复文件路径")
            names.add(name.casefold())
            mode = entry.external_attr >> 16
            kind = stat.S_IFMT(mode)
            if entry.is_dir() or (kind and kind != stat.S_IFREG):
                raise ValueError("ZIP 不能包含目录、符号链接或特殊文件")
            if entry.flag_bits & 1 or entry.compress_type not in (ZIP_STORED, ZIP_DEFLATED):
                raise ValueError("ZIP 加密或压缩方式不受支持")
            if entry.file_size < 0 or (name == "journal.json" and entry.file_size > MAX_JSON):
                raise ValueError("日记 JSON 超过大小限制")
            total += entry.file_size
            if total > MAX_BYTES:
                raise ValueError("ZIP 解压总量超过 2 GB 上限")
        if "journal.json" not in names:
            raise ValueError("ZIP 缺少 journal.json")
        written = 0
        for entry in entries:
            destination = staging.joinpath(*PurePosixPath(entry.filename).parts)
            if not destination.resolve().is_relative_to(staging):
                raise ValueError("ZIP 路径超出暂存目录")
            destination.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
            size = 0
            with bundle.open(entry) as source, destination.open("xb") as output:
                while block := source.read(1024 * 1024):
                    size += len(block)
                    written += len(block)
                    if size > entry.file_size or written > MAX_BYTES:
                        raise ValueError("ZIP 实际解压量超出声明或限制")
                    output.write(block)
            if size != entry.file_size:
                raise ValueError("ZIP 文件数据不完整")
        return {"entries": len(entries), "bytes": total}


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--archive", required=True)
    parser.add_argument("--staging", required=True)
    args = parser.parse_args()
    try:
        print(json.dumps(extract(args.archive, args.staging)))
    except Exception as error:
        parser.exit(1, f"无法安全读取 ZIP：{error}\n")
