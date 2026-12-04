"""Import original photographs without modifying them or writing the shared journal.

Dates come from capture EXIF, then an explicit filename date; never file mtime.
Run --scan-only first, then --run. An audit directory supports resumable runs.
"""
from __future__ import annotations

import argparse
from collections import Counter, defaultdict
from concurrent.futures import ThreadPoolExecutor, as_completed
from datetime import datetime
import hashlib
import json
import math
import os
from pathlib import Path
import re
import shutil
import subprocess
import time
import warnings
import xml.etree.ElementTree as ET

from PIL import Image, ImageOps
import pillow_heif

pillow_heif.register_heif_opener()
pillow_heif.options.DECODE_THREADS = 2
Image.MAX_IMAGE_PIXELS = 80_000_000
warnings.simplefilter("error", Image.DecompressionBombWarning)
ROOT = Path(__file__).resolve().parents[1]
SOURCE = Path(r"C:\Users\86135\Pictures")
STATIC = {".heic", ".heif", ".jpg", ".jpeg", ".png", ".webp", ".avif", ".tif", ".tiff", ".gif"}
VIDEO = {".mov", ".mp4", ".webm"}
EXCLUDED_DIRS = {"壁纸", "camera roll", "saved pictures", "screenshots", ".thumbnails", "$recycle.bin"}


def write_json(path, value):
    path.parent.mkdir(parents=True, exist_ok=True)
    temporary = path.with_name(path.name + ".tmp")
    temporary.write_text(json.dumps(value, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    os.replace(temporary, path)


def sha256(path):
    digest = hashlib.sha256()
    with path.open("rb") as stream:
        for chunk in iter(lambda: stream.read(1024 * 1024), b""):
            digest.update(chunk)
    return digest.hexdigest()


def clean_text(value):
    if isinstance(value, bytes):
        if b"\0" in value:
            try:
                value = value.decode("utf-16-le")
            except UnicodeDecodeError:
                value = value.decode("utf-8", errors="replace")
        else:
            value = value.decode("utf-8", errors="replace")
    return str(value or "").strip("\0 \r\n\t")


def capture_time(value, offset=""):
    text = clean_text(value)
    match = re.fullmatch(r"(\d{4})[:/-](\d{2})[:/-](\d{2})[ T](\d{2}):(\d{2}):(\d{2})(?:\.\d+)?", text)
    if not match:
        return None
    try:
        date = datetime(*map(int, match.groups()))
    except ValueError:
        return None
    iso = date.isoformat(timespec="seconds")
    offset = clean_text(offset)
    if re.fullmatch(r"[+-]\d{4}", offset):
        offset = offset[:3] + ":" + offset[3:]
    if re.fullmatch(r"[+-](?:0\d|1[0-4]):[0-5]\d", offset) and (offset[1:3] != "14" or offset[-2:] == "00"):
        iso += offset
    elif offset in {"Z", "z"}:
        iso += "Z"
    return {"date": iso[:10], "capturedAt": iso}


def filename_time(name):
    # Restrict to an explicit date near the beginning, not arbitrary embedded digits.
    match = re.match(r"^(?:IMG[_-])?(\d{4})[_-]?(\d{2})[_-]?(\d{2})(?:[_ T-]?(\d{2})[_:-]?(\d{2})[_:-]?(\d{2}))?(?:[_ .-]|$)", name)
    if not match:
        return None
    year, month, day, hour, minute, second = match.groups()
    try:
        date = datetime(int(year), int(month), int(day), int(hour or 0), int(minute or 0), int(second or 0))
    except ValueError:
        return None
    result = {"date": date.date().isoformat(), "dateSource": "filename"}
    # A date-only filename does not establish midnight as the real capture time.
    if hour is not None:
        result["capturedAt"] = date.isoformat(timespec="seconds")
    return result


def coordinates_from_gps(gps):
    def dms(value, ref, positive, negative):
        if not isinstance(value, (tuple, list)) or len(value) != 3:
            raise ValueError("GPS DMS missing")
        parts = [float(part) for part in value]
        if not all(math.isfinite(part) for part in parts) or not (0 <= parts[1] < 60 and 0 <= parts[2] < 60):
            raise ValueError("Invalid GPS rational")
        direction = clean_text(ref).upper()
        if direction not in {positive, negative}:
            raise ValueError("GPS hemisphere missing")
        return (parts[0] + parts[1] / 60 + parts[2] / 3600) * (-1 if direction == negative else 1)
    try:
        latitude = dms(gps.get(2), gps.get(1), "N", "S")
        longitude = dms(gps.get(4), gps.get(3), "E", "W")
        if not (-90 <= latitude <= 90 and -180 <= longitude <= 180):
            return None
        return {"latitude": round(latitude, 8), "longitude": round(longitude, 8)}
    except (ValueError, TypeError, ZeroDivisionError, OverflowError):
        return None


def embedded_location(exif, info):
    values = []
    raw = info.get("xmp") or info.get("XML:com.adobe.xmp")
    if raw:
        if isinstance(raw, str):
            raw = raw.encode("utf-8")
        try:
            tree = ET.fromstring(raw.rstrip(b"\0 \r\n\t"))
            wanted = {"City", "Location", "Sublocation", "ProvinceState", "State", "CountryName", "Country"}
            for node in tree.iter():
                for key, value in [(node.tag, node.text), *node.attrib.items()]:
                    if key.rsplit("}", 1)[-1] in wanted and value:
                        text = clean_text(value)
                        if text and not text.startswith(("http:", "https:", "urn:")) and text not in values:
                            values.append(text)
        except (ET.ParseError, ValueError, TypeError):
            pass
    # Only a labeled location in a free-text tag is interpreted as a place.
    for key in (270, 40091, 40092, 40094, 40095):
        text = clean_text(exif.get(key))
        match = re.search(r"(?:地点|位置|拍摄于|城市|location|city)\s*[:：=]\s*([^;；\r\n]{1,100})", text, flags=re.I)
        if match and match.group(1).strip() not in values:
            values.append(match.group(1).strip())
    return " · ".join(values)[:160]


def extract_metadata(path):
    result = {"location": ""}
    with Image.open(path) as image:
        exif = image.getexif()
        try:
            nested = exif.get_ifd(34665)
        except (KeyError, ValueError, TypeError):
            nested = {}
        fields = {**dict(exif), **nested}
        for timestamp, offset in ((36867, 36881), (36868, 36882)):
            found = capture_time(fields.get(timestamp), fields.get(offset))
            if found:
                result.update(found, dateSource="exif")
                break
        if "date" not in result:
            result.update(filename_time(path.name) or {})
        try:
            gps = exif.get_ifd(34853)
        except (KeyError, ValueError, TypeError):
            gps = {}
        coords = coordinates_from_gps(gps)
        if coords:
            result["coordinates"] = coords
        if gps.get(31) is not None:
            try:
                accuracy = float(gps[31])
                if math.isfinite(accuracy) and accuracy >= 0:
                    result["gpsAccuracyMeters"] = accuracy
            except (ValueError, TypeError, ZeroDivisionError):
                pass
        result["location"] = embedded_location(fields, image.info)
        result["originalWidth"], result["originalHeight"] = image.size
    return result


def source_files(source):
    files, excluded = [], []
    for directory, children, names in os.walk(source, followlinks=False):
        keep = []
        for child in children:
            candidate = Path(directory) / child
            if child.casefold() in EXCLUDED_DIRS or child.startswith(".") or candidate.is_symlink():
                excluded.append(str(candidate.relative_to(source)))
            else:
                keep.append(child)
        children[:] = keep
        for name in names:
            candidate = Path(directory) / name
            if not candidate.is_symlink():
                files.append(candidate)
    return sorted(files, key=lambda path: str(path.relative_to(source)).casefold()), excluded


def legacy_sources(source):
    index_path = ROOT / ".qa" / "photo-index.json"
    selection_path = ROOT / ".qa" / "selection.json"
    if not index_path.exists() or not selection_path.exists():
        return {}
    index = json.loads(index_path.read_text(encoding="utf-8"))
    selected = json.loads(selection_path.read_text(encoding="utf-8"))
    return {str((source / index[str(entry[0])]).resolve()).casefold(): f"photo-{number:02}" for number, entry in enumerate(selected, 1)}


def scan(source, audit_dir):
    files, excluded = source_files(source)
    static = [path for path in files if path.suffix.casefold() in STATIC]
    videos = [path for path in files if path.suffix.casefold() in VIDEO]
    legacy = legacy_sources(source)
    video_map = defaultdict(list)
    for path in videos:
        video_map[str(path.with_suffix("")).casefold()].append(path)
    items, errors = [], []
    paired = set()
    for number, path in enumerate(static, 1):
        item = {"sourcePath": str(path), "relativePath": str(path.relative_to(source)), "sourceHash": sha256(path), "bytes": path.stat().st_size}
        try:
            item["metadata"] = extract_metadata(path)
        except Exception as exc:
            errors.append({"sourcePath": str(path), "error": f"{type(exc).__name__}: {exc}"})
            item["metadataError"] = f"{type(exc).__name__}: {exc}"
            item["metadata"] = filename_time(path.name) or {"location": ""}
        item["legacyId"] = legacy.get(str(path.resolve()).casefold())
        candidates = sorted(video_map.get(str(path.with_suffix("")).casefold(), []), key=lambda p: (p.suffix.casefold() != ".mov", str(p)))
        item["pairedVideos"] = [str(p) for p in candidates]
        paired.update(candidates)
        items.append(item)
        if number % 100 == 0 or number == len(static):
            print(f"SCAN {number}/{len(static)}", flush=True)
    known = [item["metadata"]["date"] for item in items if item["metadata"].get("date")]
    report = {"sourceRoot": str(source), "totalFiles": len(files), "staticCount": len(static), "extensions": dict(Counter(p.suffix.casefold() or "(none)" for p in files)),
              "excludedDirectories": excluded, "videoCount": len(videos), "pairedVideoCount": len(paired),
              "unpairedVideos": [str(p.relative_to(source)) for p in videos if p not in paired],
              "dateRange": [min(known), max(known)] if known else [], "dateSources": dict(Counter(item["metadata"].get("dateSource", "unknown") for item in items)),
              "withCoordinates": sum("coordinates" in item["metadata"] for item in items), "withExplicitOffset": sum(bool(re.search(r"(?:Z|[+-]\d\d:\d\d)$", item["metadata"].get("capturedAt", ""))) for item in items),
              "withEmbeddedLocation": sum(bool(item["metadata"].get("location")) for item in items), "metadataErrors": errors,
              "unknownDates": [item["relativePath"] for item in items if "date" not in item["metadata"]],
              "filenameExifDateConflicts": [{"file": item["relativePath"], "filenameDate": filename_time(Path(item["sourcePath"]).name)["date"], "exifDate": item["metadata"]["date"]} for item in items if item["metadata"].get("dateSource") == "exif" and filename_time(Path(item["sourcePath"]).name) and filename_time(Path(item["sourcePath"]).name)["date"] != item["metadata"]["date"]]}
    write_json(audit_dir / "catalog.json", {"items": items, "report": report})
    print(json.dumps(report, ensure_ascii=False, indent=2), flush=True)
    return items, report


def convert_photo(path, photo, legacy=False):
    target, thumb = ROOT / photo["src"], ROOT / photo["thumbnail"]
    target.parent.mkdir(parents=True, exist_ok=True)
    with Image.open(path) as original:
        image = ImageOps.exif_transpose(original)
        image.thumbnail((1920, 1920), Image.Resampling.LANCZOS)
        mode = "RGBA" if "A" in image.getbands() else "RGB"
        image = image.convert(mode)
        clean = Image.new(mode, image.size)
        clean.paste(image)
        photo["width"], photo["height"] = clean.size
        if not legacy or not target.is_file():
            clean.save(target, "WEBP", quality=82, method=4, exif=b"", xmp=b"", icc_profile=b"")
        clean.thumbnail((480, 480), Image.Resampling.LANCZOS)
        # Legacy thumbnails use a new 480 variant to avoid replacing any original UI copy.
        clean.save(thumb, "WEBP", quality=77, method=4, exif=b"", xmp=b"", icc_profile=b"")
    with Image.open(target) as check:
        if check.info.get("exif") or check.info.get("xmp") or check.getexif():
            raise ValueError("Output image unexpectedly retains source metadata")


def convert_live(source, destination, ffmpeg):
    destination.parent.mkdir(parents=True, exist_ok=True)
    if destination.is_file() and destination.stat().st_size > 0:
        return
    temporary = destination.with_name(destination.stem + ".part.mp4")
    try:
        subprocess.run([ffmpeg, "-hide_banner", "-loglevel", "error", "-nostdin", "-y", "-threads", "2", "-i", str(source),
                        "-map", "0:v:0", "-t", "4", "-vf", "scale='min(720,iw)':'min(720,ih)':force_original_aspect_ratio=decrease:force_divisible_by=2",
                        "-r", "30", "-an", "-c:v", "libx264", "-preset", "veryfast", "-crf", "23", "-pix_fmt", "yuv420p", "-threads", "2",
                        "-movflags", "+faststart", "-map_metadata", "-1", "-map_chapters", "-1", str(temporary)], check=True, capture_output=True, timeout=120)
        os.replace(temporary, destination)
    finally:
        temporary.unlink(missing_ok=True)


def process_group(group, existing, ffmpeg, audit_dir):
    representative = next((item for item in group if item.get("legacyId")), group[0])
    digest = representative["sourceHash"]
    legacy_id = next((item["legacyId"] for item in group if item.get("legacyId")), None)
    previous = next((photo for photo in existing if photo.get("sourceHash") == digest or photo["id"] == legacy_id), None)
    identifier = previous["id"] if previous else f"import-{digest[:16]}"
    metadata = representative["metadata"]
    if sha256(Path(representative["sourcePath"])) != digest:
        raise ValueError("Source changed after catalog scan; rescan before importing")
    day = metadata.get("date")
    title = f"{int(day[:4])}年{int(day[5:7])}月{int(day[8:])}日的回忆" if day else "拍摄日期待确认的回忆"
    photo = dict(previous) if previous else {"id": identifier, "src": f"assets/photos/{identifier}.webp", "title": title, "category": "日常"}
    photo["thumbnail"] = f"assets/photos/{identifier}-thumb-480.webp" if previous else f"assets/photos/{identifier}-thumb.webp"
    for key in ("date", "capturedAt", "dateSource", "coordinates"):
        if key in metadata:
            photo[key] = metadata[key]
    photo["sourceHash"] = digest
    if not photo.get("location"):
        photo["location"] = metadata.get("location", "")
    errors = []
    convert_photo(Path(representative["sourcePath"]), photo, legacy=previous is not None)
    candidates = [p for item in group for p in item["pairedVideos"]]
    live_source = None
    if candidates:
        live_source = Path(candidates[0])
        try:
            if not ffmpeg:
                raise RuntimeError("FFmpeg not found")
            destination = ROOT / f"assets/live/{identifier}.mp4"
            convert_live(live_source, destination, ffmpeg)
            photo["liveVideo"] = destination.relative_to(ROOT).as_posix()
        except Exception as exc:
            errors.append({"phase": "live", "source": str(live_source), "error": f"{type(exc).__name__}: {exc}"})
    result = {"photo": photo, "legacy": bool(previous), "sourceHash": digest, "sources": [item["sourcePath"] for item in group], "metadata": metadata,
              "liveSource": str(live_source) if live_source else None, "errors": errors}
    write_json(audit_dir / "completed" / f"{identifier}.json", result)
    return result


def run(items, scan_report, audit_dir, workers):
    manifest_path = ROOT / "assets/photos/manifest.json"
    existing = json.loads(manifest_path.read_text(encoding="utf-8")) if manifest_path.exists() else []
    write_json(audit_dir / "manifest-before.json", existing)
    ffmpeg = shutil.which("ffmpeg")
    if not ffmpeg:
        try:
            import imageio_ffmpeg
            ffmpeg = imageio_ffmpeg.get_ffmpeg_exe()
        except ImportError:
            pass
    groups = defaultdict(list)
    for item in items:
        groups[item["sourceHash"]].append(item)
    results, failures = [], []
    started = time.monotonic()
    completed_by_hash = {}
    if (audit_dir / "completed").exists():
        for record_path in (audit_dir / "completed").glob("*.json"):
            saved = json.loads(record_path.read_text(encoding="utf-8"))
            completed_by_hash[saved["sourceHash"]] = saved
    with ThreadPoolExecutor(max_workers=workers) as pool:
        futures = {}
        for group in groups.values():
            source_hash = group[0]["sourceHash"]
            saved = completed_by_hash.get(source_hash)
            if saved:
                if not saved.get("errors") and (ROOT / saved["photo"]["src"]).is_file() and (ROOT / saved["photo"]["thumbnail"]).is_file() and sha256(Path(group[0]["sourcePath"])) == source_hash:
                    results.append(saved)
                    continue
            futures[pool.submit(process_group, group, existing, ffmpeg, audit_dir)] = group
        for future in as_completed(futures):
            group = futures[future]
            try:
                results.append(future.result())
            except Exception as exc:
                failures.append({"sources": [item["sourcePath"] for item in group], "sourceHash": group[0]["sourceHash"], "error": f"{type(exc).__name__}: {exc}"})
            completed = len(results) + len(failures)
            if completed % 20 == 0 or completed == len(groups):
                progress = {"completed": completed, "uniqueSources": len(groups), "elapsedSeconds": round(time.monotonic() - started), "imageErrors": len(failures), "liveErrors": sum(len(item["errors"]) for item in results)}
                write_json(audit_dir / "progress.json", progress)
                print("IMPORT " + json.dumps(progress), flush=True)
    results.sort(key=lambda item: item["sources"][0].casefold())
    dated = [item for item in results if item["photo"].get("date")]
    pending = [item for item in results if not item["photo"].get("date")]
    legacy_updates = [item["photo"] for item in dated if item["legacy"]]
    new_photos = [item["photo"] for item in dated if not item["legacy"]]
    fresh_manifest = json.loads(manifest_path.read_text(encoding="utf-8")) if manifest_path.exists() else []
    by_id = {photo["id"]: photo for photo in fresh_manifest}
    # Enrich technical capture metadata but preserve existing names/categories/ordering.
    for photo in legacy_updates:
        original = by_id.get(photo["id"])
        if original:
            for key in ("capturedAt", "dateSource", "coordinates", "sourceHash", "liveVideo"):
                if key in photo:
                    original[key] = photo[key]
            original["thumbnail"] = photo["thumbnail"]
            if not original.get("location"):
                original["location"] = photo.get("location", "")
    for photo in new_photos:
        if photo["id"] not in by_id:
            fresh_manifest.append(photo)
            by_id[photo["id"]] = photo
    report = {**scan_report, "uniqueStaticHashes": len(groups), "duplicateSourceFiles": sum(len(group) - 1 for group in groups.values()), "newPhotos": len(new_photos), "legacyUpdated": len(legacy_updates),
              "successfulPhotos": len(results), "manifestPhotos": len(fresh_manifest), "livePhotos": sum(bool(item["photo"].get("liveVideo")) for item in results),
              "pendingDates": [item["photo"] for item in pending], "imageFailures": failures,
              "liveFailures": [error for item in results for error in item["errors"]], "elapsedSeconds": round(time.monotonic() - started),
              "auditDirectory": str(audit_dir), "sourceFilesModified": False, "externalGeolocationRequests": 0}
    batch = {"photos": new_photos, "report": report, "legacyUpdates": legacy_updates}
    write_json(manifest_path, fresh_manifest)
    write_json(audit_dir / "current-batch.json", batch)
    write_json(ROOT / ".qa/photo-import/current-batch.json", batch)
    write_json(audit_dir / "source-hash-registry.json", [{"sourceHash": item["sourceHash"], "photoId": item["photo"]["id"], "sourcePaths": item["sources"], "liveSource": item["liveSource"]} for item in results])
    print("COMPLETE " + json.dumps({key: report[key] for key in ("newPhotos", "legacyUpdated", "successfulPhotos", "manifestPhotos", "livePhotos", "elapsedSeconds")}), flush=True)
    print(f"Batch: {ROOT / '.qa/photo-import/current-batch.json'}", flush=True)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--source", type=Path, default=SOURCE)
    parser.add_argument("--audit-dir", type=Path)
    parser.add_argument("--scan-only", action="store_true")
    parser.add_argument("--run", action="store_true")
    parser.add_argument("--workers", type=int, default=2, choices=(1, 2, 3))
    args = parser.parse_args()
    audit_dir = (args.audit_dir or ROOT / f".qa/photo-import-{datetime.now().strftime('%Y%m%d-%H%M%S')}").resolve()
    allowed = (ROOT / ".qa").resolve()
    if not audit_dir.is_relative_to(allowed):
        parser.error("Audit directory must remain inside the project's .qa directory")
    audit_dir.mkdir(parents=True, exist_ok=True)
    catalog = audit_dir / "catalog.json"
    if catalog.exists():
        saved = json.loads(catalog.read_text(encoding="utf-8"))
        items, report = saved["items"], saved["report"]
    else:
        items, report = scan(args.source.resolve(), audit_dir)
    if args.run and not args.scan_only:
        run(items, report, audit_dir, args.workers)
    else:
        print(f"Scan saved: {catalog}\nRun with: python scripts/import_photos.py --run --audit-dir {audit_dir}", flush=True)


if __name__ == "__main__":
    main()
