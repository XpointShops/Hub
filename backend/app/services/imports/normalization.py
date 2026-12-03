import math
import re
import unicodedata
from decimal import Decimal, InvalidOperation
from typing import Any, Literal

PERSIAN_DIGITS = "۰۱۲۳۴۵۶۷۸۹"
ARABIC_DIGITS = "٠١٢٣٤٥٦٧٨٩"
ASCII_DIGITS = "0123456789"
DIGIT_TRANSLATION = str.maketrans(PERSIAN_DIGITS + ARABIC_DIGITS, ASCII_DIGITS * 2)
BIDI_MARKS = {"\u200e", "\u200f", "\u202a", "\u202b", "\u202c", "\u202d", "\u202e"}
GROUP_SEPARATORS = re.compile(r"[\s,،٬]")


class ImportValueError(ValueError):
    """A stable validation error suitable for an import error report."""

    def __init__(self, code: str, message: str) -> None:
        super().__init__(message)
        self.code = code


def normalize_digits(value: str) -> str:
    return value.translate(DIGIT_TRANSLATION)


def normalize_text(value: Any) -> str:
    if value is None:
        return ""
    text = unicodedata.normalize("NFKC", str(value))
    text = "".join(char for char in text if char not in BIDI_MARKS)
    return " ".join(text.strip().split())


def normalize_header(value: Any) -> str:
    return normalize_digits(normalize_text(value)).casefold()


def normalize_sku(value: Any) -> str:
    """Normalize Excel/CSV SKU while preserving string leading zeroes.

    Numeric Excel cells cannot recover leading zeroes already discarded by Excel; callers must
    surface that condition in the preview. String cells are kept as strings.
    """
    if value is None or isinstance(value, bool):
        raise ImportValueError("missing_sku", "کد محصول الزامی است.")

    if isinstance(value, int):
        text = str(value)
    elif isinstance(value, float):
        if not math.isfinite(value) or not value.is_integer():
            raise ImportValueError("invalid_sku", "کد محصول عدد اعشاری معتبر نیست.")
        text = format(value, ".0f")
    else:
        text = normalize_digits(normalize_text(value))
        if len(text) > 80:
            raise ImportValueError("sku_too_long", "کد محصول بیش از ۸۰ نویسه است.")
        if re.fullmatch(r"[+-]?(?:\d+(?:\.\d*)?|\.\d+)[eE][+-]?\d+", text):
            try:
                number = Decimal(text)
            except InvalidOperation as exc:
                raise ImportValueError("invalid_sku", "فرمت کد محصول معتبر نیست.") from exc
            if number.adjusted() >= 80 or abs(number.as_tuple().exponent) > 80:
                raise ImportValueError("sku_too_long", "کد محصول از محدوده مجاز خارج است.")
            if number != number.to_integral_value():
                raise ImportValueError("invalid_sku", "کد محصول علمی باید عدد صحیح باشد.")
            text = format(number, "f")
        if re.fullmatch(r"\d+\.0+", text):
            text = text.split(".", 1)[0]

    text = text.strip()
    if not text:
        raise ImportValueError("missing_sku", "کد محصول الزامی است.")
    if len(text) > 80:
        raise ImportValueError("sku_too_long", "کد محصول بیش از ۸۰ نویسه است.")
    if text.startswith(("=", "+", "-", "@", "#")) or text.casefold() in {
        "nan",
        "inf",
        "infinity",
        "none",
        "null",
    }:
        raise ImportValueError("invalid_sku", "کد محصول معتبر نیست.")
    if any(unicodedata.category(char).startswith("C") for char in text):
        raise ImportValueError("invalid_sku", "کد محصول دارای نویسه کنترلی است.")
    return text


def parse_integer(value: Any, *, field_name: str, allow_empty: bool = False) -> int | None:
    if value is None or normalize_text(value) == "":
        if allow_empty:
            return None
        raise ImportValueError(f"missing_{field_name}", f"{field_name} الزامی است.")
    if isinstance(value, bool):
        raise ImportValueError(f"invalid_{field_name}", f"{field_name} باید عدد صحیح باشد.")
    text = GROUP_SEPARATORS.sub("", normalize_digits(normalize_text(value)))
    if len(text) > 80 or not re.fullmatch(r"[+-]?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?", text):
        raise ImportValueError(f"invalid_{field_name}", f"{field_name} عدد معتبر نیست.")
    try:
        number = Decimal(text)
    except InvalidOperation as exc:
        raise ImportValueError(f"invalid_{field_name}", f"{field_name} عدد معتبر نیست.") from exc
    if not number.is_finite() or number.copy_abs() > 9_000_000_000_000_000_000:
        raise ImportValueError(f"invalid_{field_name}", f"{field_name} از محدوده مجاز خارج است.")
    if number != number.to_integral_value():
        raise ImportValueError(f"invalid_{field_name}", f"{field_name} باید عدد صحیح باشد.")
    return int(number)


def parse_money_to_rial(value: Any, unit: Literal["rial", "toman"]) -> int:
    amount = parse_integer(value, field_name="price")
    assert amount is not None
    if amount < 0:
        raise ImportValueError("negative_price", "قیمت منفی مجاز نیست.")
    if unit == "toman":
        amount *= 10
    elif unit != "rial":
        raise ImportValueError("invalid_currency", "واحد قیمت باید صریحاً ریال یا تومان باشد.")
    if amount > 9_000_000_000_000_000_000:
        raise ImportValueError("price_too_large", "قیمت از محدوده مجاز خارج است.")
    return amount


def normalize_availability(value: Any) -> Literal["موجود", "ناموجود", "عدم نمایش"]:
    normalized = normalize_text(value)
    aliases = {
        "موجود": "موجود",
        "available": "موجود",
        "ناموجود": "ناموجود",
        "نا موجود": "ناموجود",
        "unavailable": "ناموجود",
        "عدم نمایش": "عدم نمایش",
        "مخفی": "عدم نمایش",
        "hidden": "عدم نمایش",
    }
    result = aliases.get(normalized.casefold())
    if result is None:
        raise ImportValueError("invalid_availability", "وضعیت موجودی معتبر نیست.")
    return result  # type: ignore[return-value]
