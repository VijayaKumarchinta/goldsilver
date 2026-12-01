from datetime import datetime, timedelta, timezone

from decimal import Decimal, InvalidOperation

from zoneinfo import ZoneInfo



from app.config import Config



IST = ZoneInfo("Asia/Kolkata")





class SnapshotNotFormattable(ValueError):

    """The snapshot lacks the numeric data a price message needs."""





def _ist_time(iso: str) -> str:

    try:

        dt = datetime.fromisoformat(iso.replace("Z", "+00:00"))

        if dt.tzinfo is None:

            dt = dt.replace(tzinfo=timezone.utc)

        return dt.astimezone(IST).strftime("%d %b %Y, %I:%M %p IST")

    except (AttributeError, TypeError, ValueError):

        return iso





def _next_ist_load(now: datetime | None = None) -> str:

    """Next Telegram delivery slot, in IST.



    The message must advertise the next slot the dispatcher will actually use,

    and round up: flooring produced a time that had already passed by the time

    the message was delivered.

    """

    now = now or datetime.now(ZoneInfo("Asia/Kolkata"))

    step = Config.UPDATE_INTERVAL_MINUTES

    next_slot = now.replace(second=0, microsecond=0) + timedelta(

        minutes=step - now.minute % step

    )

    return next_slot.astimezone(ZoneInfo("Asia/Kolkata")).strftime(

        "%d %b %Y, %I:%M %p IST"

    )





def _number(value) -> str:

    # Coerce numeric inputs to Decimal. ``Decimal(str(value))`` is unsafe for

    # binary floats (1999.25 renders as "1999.2500000000001") and for plain

    # ints (which are always integral). Convert once here, where the input is

    # still just a Python value, then format the rounded Decimal.

    try:

        return f"{Decimal(value):,.2f}"

    except (InvalidOperation, TypeError, ValueError):

        return str(value)





def _decimal(value, label: str) -> Decimal:

    """Coerce a snapshot value to Decimal or fail with a predictable error.



    A missing/``None``/non-numeric ``inr_per_gram`` used to raise a raw

    ``InvalidOperation`` deep inside the formatter, aborting the whole dispatch

    batch. Callers catch ``SnapshotNotFormattable`` instead.

    """

    try:

        number = Decimal(str(value))

    except (InvalidOperation, TypeError, ValueError):

        raise SnapshotNotFormattable(f"{label} is missing or not numeric") from None

    if not number.is_finite():

        raise SnapshotNotFormattable(f"{label} is missing or not numeric")

    return number





def message_safe_snapshot(snapshot: dict) -> bool:



    """True when ``format_price_message`` can produce a valid message.



    A snapshot that fails this check must not be turned into a Telegram send:

    retrying it will not heal a missing metal or FX rate.

    """

    if not isinstance(snapshot, dict):

        return False

    metals = snapshot.get("metals") or {}

    for symbol in ("XAU", "XAG"):

        entry = metals.get(symbol) or {}

        try:

            if _decimal(entry.get("inr_per_gram"), symbol) <= 0:

                return False

        except SnapshotNotFormattable:

            return False

    try:

        return _decimal((snapshot.get("fx") or {}).get("USD_INR"), "USD_INR") > 0

    except SnapshotNotFormattable:

        return False



def _market_state_text(snapshot: dict) -> str:
    """Human-readable "market open" / "market closed" so the dashboard and the
    Telegram indicator describe the same market hours.

    ``open`` means the global spot market is currently open. ``closed`` means it
    is currently closed. The message uses the same market-hours decision the
    dashboard and the market-boundary jobs already use, so a live quote during the
    spot week's daily break or weekend stall is not labelled open.
    """

    return "open" if snapshot.get("market_open") else "closed"



def format_price_message(snapshot: dict, event_label: str) -> str:
    metals = snapshot.get("metals") or {}


    gold = metals.get("XAU") or {}

    silver = metals.get("XAG") or {}

    gold_gram = _decimal(gold.get("inr_per_gram"), "XAU inr_per_gram")

    silver_gram = _decimal(silver.get("inr_per_gram"), "XAG inr_per_gram")

    usd_inr = _decimal((snapshot.get("fx") or {}).get("USD_INR"), "USD_INR")

    updated = _ist_time(snapshot.get("captured_at") or gold.get("updated_at", ""))



    # The *next* regeneration time, not the retry time: the user should never

    # see a clock that already passed, and it has to line up with what the

    # dashboard shows as the next load.

    next_update = _next_ist_load()



    message_templates = {

        "periodic_update": "Gold & Silver Update",

        "market_state": "Market state",

        "hourly_update": "Gold & Silver Update",

        "hourly": "Gold & Silver Update",

        "market_open": "Market Open: Gold & Silver",

        "market_close": "Market Close: Gold & Silver",

        "weekly_close": "Weekly Close: Gold & Silver",

    }

    market_state = _market_state_text(snapshot)

    event_label_text = message_templates.get(event_label, "Gold & Silver Update")

    title = event_label_text

    gold_10g = gold_gram * Decimal("10")

    silver_10g = silver_gram * Decimal("10")



    # Telegram uses MarkdownV2, so literal punctuation is escaped here.

    message = (

        f"{title}\n\n"

        f"Gold 24K: ₹{_number(gold_gram)}/g (₹{_number(gold_10g)}/10g)\n"

        f"Silver 999: ₹{_number(silver_gram)}/g (₹{_number(silver_10g)}/10g)\n"

        f"USD/INR: {_number(usd_inr)}\n"

        f"{message_templates['market_state']}: {market_state}"

    )

    if event_label in {"periodic_update", "hourly_update", "hourly"}:

        message += f"\nNext update at: {next_update}"

    return _escape_markdown_v2(message)






def _decimal_or_zero(value) -> Decimal:

    try:

        return _decimal(value, "value")

    except SnapshotNotFormattable:

        return Decimal("0")





def format_user_message(snapshot: dict) -> str:

    """Turn a received Telegram msg into one line-of-context, readable text.



    The bot no longer parses the original message; it keeps a short human-written

    draft and attaches the extracted context (time, sender, raw text). The draft

    is the only part the user is allowed to edit, so the chat stays

    understandable without the bot inventing a new language.

    """

    gold = (snapshot.get("metals") or {}).get("XAU") or {}

    silver = (snapshot.get("metals") or {}).get("XAG") or {}

    gold_gram = _decimal_or_zero(gold.get("inr_per_gram"))

    silver_gram = _decimal_or_zero(silver.get("inr_per_gram"))

    usd_inr = (snapshot.get("fx") or {}).get("USD_INR", "—")

    draft = snapshot.get("user_draft") or snapshot.get("context", "")

    return _escape_markdown_v2(

        f"User draft: {draft or 'No draft provided'}"

        + f"\nTime: {_ist_time(snapshot.get('captured_at'))}"

        + f"\nSender: {snapshot.get('from', {}).get('username') or snapshot.get('from', {}).get('id') or 'unknown'}"

        + f"\nRaw text: {snapshot.get('text', '').replace(chr(10), ' | ')}"

        + f"\nGold: {chr(0x20b9)}{_number(gold_gram)} / g"

        + f"\nSilver: {chr(0x20b9)}{_number(silver_gram)} / g"

        + f"\nUSD/INR: {_number(usd_inr)}"

    )





_TELEGRAM_MD_V2_ESCAPE = {ch: "\\" + ch for ch in r"_*[]()~`>#+-=|{}.!"}





# Telegram MarkdownV2 treats the rupee sign and em dash as special characters

# that must be escaped even though they are not ASCII. The bot formats rates

# with these symbols, so they are added here to avoid the "can't parse entities"

# / "Character '-' is reserved" errors.

for _ch in "₹—‘’“”–—…·":

    if _ch not in _TELEGRAM_MD_V2_ESCAPE:

        _TELEGRAM_MD_V2_ESCAPE[_ch] = "\\" + _ch





def _escape_markdown_v2(text: str) -> str:

    # Telegram's MarkdownV2 requires many ASCII punctuation characters to be

    # escaped with a backslash. Escaping is applied once at message-build time.

    result = []

    for ch in text:

        replacement = _TELEGRAM_MD_V2_ESCAPE.get(ch)

        if replacement is None:

            result.append(ch)

        else:

            result.append(replacement)

    return "".join(result)
