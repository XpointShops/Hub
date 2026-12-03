"""Explicit, opt-in daily erasure of expired contact PII; never scheduled by import/startup."""

import argparse
import asyncio

from app.core.config import get_settings
from app.db.session import SessionFactory
from app.services.contact_requests import ContactRequestService


async def cleanup():
    async with SessionFactory() as db:
        service = ContactRequestService(db, get_settings())
        while True:
            count = await service.purge_expired()
            await db.commit()
            if count < 500:
                break
    print("Expired contact PII cleanup completed; no phone values printed.")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--confirm", choices=["ERASE-EXPIRED-CONTACT-PII"], required=True)
    parser.parse_args()
    asyncio.run(cleanup())


if __name__ == "__main__":
    main()
