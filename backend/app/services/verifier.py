"""Number verifier for AI-generated content.

Extracts numbers from AI text and confirms each matches the verified payload
within display rounding. Used to ensure AI commentary doesn't hallucinate prices.
"""

import logging
import re
from typing import cast

log = logging.getLogger(__name__)


def verify_numbers_in_text(text: str, payload: dict) -> tuple[bool, list[str]]:
    """Verify all numbers in AI text match the verified payload.

    Args:
        text: The AI-generated message text.
        payload: The verified snapshot payload with expected numbers.

    Returns:
        (passed, issues) where passed is True if all numbers match,
        and issues is a list of problem descriptions.
    """
    issues = []

    # Extract all numbers from the text (INR amounts, USD/INR rates)
    numbers_found = _extract_numbers(text)

    # Build expected numbers from payload
    expected = _build_expected_numbers(payload)

    # Check each found number against expected
    for found_num, context in numbers_found:
        matched = False
        for expected_num, expected_context in expected:
            if _numbers_match(found_num, expected_num):
                matched = True
                break

        if not matched:
            # Check if it's a reasonable derived number (like per 10g from per gram)
            if not _is_derived_number(found_num, expected, context):
                issues.append(f"Unmatched number {found_num:.2f} in context '{context}'")

    # Check for missing expected numbers that should be present
    for expected_num, expected_context in expected:
        if expected_num > 0:
            found_expected = any(
                _numbers_match(expected_num, found)
                for found, _ in numbers_found
            )
            if not found_expected:
                # Not necessarily an error - AI might omit some numbers
                pass

    return (len(issues) == 0, issues)


def _extract_numbers(text: str) -> list[tuple[float, str]]:
    """Extract all numeric values from text with their context.

    Returns list of (number, context_word_before) tuples.
    """
    numbers = []

    # Pattern for INR amounts: "₹11,234.50" or "11234.50"
    inr_pattern = r'(?:₹\s*)?([\d,]+\.\d{2})'
    # Pattern for USD/INR: "92.22" near "USD/INR"
    usd_pattern = r'USD/INR:\s*([\d,]+\.\d{2})'

    # Find INR amounts
    for match in re.finditer(inr_pattern, text):
        num_str = match.group(1).replace(',', '')
        try:
            num = float(num_str)
            start = max(0, match.start() - 30)
            end = min(len(text), match.end() + 5)
            context = text[start:end].replace('\n', ' ')
            numbers.append((num, context))
        except ValueError:
            continue

    # Find USD/INR rate
    for match in re.finditer(usd_pattern, text):
        try:
            num = float(match.group(1).replace(',', ''))
            start = max(0, match.start() - 20)
            end = min(len(text), match.end() + 10)
            context = text[start:end].replace('\n', ' ')
            numbers.append((num, context))
        except ValueError:
            continue

    return numbers


def _build_expected_numbers(payload: dict) -> list[tuple[float, str]]:
    """Build list of expected numbers from the verified payload.

    Returns [(number, context), ...] for gold, silver, and USD/INR.
    """
    expected = []
    metals = payload.get("metals") or {}

    for symbol in ("XAU", "XAG"):
        metal = metals.get(symbol) or {}
        inr_per_gram = metal.get("inr_per_gram")

        if inr_per_gram is not None:
            try:
                val = float(inr_per_gram)
                if val > 0:
                    expected.append((val, f"{symbol} per gram"))
                    # Also expect per 10g (10x)
                    expected.append((val * 10, f"{symbol} per 10g"))
            except (TypeError, ValueError):
                pass

    fx = payload.get("fx") or {}
    usd_inr = fx.get("USD_INR")
    if usd_inr is not None:
        try:
            val = float(usd_inr)
            if val > 0:
                expected.append((val, "USD/INR"))
        except (TypeError, ValueError):
            pass

    return expected


def _numbers_match(found: float, expected: float, tolerance: float = 0.02) -> bool:
    """Check if two numbers match within tolerance.

    Tolerance is relative: 2% by default, which accounts for display rounding.
    """
    if expected == 0:
        return found == 0

    diff = abs(found - expected)
    relative_diff = diff / abs(expected)
    return relative_diff <= tolerance


def _is_derived_number(found: float, expected: list[tuple[float, str]], context: str) -> bool:
    """Check if a number is a reasonable derived value (like 10x per gram)."""
    for expected_num, _ in expected:
        # Check if it's 10x, 0.1x, or other simple multiple
        ratio = found / expected_num if expected_num > 0 else 0
        if abs(ratio - 10) < 0.02 or abs(ratio - 0.1) < 0.02:
            return True
        # Also check for simple additive offsets
        if abs(found - expected_num) < 1.0:
            return True
    return False


def verify_commentary(text: str, snapshot: dict) -> tuple[bool, str | None]:
    """Verify AI commentary against snapshot.

    Returns (passed, error_message) where passed is True if verification succeeded.
    """
    payload = {
        "metals": snapshot.get("metals", {}),
        "fx": snapshot.get("fx", {}),
    }

    passed, issues = verify_numbers_in_text(text, payload)

    if not passed:
        error_msg = "AI verification failed: " + "; ".join(issues[:3])
        log.warning("AI commentary verification failed: %s", error_msg)
        return (False, error_msg)

    return (True, None)
