"""Bound uploads before Starlette's multipart parser spools them to disk."""

import asyncio

from starlette.responses import JSONResponse
from starlette.types import ASGIApp, Receive, Scope, Send

from app.services.imports.reader import MAX_UPLOAD_BYTES

MAX_IMPORT_BODY = MAX_UPLOAD_BYTES + 128 * 1024  # Multipart metadata, not extra file bytes.


class ImportBodyLimitMiddleware:
    def __init__(
        self,
        app: ASGIApp,
        prefix: str,
        max_body: int = MAX_IMPORT_BODY,
        methods: tuple[str, ...] = ("POST",),
    ):
        self.app = app
        self.root = prefix.rstrip("/")
        self.prefix = prefix.rstrip("/") + "/"
        self.max_body = max_body
        self.methods = methods
        self.slots = asyncio.Semaphore(2)

    async def __call__(self, scope: Scope, receive: Receive, send: Send):
        if (
            scope["type"] != "http"
            or scope["method"] not in self.methods
            or not (scope["path"] == self.root or scope["path"].startswith(self.prefix))
        ):
            return await self.app(scope, receive, send)
        headers = dict(scope["headers"])
        raw_length = headers.get(b"content-length")
        if raw_length is not None and (
            not raw_length.isdigit() or len(raw_length) > 10 or int(raw_length) > self.max_body
        ):
            return await self.too_large(scope, receive, send)
        async with self.slots:
            body = bytearray()
            try:
                async with asyncio.timeout(30):
                    while True:
                        message = await receive()
                        if message["type"] == "http.disconnect":
                            return
                        chunk = message.get("body", b"")
                        if len(body) + len(chunk) > self.max_body:
                            return await self.too_large(scope, receive, send)
                        body.extend(chunk)
                        if not message.get("more_body", False):
                            break
            except TimeoutError:
                return await JSONResponse({"detail": "زمان دریافت فایل تمام شد."}, status_code=408)(
                    scope, receive, send
                )
            delivered = False

            async def bounded_receive():
                nonlocal delivered
                if not delivered:
                    delivered = True
                    return {"type": "http.request", "body": bytes(body), "more_body": False}
                return await receive()

            await self.app(scope, bounded_receive, send)

    @staticmethod
    async def too_large(scope: Scope, receive: Receive, send: Send):
        await JSONResponse({"detail": "حجم درخواست بیش از حد مجاز است."}, status_code=413)(
            scope, receive, send
        )
