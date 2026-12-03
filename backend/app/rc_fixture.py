"""One-use synthetic fixture, callable only inside the fresh private Staging DB."""

import asyncio
import io
import json
import re
import sys
import uuid

import av
from PIL import Image
from sqlalchemy import func, select
from sqlalchemy.engine import make_url

from app.core.config import get_settings
from app.core.security import hash_password
from app.db.session import SessionFactory, engine
from app.models import Category, Product, User
from app.schemas.media import GalleryChange, ProductVideoChange
from app.services.media import MediaService
from app.services.snapshot_store import SnapshotStore
from app.services.video_media import VideoMediaService


def picture():
    image = io.BytesIO()
    with Image.new("RGB", (64, 32), "orange") as pixels:
        pixels.save(image, "PNG")
    return image.getvalue()


def clip():
    buffer = io.BytesIO()
    with av.open(buffer, "w", format="mp4") as container:
        stream = container.add_stream("libx264", rate=6)
        stream.width, stream.height, stream.pix_fmt = 64, 32, "yuv420p"
        for index in range(6):
            with Image.new("RGB", (64, 32), (index * 36, 110, 70)) as pixels:
                for packet in stream.encode(av.VideoFrame.from_image(pixels)):
                    container.mux(packet)
        for packet in stream.encode():
            container.mux(packet)
    return buffer.getvalue()


async def fixture(action, data):
    settings = get_settings()
    target = make_url(settings.database_url)
    if settings.env != "staging" or (target.host, target.database, target.username) != (
        "postgres",
        "xpoint_staging",
        "xpoint_staging",
    ):
        raise ValueError("The fixture is restricted to the isolated Staging database")
    run_id = data["run_id"]
    if not isinstance(run_id, str) or re.fullmatch(r"[a-f0-9]{32}", run_id) is None:
        raise ValueError("Invalid synthetic fixture run ID")
    names = [f"rc.{role}.{run_id}" for role in ("owner", "operator")]
    async with SessionFactory() as db:
        if action == "disable":
            for user in (await db.scalars(select(User).where(User.username.in_(names)))).all():
                user.is_active = False
            await db.commit()
            return {"synthetic_logins_disabled": True}
        if (
            action != "seed"
            or await db.scalar(select(func.count()).select_from(User))
            or await db.scalar(select(func.count()).select_from(Product))
            or await db.scalar(select(func.count()).select_from(Category))
            or SnapshotStore(settings.publication_root).current() is not None
        ):
            raise ValueError("This fixture requires a new and empty Staging project")
        owner, operator = [
            User(
                id=uuid.uuid4(),
                username=name,
                display_name="حساب موقت آزمون",
                password_hash=hash_password(data[key]),
                is_active=True,
                is_owner=key == "owner",
                permissions=[] if key == "owner" else ["imports.prices"],
            )
            for name, key in zip(names, ("owner", "operator"), strict=True)
        ]
        category = Category(
            id=uuid.uuid4(),
            name="لوازم خانگی",
            normalized_name="لوازم خانگی",
            slug="rc-home",
            level=1,
        )
        db.add_all([owner, operator, category])
        await db.flush()
        product = Product(
            id=uuid.uuid4(),
            sku="RC-0001",
            name="یخچال ساختگی آزمون انتشار",
            category_id=category.id,
            is_draft=False,
            availability_status="موجود",
        )
        db.add(product)
        await db.commit()
        media = MediaService(db, settings.media_root)
        image = await media.upload_image(owner, picture(), "image/png", "synthetic.png")
        gallery = await media.gallery(owner, product.id)
        await media.change_gallery(
            owner,
            product.id,
            GalleryChange(
                expected_revision=gallery.revision,
                confirmed=True,
                items=[{"media_id": image.id, "role": "primary"}],
            ),
        )
        videos = VideoMediaService(db, settings.media_root)
        video = await videos.upload_video(owner, clip(), "video/mp4", "synthetic.mp4")
        binding = await videos.product_video(owner, product.id)
        await videos.change_product_video(
            owner,
            product.id,
            ProductVideoChange(
                expected_revision=binding.revision,
                confirmed=True,
                media_id=video.id,
            ),
        )
        return {
            "synthetic_data": True,
            "product_id": str(product.id),
            "category_id": str(category.id),
        }


async def main():
    if len(sys.argv) != 2 or sys.argv[1] not in {"seed", "disable"}:
        raise ValueError("Explicit private fixture action required")
    try:
        print(json.dumps(await fixture(sys.argv[1], json.loads(sys.stdin.read(4096)))))
    finally:
        await engine.dispose()


if __name__ == "__main__":
    try:
        asyncio.run(main())
    except Exception as error:
        # Never print supplied credential values or environment in a traceback.
        raise SystemExit("Private fixture failed: " + type(error).__name__) from None
