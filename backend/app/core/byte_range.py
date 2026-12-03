"""Single bounded byte ranges for sanitized private video; no filesystem paths."""

import re

from starlette.responses import Response


def media_response(content, request, *, media_type, filename, cache_control="no-store", etag=None):
    size = len(content)
    headers = {
        "Cache-Control": cache_control,
        "Accept-Ranges": "bytes",
        "Content-Disposition": f'inline; filename="{filename}"',
        "Content-Security-Policy": "default-src 'none'; sandbox",
        "X-Content-Type-Options": "nosniff",
    }
    value = request.headers.get("range", "")
    if etag is not None:
        headers["ETag"] = etag
    if request.headers.get("if-range") not in {None, etag} or not value.startswith("bytes="):
        value = ""
    start, end, status = 0, size - 1, 200
    if value:
        match = re.fullmatch(r"bytes=([0-9]{0,20})-([0-9]{0,20})", value)
        invalid = match is None or not any(match.groups())
        if not invalid:
            first, last = match.groups()
            if first:
                start = int(first)
                end = min(int(last), size - 1) if last else size - 1
                invalid = start > end or start >= size
            else:
                suffix = int(last)
                start = max(0, size - suffix)
                invalid = suffix == 0
        if invalid:
            return Response(
                status_code=416, headers={**headers, "Content-Range": f"bytes */{size}"}
            )
        status = 206
        headers["Content-Range"] = f"bytes {start}-{end}/{size}"
    headers["Content-Length"] = str(end - start + 1)
    body = content[start : end + 1] if request.method != "HEAD" else b""
    return Response(body, status_code=status, headers=headers, media_type=media_type)
