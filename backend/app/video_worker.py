"""Killable, bounded MP4 decoder/encoder; no caller path, URL, shell or app secrets.

Only decoded pixels and PCM samples reach the new H.264/AAC MP4. Original packets,
metadata, chapters and attachments are never copied. A new private temporary file
allows MP4 faststart; it is not a caller-controlled destination or public asset.
"""

import hashlib
import io
import json
import math
import os
import struct
import sys
import tempfile
from fractions import Fraction
from pathlib import Path

MAX_INPUT = 64 * 1024 * 1024
MAX_OUTPUT = 64 * 1024 * 1024
MAX_POSTER = 512 * 1024
MAX_DURATION_MS = 300_000
MAX_PIXELS = 8_294_400
MAX_SIDE = 4096
MAX_FRAMES = MAX_DURATION_MS * 60 // 1000
MAX_PACKETS = 50_000
SIGNATURE = b"XPV1"
PROCESSING_VERSION = "video-v1-av-19.0.2"


def _limits():
    os.umask(0o077)
    if sys.platform == "linux":
        import resource

        resource.setrlimit(resource.RLIMIT_AS, (1536 * 1024 * 1024,) * 2)
        resource.setrlimit(resource.RLIMIT_CPU, (120, 120))
        resource.setrlimit(resource.RLIMIT_FSIZE, (MAX_OUTPUT, MAX_OUTPUT))
        resource.setrlimit(resource.RLIMIT_NOFILE, (64, 64))


def _dimensions(width, height):
    if not (0 < width <= MAX_SIDE and 0 < height <= MAX_SIDE and width * height <= MAX_PIXELS):
        raise ValueError("invalid source dimensions")
    scale = min(1, 1280 / max(width, height), 720 / min(width, height))
    return max(2, int(width * scale) // 2 * 2), max(2, int(height * scale) // 2 * 2)


def _time(frame, origin):
    if frame.pts is None or frame.time_base is None:
        raise ValueError("missing media timestamp")
    value = Fraction(frame.pts) * frame.time_base - origin
    if not -Fraction(1, 10) <= value < Fraction(MAX_DURATION_MS, 1000):
        raise ValueError("media timeline exceeds limit")
    return max(Fraction(0), value)


def render(content):
    import av
    from PIL import Image

    if av.__version__ != "19.0.2":
        raise RuntimeError("unverified video codec version")
    if not isinstance(content, bytes) or not 12 < len(content) <= MAX_INPUT:
        raise ValueError("invalid video size")
    if content[4:8] == b"ftyp":
        demuxer, source_type = "mp4", "video/mp4"
    elif content.startswith(b"\x1aE\xdf\xa3") and b"webm" in content[:256]:
        demuxer, source_type = "matroska", "video/webm"
    else:
        raise ValueError("only MP4/WebM containers are supported")
    # Custom byte IO + a fixed demuxer. Explicitly disallow nested network/file references.
    with av.open(
        io.BytesIO(content),
        mode="r",
        format=demuxer,
        options={"protocol_whitelist": "", "enable_drefs": "0", "use_absolute_path": "0"},
    ) as source:
        if len(source.streams.video) != 1 or len(source.streams.audio) > 1:
            raise ValueError("one video and at most one audio stream are required")
        if len(source.streams) != len(source.streams.video) + len(source.streams.audio):
            raise ValueError("attachments/data/subtitles are not supported")
        video = source.streams.video[0]
        audio = source.streams.audio[0] if source.streams.audio else None
        if video.codec_context.name not in {"h264", "hevc", "mpeg4", "vp8", "vp9", "av1"}:
            raise ValueError("unsupported video codec")
        if video.average_rate is not None and not 0 < video.average_rate <= 60:
            raise ValueError("source frame rate exceeds limit")
        _dimensions(video.width, video.height)
        if source.duration is not None and not 0 < source.duration <= MAX_DURATION_MS * 1000:
            raise ValueError("source duration exceeds limit")
        if audio is not None and (
            audio.codec_context.name not in {"aac", "mp3", "opus", "vorbis"}
            or not 8000 <= audio.codec_context.sample_rate <= 96_000
            or len(audio.codec_context.layout.channels) not in {1, 2}
        ):
            raise ValueError("unsupported audio stream")
        for stream in source.streams:
            stream.codec_context.thread_count = 1
            stream.codec_context.options = {"err_detect": "explode"}
        origin = Fraction(source.start_time or 0, 1_000_000)
        with tempfile.TemporaryDirectory(prefix="xpoint-video-") as directory:
            target = Path(directory) / "clean.mp4"
            poster = None
            width = height = 0
            source_frames = output_frames = audio_samples = packets = 0
            last_slot = -1
            last_video_time = None
            last_audio_end = None
            audio_cursor = None
            resampler = av.AudioResampler(format="fltp", layout="stereo", rate=48_000)
            with av.open(
                str(target), "w", format="mp4", options={"movflags": "+faststart"}
            ) as output:
                output.metadata.clear()
                out_video = output.add_stream("libx264", rate=30)
                out_video.pix_fmt = "yuv420p"
                out_video.codec_context.thread_count = 1
                out_video.options = {
                    "preset": "veryfast",
                    "crf": "24",
                    "profile": "main",
                    "level": "3.1",
                    "maxrate": "1500k",
                    "bufsize": "3000k",
                }
                out_audio = output.add_stream("aac", rate=48_000) if audio is not None else None
                if out_audio is not None:
                    out_audio.layout = "stereo"
                    out_audio.bit_rate = 128_000
                    out_audio.codec_context.thread_count = 1

                def encode_audio(frame):
                    nonlocal audio_cursor, audio_samples
                    # Fresh PCM-only frame: no input side data is passed to the encoder.
                    clean = av.AudioFrame(format="fltp", layout="stereo", samples=frame.samples)
                    for destination, plane in zip(clean.planes, frame.planes, strict=True):
                        raw = bytes(plane)[: destination.buffer_size]
                        destination.update(raw.ljust(destination.buffer_size, b"\0"))
                    clean.sample_rate = 48_000
                    clean.time_base = Fraction(1, 48_000)
                    clean.pts = audio_cursor
                    audio_cursor += clean.samples
                    audio_samples += clean.samples
                    if audio_cursor > 48_000 * MAX_DURATION_MS // 1000 + 4096:
                        raise ValueError("decoded audio exceeds limit")
                    for encoded in out_audio.encode(clean):
                        output.mux(encoded)

                for packet in source.demux():
                    packets += 1
                    if packets > MAX_PACKETS:
                        raise ValueError("packet count exceeds limit")
                    for frame in packet.decode():
                        if isinstance(frame, av.VideoFrame):
                            source_frames += 1
                            if source_frames > MAX_FRAMES:
                                raise ValueError("decoded frame count exceeds limit")
                            timestamp = _time(frame, origin)
                            if last_video_time is not None and timestamp <= last_video_time:
                                raise ValueError("nonmonotonic video timeline")
                            last_video_time = timestamp
                            slot = int(timestamp * 30)
                            if slot <= last_slot:
                                continue
                            _dimensions(frame.width, frame.height)
                            rotation = float(frame.rotation)
                            if not math.isfinite(rotation) or rotation % 90:
                                raise ValueError("unsupported display rotation")
                            # Pillow owns a fresh pixel image; EXIF/ICC/SEI are not copied.
                            with frame.to_image() as pixels:
                                with pixels.rotate(rotation, expand=True) as oriented:
                                    wanted = _dimensions(*oriented.size)
                                    if not width:
                                        width, height = wanted
                                        out_video.width, out_video.height = wanted
                                    if wanted != (width, height):
                                        raise ValueError("midstream video shape changed")
                                    with oriented.resize(
                                        wanted, Image.Resampling.BILINEAR
                                    ) as resized:
                                        clean = av.VideoFrame.from_image(resized)
                                        clean.pts, clean.time_base = slot, Fraction(1, 30)
                                        if poster is None:
                                            with resized.copy() as preview:
                                                preview.thumbnail((360, 360))
                                                poster_width, poster_height = preview.size
                                                buffer = io.BytesIO()
                                                preview.save(
                                                    buffer,
                                                    "WEBP",
                                                    quality=82,
                                                    exif=b"",
                                                    xmp=b"",
                                                    icc_profile=None,
                                                )
                                                poster = buffer.getvalue()
                            for encoded in out_video.encode(clean):
                                output.mux(encoded)
                            output_frames += 1
                            last_slot = slot
                        elif isinstance(frame, av.AudioFrame):
                            timestamp = _time(frame, origin)
                            if last_audio_end is not None and abs(
                                timestamp - last_audio_end
                            ) > Fraction(1, 10):
                                raise ValueError("discontinuous audio timeline")
                            last_audio_end = timestamp + Fraction(frame.samples, frame.sample_rate)
                            if audio_cursor is None:
                                audio_cursor = int(timestamp * 48_000)
                            for converted in resampler.resample(frame):
                                encode_audio(converted)
                        else:
                            raise ValueError("unsupported decoded media")
                    if target.exists() and target.stat().st_size > MAX_OUTPUT:
                        raise ValueError("encoded video exceeds limit")
                if not output_frames or not poster or (audio is not None and not audio_samples):
                    raise ValueError("empty decoded stream")
                if out_audio is not None:
                    for converted in resampler.resample(None):
                        encode_audio(converted)
                    for encoded in out_audio.encode():
                        output.mux(encoded)
                for encoded in out_video.encode():
                    output.mux(encoded)
            if not 0 < target.stat().st_size <= MAX_OUTPUT or not 0 < len(poster) <= MAX_POSTER:
                raise ValueError("encoded media exceeds limit")
            main = target.read_bytes()
    duration_ms = max((last_slot + 1) * 1000 // 30, (audio_cursor or 0) * 1000 // 48_000)
    if not 0 < duration_ms <= MAX_DURATION_MS:
        raise ValueError("encoded duration exceeds limit")
    metadata = {
        "version": 1,
        "source_type": source_type,
        "width": width,
        "height": height,
        "poster_width": poster_width,
        "poster_height": poster_height,
        "duration_ms": duration_ms,
        "has_audio": audio is not None,
        "main_size": len(main),
        "poster_size": len(poster),
        "main_sha256": hashlib.sha256(main).hexdigest(),
        "poster_sha256": hashlib.sha256(poster).hexdigest(),
    }
    header = json.dumps(metadata, separators=(",", ":")).encode("ascii")
    return SIGNATURE + struct.pack(">I", len(header)) + header + main + poster


def main():
    _limits()
    try:
        output = render(sys.stdin.buffer.read(MAX_INPUT + 1))
    except ModuleNotFoundError:
        return 3
    except Exception:
        return 2
    sys.stdout.buffer.write(output)
    return 0


if __name__ == "__main__":
    sys.exit(main())
