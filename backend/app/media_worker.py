"""Isolated image decoder. stdin is bytes; stdout is a bounded, versioned binary frame.

Only JPEG/PNG/static WebP decoders are enabled. No URL, path or command is accepted.
This process receives no application/database secrets. Linux limits are set before Pillow imports.
"""

import hashlib
import io
import json
import struct
import sys
import warnings

MAX_INPUT = 10 * 1024 * 1024
MAX_PIXELS = 16_000_000
MAX_SIDE = 8000
MAX_MAIN = 8 * 1024 * 1024
MAX_THUMB = 512 * 1024
SIGNATURE = b"XPI1"


def _limits():
    if sys.platform == "linux":
        import resource

        resource.setrlimit(resource.RLIMIT_AS, (512 * 1024 * 1024, 512 * 1024 * 1024))
        resource.setrlimit(resource.RLIMIT_CPU, (15, 15))
        resource.setrlimit(resource.RLIMIT_FSIZE, (16 * 1024 * 1024, 16 * 1024 * 1024))


def render(content):
    from PIL import Image, ImageOps, PngImagePlugin

    Image.MAX_IMAGE_PIXELS = MAX_PIXELS
    PngImagePlugin.MAX_TEXT_CHUNK = 64 * 1024
    PngImagePlugin.MAX_TEXT_MEMORY = 512 * 1024
    if not content or len(content) > MAX_INPUT:
        raise ValueError("invalid image size")
    detected = (
        "JPEG"
        if content.startswith(b"\xff\xd8\xff")
        else "PNG"
        if content.startswith(b"\x89PNG\r\n\x1a\n")
        else "WEBP"
        if content[:4] == b"RIFF" and content[8:12] == b"WEBP"
        else None
    )
    if detected is None:
        raise ValueError("unsupported image signature")
    with warnings.catch_warnings():
        warnings.simplefilter("error", Image.DecompressionBombWarning)
        with Image.open(io.BytesIO(content), formats=["JPEG", "PNG", "WEBP"]) as image:
            if image.format != detected or getattr(image, "n_frames", 1) != 1:
                raise ValueError("animation/format mismatch")
            width, height = image.size
            if not (
                0 < width <= MAX_SIDE and 0 < height <= MAX_SIDE and width * height <= MAX_PIXELS
            ):
                raise ValueError("image dimensions exceeded")
            image.verify()
        with Image.open(io.BytesIO(content), formats=[detected]) as original:
            original.load()  # Verify alone does not decode every pixel.
            with ImageOps.exif_transpose(original) as oriented:
                oriented.thumbnail((2400, 2400), Image.Resampling.LANCZOS)
                mode = (
                    "RGBA"
                    if oriented.mode in {"RGBA", "LA"} or "transparency" in oriented.info
                    else "RGB"
                )
                with oriented.convert(mode) as pixels:
                    # Copy only pixels into a new image; never round-trip info, EXIF, ICC or XMP.
                    with Image.new(mode, pixels.size) as clean:
                        clean.paste(pixels)
                        main = io.BytesIO()
                        clean.save(
                            main,
                            format="WEBP",
                            quality=85,
                            method=4,
                            exif=b"",
                            icc_profile=None,
                            xmp=b"",
                        )
                        main_bytes = main.getvalue()
                        main_width, main_height = clean.size
                        clean.thumbnail((360, 360), Image.Resampling.LANCZOS)
                        thumb = io.BytesIO()
                        clean.save(
                            thumb,
                            format="WEBP",
                            quality=75,
                            method=4,
                            exif=b"",
                            icc_profile=None,
                            xmp=b"",
                        )
                        thumb_bytes = thumb.getvalue()
                        thumb_width, thumb_height = clean.size
    if (
        not main_bytes
        or not thumb_bytes
        or len(main_bytes) > MAX_MAIN
        or len(thumb_bytes) > MAX_THUMB
    ):
        raise ValueError("encoded image exceeded bound")
    metadata = {
        "version": 1,
        "source_format": detected,
        "source_width": width,
        "source_height": height,
        "width": main_width,
        "height": main_height,
        "thumb_width": thumb_width,
        "thumb_height": thumb_height,
        "main_size": len(main_bytes),
        "thumb_size": len(thumb_bytes),
        "main_sha256": hashlib.sha256(main_bytes).hexdigest(),
        "thumb_sha256": hashlib.sha256(thumb_bytes).hexdigest(),
    }
    header = json.dumps(metadata, separators=(",", ":")).encode("ascii")
    return SIGNATURE + struct.pack(">I", len(header)) + header + main_bytes + thumb_bytes


def main():
    _limits()
    try:
        content = sys.stdin.buffer.read(MAX_INPUT + 1)
        output = render(content)
    except Exception:
        # Never return decoder internals, embedded metadata or paths to the parent/API.
        return 2
    sys.stdout.buffer.write(output)
    return 0


if __name__ == "__main__":
    sys.exit(main())
