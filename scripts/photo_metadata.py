"""Read capture EXIF for uploads without changing the original or doing any I/O.

This standalone parser uses the same capture-date and GPS rules as the bulk importer.
It accepts an already-open Pillow image, so conversion and metadata extraction read
the same upload. It never infers a capture date from a temporary filename or mtime.
"""
from datetime import datetime
import math
import re


def _text(value):
    if isinstance(value, bytes):
        # EXIF timestamps and GPS refs are ASCII, occasionally NUL-terminated.
        # Do not mistake one trailing NUL for an entire UTF-16 string.
        value = value.decode("utf-8", errors="replace")
    return str(value or "").strip("\0 \r\n\t")


def capture_time(value, offset=""):
    """Return a real local capture date/time, retaining only an explicit offset."""
    match = re.fullmatch(r"(\d{4})[:/-](\d{2})[:/-](\d{2})[ T](\d{2}):(\d{2}):(\d{2})(?:\.\d+)?", _text(value))
    if not match:
        return None
    try:
        timestamp = datetime(*map(int, match.groups())).isoformat(timespec="seconds")
    except ValueError:
        return None
    offset = _text(offset)
    if re.fullmatch(r"[+-]\d{4}", offset):
        offset = offset[:3] + ":" + offset[3:]
    if re.fullmatch(r"[+-](?:0\d|1[0-4]):[0-5]\d", offset) and (offset[1:3] != "14" or offset[-2:] == "00"):
        timestamp += offset
    elif offset in {"Z", "z"}:
        timestamp += "Z"
    return {"date": timestamp[:10], "capturedAt": timestamp, "dateSource": "exif"}


def coordinates_from_gps(gps):
    """Read EXIF Rational DMS, including southern/western hemispheres."""
    def dms(value, reference, positive, negative):
        if not isinstance(value, (tuple, list)) or len(value) != 3:
            raise ValueError("GPS DMS missing")
        parts = [float(part) for part in value]
        if not all(math.isfinite(part) for part in parts) or parts[0] < 0 or not (0 <= parts[1] < 60 and 0 <= parts[2] < 60):
            raise ValueError("Invalid GPS rational")
        direction = _text(reference).upper()
        if direction not in {positive, negative}:
            raise ValueError("GPS hemisphere missing")
        result = parts[0] + parts[1] / 60 + parts[2] / 3600
        return -result if direction == negative else result

    try:
        latitude = dms(gps.get(2), gps.get(1), "N", "S")
        longitude = dms(gps.get(4), gps.get(3), "E", "W")
        if not (-90 <= latitude <= 90 and -180 <= longitude <= 180):
            return None
        return {"latitude": round(latitude, 8), "longitude": round(longitude, 8)}
    except (ValueError, TypeError, ZeroDivisionError, OverflowError):
        return None


def _ifd(exif, key):
    try:
        value = exif.get_ifd(key)
        return value if isinstance(value, dict) else {}
    except (KeyError, ValueError, TypeError, SyntaxError, OSError):
        return {}


def extract_photo_metadata(image):
    """Return only supported capture fields; absent EXIF yields an empty dict."""
    try:
        exif = image.getexif()
        fields = {**dict(exif), **_ifd(exif, 34665)}
    except (KeyError, ValueError, TypeError, SyntaxError, OSError):
        return {}
    result = {}
    # Use the matching offset only: an orphan Original offset does not establish
    # the timezone of Digitized or any filename-derived date.
    for timestamp_tag, offset_tag in ((36867, 36881), (36868, 36882)):
        capture = capture_time(fields.get(timestamp_tag), fields.get(offset_tag))
        if capture:
            result.update(capture)
            break
    coordinates = coordinates_from_gps(_ifd(exif, 34853))
    if coordinates:
        result["coordinates"] = coordinates
    return result
