import base64
import binascii
import gc
import logging
import os
import re
from io import BytesIO

import numpy as np
from PIL import Image, ImageEnhance, ImageOps, UnidentifiedImageError
from fastapi import HTTPException

# Protect 512MB cloud workers against decompression bombs / oversized image OOM
Image.MAX_IMAGE_PIXELS = 25_000_000

logger = logging.getLogger(__name__)

_rapid_ocr = None


def get_rapid_ocr():
    global _rapid_ocr
    if _rapid_ocr is None:
        try:
            from rapidocr_onnxruntime import RapidOCR
            _rapid_ocr = RapidOCR(intra_op_num_threads=1, inter_op_num_threads=1)
            logger.info("RapidOCR (ONNX Runtime, 1 thread) initialized.")
        except Exception as err:
            logger.warning(f"RapidOCR unavailable: {err}")
            _rapid_ocr = None
    return _rapid_ocr


def safe_load_pil_image(image_base64: str) -> Image.Image:
    """Safely decode base64 string to PIL Image, catching malformed input, corruption, and invalid formats."""
    if not image_base64 or not isinstance(image_base64, str):
        raise HTTPException(status_code=400, detail="Missing or invalid image data")

    if "," in image_base64:
        image_base64 = image_base64.split(",", 1)[1]

    try:
        image_bytes = base64.b64decode(image_base64)
    except (binascii.Error, ValueError):
        raise HTTPException(status_code=400, detail="Malformed base64 image encoding")

    if len(image_bytes) < 16:
        raise HTTPException(status_code=400, detail="Image payload is too small to be a valid image")

    try:
        image = Image.open(BytesIO(image_bytes))
        image.load()  # Force decode to detect corrupted data or decompression bombs early
        return image.convert("RGB")
    except Image.DecompressionBombError as err:
        raise HTTPException(status_code=400, detail="Image resolution exceeds maximum safe limit") from err
    except (UnidentifiedImageError, OSError, ValueError) as err:
        raise HTTPException(status_code=400, detail="Unsupported or corrupt image format") from err


def decode_base64_image(image_base64: str):
    image = safe_load_pil_image(image_base64)
    return np.array(image)


def build_ocr_images(image_or_b64):
    if isinstance(image_or_b64, str):
        image = safe_load_pil_image(image_or_b64)
        image = normalize_ocr_image(image)
    else:
        image = normalize_ocr_image(image_or_b64)

    grayscale = ImageOps.grayscale(image)
    autocontrast = ImageOps.autocontrast(grayscale, cutoff=1)
    high_contrast = ImageEnhance.Contrast(autocontrast).enhance(1.6)
    sharpened = ImageEnhance.Sharpness(high_contrast).enhance(1.5)

    return [
        np.array(sharpened.convert("RGB")),
    ]


def _unwrap_polar_rim_strips(crop_rgb: Image.Image):
    """
    Unwraps the outer circular rim of a seal into two horizontal strips
    (top arc read clockwise, bottom arc read counter-clockwise) so RapidOCR
    can read curved perimeter organization names on circular Halal seals.
    """
    try:
        arr = np.array(crop_rgb)
        h, w = arr.shape[:2]
        if min(h, w) < 48:
            return []

        cx, cy = w / 2.0, h / 2.0
        r_max = min(cx, cy) * 0.98
        r_min = min(cx, cy) * 0.42
        out_h = max(48, int(round(r_max - r_min)))
        out_w = max(240, int(round(np.pi * r_max)))

        # 1. Top rim arc (-165 deg to -15 deg, where -90 deg is 12 o'clock)
        thetas_top = np.linspace(-np.pi * 0.92, -np.pi * 0.08, out_w)
        radii_top = np.linspace(r_min, r_max, out_h)
        theta_grid, r_grid = np.meshgrid(thetas_top, radii_top)
        map_x = np.clip(np.round(cx + r_grid * np.cos(theta_grid)).astype(int), 0, w - 1)
        map_y = np.clip(np.round(cy + r_grid * np.sin(theta_grid)).astype(int), 0, h - 1)
        top_strip = arr[map_y, map_x]

        # 2. Bottom rim arc (+165 deg to +15 deg, where +90 deg is 6 o'clock, upright radial direction)
        thetas_bot = np.linspace(np.pi * 0.92, np.pi * 0.08, out_w)
        radii_bot = np.linspace(r_max, r_min, out_h)
        theta_grid_b, r_grid_b = np.meshgrid(thetas_bot, radii_bot)
        map_xb = np.clip(np.round(cx + r_grid_b * np.cos(theta_grid_b)).astype(int), 0, w - 1)
        map_yb = np.clip(np.round(cy + r_grid_b * np.sin(theta_grid_b)).astype(int), 0, h - 1)
        bot_strip = arr[map_yb, map_xb]

        return [top_strip, bot_strip]
    except Exception:
        return []


def extract_roi_crop_text(crop_image: Image.Image) -> str:
    """
    Runs fast local RapidOCR on a high-resolution YOLOv8 logo bounding-box crop,
    combining upright enhanced OCR and polar-unwrapped rim strips for circular seals.
    Skipped when GEMINI_API_KEY is active (Stage 3B uses 0-MB cloud Gemini crop OCR
    so 512MB cloud containers never OOM by loading RapidOCR alongside YOLOv8).
    """
    if crop_image is None:
        return ""
    if os.getenv("GEMINI_API_KEY", "").strip() and os.getenv("ENABLE_LOCAL_CROP_OCR", "false").lower() not in ("true", "1", "yes"):
        return ""
    try:
        engine = get_rapid_ocr()
        if engine is None:
            return ""

        crop_rgb = crop_image.convert("RGB")
        w, h = crop_rgb.size
        if min(w, h) < 12:
            return ""

        target_side = 320
        longest = max(w, h)
        if longest < target_side:
            scale = target_side / float(longest)
            crop_rgb = crop_rgb.resize(
                (max(1, int(round(w * scale))), max(1, int(round(h * scale)))),
                Image.Resampling.LANCZOS,
            )

        collected_lines = []

        for candidate_arr in [np.array(crop_rgb)] + build_ocr_images(crop_rgb):
            res, _ = engine(candidate_arr)
            if res:
                for line in res:
                    if line and len(line) > 1 and line[1]:
                        collected_lines.append(str(line[1]))

        for strip_arr in _unwrap_polar_rim_strips(crop_rgb):
            res_strip, _ = engine(strip_arr)
            if res_strip:
                for line in res_strip:
                    if line and len(line) > 1 and line[1]:
                        collected_lines.append(str(line[1]))

        return dedupe_text_parts(collected_lines)
    except Exception as err:
        logger.debug(f"ROI crop OCR skipped: {err}")
        return ""


def normalize_ocr_image(image: Image.Image) -> Image.Image:
    width, height = image.size
    longest_side = max(width, height)

    if longest_side > 800:
        scale = 800 / longest_side
        new_size = (int(width * scale), int(height * scale))
        return image.resize(new_size, Image.Resampling.BILINEAR)
    elif longest_side < 400 and longest_side > 0:
        scale = 400 / longest_side
        new_size = (int(width * scale), int(height * scale))
        return image.resize(new_size, Image.Resampling.BILINEAR)

    return image


def upscale_small_image(image: Image.Image) -> Image.Image:
    return normalize_ocr_image(image)


def _get_gemini_api_keys() -> list[str]:
    """
    Returns unique, non-empty Gemini API keys in priority order:
    GEMINI_API_KEY -> GEMINI_BACKUP_API_KEY -> GEMINI_API_KEY_2 -> GEMINI_API_KEYS (comma-separated).
    """
    keys: list[str] = []
    for env_name in ("GEMINI_API_KEY", "GEMINI_BACKUP_API_KEY", "GEMINI_API_KEY_2"):
        val = os.getenv(env_name, "").strip()
        if val and val not in keys:
            keys.append(val)
    extra = os.getenv("GEMINI_API_KEYS", "")
    for item in extra.split(","):
        val = item.strip()
        if val and val not in keys:
            keys.append(val)
    return keys


_GEMINI_HTTP_CLIENT = None
_MINIMAL_THINKING_MODELS = frozenset({"gemini-3.1-flash-lite", "gemini-3.1-flash-lite-preview"})


def _get_gemini_http_client():
    """Returns a persistent keep-alive httpx.Client to avoid repeating TLS handshakes on every scan."""
    global _GEMINI_HTTP_CLIENT
    if _GEMINI_HTTP_CLIENT is None:
        try:
            import httpx
            _GEMINI_HTTP_CLIENT = httpx.Client(
                limits=httpx.Limits(max_keepalive_connections=6, max_connections=12),
                follow_redirects=False,
            )
        except Exception:
            _GEMINI_HTTP_CLIENT = False
    return _GEMINI_HTTP_CLIENT if _GEMINI_HTTP_CLIENT else None


def _call_gemini_vision(
    prompt: str,
    raw_b64: str,
    models: list[str],
    max_output_tokens: int = 120,
    timeout: int = 8,
    log_prefix: str = "Gemini Vision",
    response_mime_type: str = None,
) -> tuple[bool, str, str]:
    """
    Calls Gemini generateContent across configured models and API keys.
    Tries the primary model across all keys first (so 429 rate limits fail over immediately
    to the backup key on the same primary model) before stepping down fallback models.
    Uses keep-alive connection pooling and minimal thinking on supported flash-lite models
    for low latency. Returns (succeeded, extracted_text, model_used).
    """
    import json
    import urllib.request

    api_keys = _get_gemini_api_keys()
    if not api_keys or not raw_b64:
        return False, "", ""

    http_client = _get_gemini_http_client()
    base_parts = [
        {"text": prompt},
        {"inline_data": {"mime_type": "image/jpeg", "data": raw_b64}},
    ]

    for model_name in models:
        gen_config = {
            "temperature": 0.0,
            "maxOutputTokens": max_output_tokens,
        }
        if response_mime_type:
            gen_config["responseMimeType"] = response_mime_type
        if model_name in _MINIMAL_THINKING_MODELS:
            gen_config["thinkingConfig"] = {"thinkingLevel": "minimal"}

        payload_bytes = json.dumps({
            "contents": [{"parts": base_parts}],
            "generationConfig": gen_config,
        }).encode()
        url = f"https://generativelanguage.googleapis.com/v1beta/models/{model_name}:generateContent"

        for key_idx, api_key in enumerate(api_keys, start=1):
            headers = {
                "Content-Type": "application/json",
                "x-goog-api-key": api_key,
            }
            try:
                if http_client is not None:
                    resp = http_client.post(url, content=payload_bytes, headers=headers, timeout=timeout)
                    resp.raise_for_status()
                    data = resp.json()
                else:
                    req = urllib.request.Request(url, data=payload_bytes, headers=headers, method="POST")
                    with urllib.request.urlopen(req, timeout=timeout) as resp:
                        data = json.loads(resp.read().decode())

                candidates = data.get("candidates", [])
                if candidates:
                    parts = candidates[0].get("content", {}).get("parts", [])
                    extracted = parts[0].get("text", "").strip() if parts else ""
                    if key_idx > 1:
                        logger.info(f"{log_prefix} succeeded via backup key #{key_idx} ({model_name}).")
                    return True, extracted, model_name
            except Exception as model_err:
                logger.warning(f"{log_prefix} attempt failed (model={model_name}, key=#{key_idx}): {model_err}")
                continue

    return False, "", ""


def extract_seal_crop_with_gemini(crop_image: Image.Image) -> str:
    """
    Runs a focused, zero-hallucination Gemini Vision transcription pass on a zoomed-in
    high-resolution Halal seal bounding-box crop to accurately read small or curved HCB text
    (e.g., PRIME, PUCOI, HDIP, BUSC, BPCC, MMHCB, FIQHI, MASLAHA, Philcosed, IDCP, JAKIM, BPJPH).
    """
    if not _get_gemini_api_keys() or crop_image is None:
        return ""

    try:
        if crop_image.mode in ("RGBA", "LA") or (crop_image.mode == "P" and "transparency" in crop_image.info):
            rgba = crop_image.convert("RGBA")
            bg = Image.new("RGB", rgba.size, (255, 255, 255))
            bg.paste(rgba, mask=rgba.split()[3])
            crop_rgb = bg
        else:
            crop_rgb = crop_image.convert("RGB")
        w, h = crop_rgb.size
        if min(w, h) < 12:
            return ""

        longest = max(w, h)
        target_side = 512
        if longest < target_side:
            scale = target_side / float(longest)
            crop_rgb = crop_rgb.resize(
                (max(1, int(round(w * scale))), max(1, int(round(h * scale)))),
                Image.Resampling.LANCZOS,
            )
        elif longest > 768:
            scale = 768 / float(longest)
            crop_rgb = crop_rgb.resize(
                (max(1, int(round(w * scale))), max(1, int(round(h * scale)))),
                Image.Resampling.BILINEAR,
            )

        buf = BytesIO()
        crop_rgb.save(buf, format="JPEG", quality=92)
        raw_b64 = base64.b64encode(buf.getvalue()).decode()

        ok, extracted, model_name = _call_gemini_vision(
            prompt=(
                "Transcribe ONLY the exact letters, words, acronyms, or numbers clearly printed "
                "inside this cropped certification mark or seal (including curved rim text). "
                "Do NOT guess, infer, or invent any certifying body name if the letters are "
                "blurry or not visibly printed. If no text is legible, reply exactly: NONE"
            ),
            raw_b64=raw_b64,
            models=["gemini-3.1-flash-lite", "gemini-flash-lite-latest", "gemini-flash-latest"],
            max_output_tokens=120,
            timeout=8,
            log_prefix="Gemini seal-crop OCR",
        )
        if ok:
            low = extracted.lower().strip(" .!?:;\"'")
            if not extracted or low in ("none", "n/a", "no text", "no readable text") or low.startswith("no text") or low.startswith("no readable text"):
                return ""
            logger.info(f"Gemini seal-crop OCR succeeded with {model_name}: {extracted[:80]}")
            return sanitize_ocr_text(extracted)
    except Exception as err:
        logger.debug(f"Gemini seal-crop OCR general error: {err}")

    return ""


def inspect_seal_authenticity_with_gemini(crop_image: Image.Image, yolo_label: str = "") -> dict:
    """
    Performs a structured visual authenticity inspection on a cropped Halal logo/seal using Gemini Vision.
    Distinguishes:
      - ACCREDITED: Matches an official NCMF-accredited Philippine HCB or recognized foreign HCB
        (IDCP, HDIP, MMHCB, BUSC, BPCC, HICCIP, MinHA, PUCOI, AHIP, PRIME, FIQHI, MASLAHA,
         PHILCOSED, NCMF, Philippine National Halal Seal, UCZP, JAKIM, BPJPH/MUI, MUIS, CICOT).
      - NON_ACCREDITED_OR_FAKE: Generic 'HALAL' clip-art/stamp without any recognized certifying body,
        self-printed '100% Halal' badge, misspelled English/Arabic ('حلال') text, altered/tampered/fake seal,
        or an unrecognized/unaccredited organization.
      - UNREADABLE: Seal is genuinely too blurry, tiny, or glared to determine authenticity.
      - NO_SEAL: The crop does not contain a Halal seal or logo.
    """
    default_res = {
        "available": False,
        "verdict": "UNREADABLE",
        "hcb_text": "",
        "reason": "",
    }
    if not _get_gemini_api_keys() or crop_image is None:
        return default_res

    try:
        import json

        if crop_image.mode in ("RGBA", "LA") or (crop_image.mode == "P" and "transparency" in crop_image.info):
            rgba = crop_image.convert("RGBA")
            bg = Image.new("RGB", rgba.size, (255, 255, 255))
            bg.paste(rgba, mask=rgba.split()[3])
            crop_rgb = bg
        else:
            crop_rgb = crop_image.convert("RGB")
        w, h = crop_rgb.size
        if min(w, h) < 12:
            return default_res

        longest = max(w, h)
        target_side = 512
        if longest < target_side:
            scale = target_side / float(longest)
            crop_rgb = crop_rgb.resize(
                (max(1, int(round(w * scale))), max(1, int(round(h * scale)))),
                Image.Resampling.LANCZOS,
            )
        elif longest > 768:
            scale = 768 / float(longest)
            crop_rgb = crop_rgb.resize(
                (max(1, int(round(w * scale))), max(1, int(round(h * scale)))),
                Image.Resampling.BILINEAR,
            )

        buf = BytesIO()
        crop_rgb.save(buf, format="JPEG", quality=92)
        raw_b64 = base64.b64encode(buf.getvalue()).decode()

        hint = f" (Detector candidate: {yolo_label})" if yolo_label else ""
        prompt = (
            "You are a Halal certification seal auditor for the Philippines (NCMF / DTI standards)."
            f"{hint}\n"
            "Inspect this cropped logo image carefully and classify its authenticity into ONE of:\n"
            "- ACCREDITED: Official seal of an NCMF-accredited Philippine HCB (IDCP, HDIP, MMHCB, BUSC, BPCC, "
            "HICCIP, MinHA, PUCOI, AHIP, PRIME, FIQHI, MASLAHA, PHILCOSED, NCMF, Philippine National Halal Seal, UCZP) "
            "or recognized foreign HCB (Malaysia JAKIM, Indonesia BPJPH/MUI, Singapore MUIS, Thailand CICOT).\n"
            "- NON_ACCREDITED_OR_FAKE: Generic 'HALAL' stamp/clip-art/crescent/ribbon with NO certifying body name, "
            "self-made/unofficial '100% Halal' badge, misspelled or garbled Arabic ('حلال') or English letters, "
            "obviously altered/counterfeit seal, or an unaccredited/unknown certifier.\n"
            "- UNREADABLE: Clearly a Halal seal but too blurry, tiny, or low-resolution to read or verify.\n"
            "- NO_SEAL: Not a Halal logo or seal at all.\n\n"
            "Reply ONLY with valid JSON (no markdown fences): "
            '{"verdict":"ACCREDITED|NON_ACCREDITED_OR_FAKE|UNREADABLE|NO_SEAL",'
            '"hcb_text":"exact visible text/acronym inside seal or empty string",'
            '"reason":"1 concise sentence explaining why it is accredited, non-accredited/fake, or unreadable"}'
        )

        ok, ans, model_name = _call_gemini_vision(
            prompt=prompt,
            raw_b64=raw_b64,
            models=["gemini-3.1-flash-lite", "gemini-flash-lite-latest", "gemini-flash-latest"],
            max_output_tokens=180,
            timeout=9,
            log_prefix="Gemini seal authenticity",
        )
        if not ok or not ans:
            return default_res

        cleaned = ans.strip()
        if cleaned.startswith("```"):
            cleaned = re.sub(r"^```(?:json)?\s*|\s*```$", "", cleaned, flags=re.IGNORECASE | re.DOTALL).strip()
        start_idx = cleaned.find("{")
        end_idx = cleaned.rfind("}")
        if start_idx != -1 and end_idx > start_idx:
            cleaned = cleaned[start_idx:end_idx + 1]

        parsed = json.loads(cleaned)
        verdict = str(parsed.get("verdict") or "UNREADABLE").strip().upper()
        if verdict not in ("ACCREDITED", "NON_ACCREDITED_OR_FAKE", "UNREADABLE", "NO_SEAL"):
            verdict = "UNREADABLE"
        hcb_text = sanitize_ocr_text(str(parsed.get("hcb_text") or ""))
        reason = sanitize_ocr_text(str(parsed.get("reason") or ""))
        logger.info(f"Gemini seal authenticity ({model_name}): verdict={verdict} | hcb='{hcb_text[:50]}'")
        return {
            "available": True,
            "verdict": verdict,
            "hcb_text": hcb_text,
            "reason": reason,
        }
    except Exception as err:
        logger.debug(f"Gemini seal authenticity inspection skipped: {err}")
        return default_res


def detect_seal_hcb_with_gemini(image_base64: str) -> dict:
    """
    Focused visual fallback when YOLOv8 misses a small, low-contrast, translucent, monochrome,
    or generic/non-accredited Halal seal while full-label OCR detected 'HALAL' or Arabic 'حلال'.
    Returns:
      {"has_visual_seal": bool, "seal_text": str, "is_non_accredited": bool, "reason": str}
    Never guesses an HCB acronym that is not visibly printed.
    """
    if not _get_gemini_api_keys() or not image_base64:
        return {"has_visual_seal": False, "seal_text": "", "is_non_accredited": False, "reason": ""}

    try:
        pil_img = safe_load_pil_image(image_base64)
        w, h = pil_img.size
        longest = max(w, h)
        if longest > 1280:
            scale = 1280 / float(longest)
            pil_img = pil_img.resize((int(w * scale), int(h * scale)), Image.Resampling.BILINEAR)

        buf = BytesIO()
        pil_img.save(buf, format="JPEG", quality=92)
        raw_b64 = base64.b64encode(buf.getvalue()).decode()

        ok, ans, model_name = _call_gemini_vision(
            prompt=(
                "Inspect this product packaging specifically for a printed Halal logo, emblem, stamp, "
                "or circular seal (even if small, monochrome, or generic clip-art).\n"
                "1) If there is NO visual Halal logo/emblem (only plain paragraph text or no logo), reply exactly: NO_SEAL\n"
                "2) If there IS a visual Halal logo/emblem AND it is clearly a generic, clip-art, self-made, "
                "misspelled, or unofficial 'HALAL' badge with NO certifying body name printed on it, reply: "
                "NON_ACCREDITED_SEAL: <short 1-sentence reason>\n"
                "3) If there IS a visual Halal seal with an organization/certifying body name or acronym printed "
                "inside/around the rim, reply ONLY with the exact visible letters/acronym/organization name.\n"
                "4) If it looks like an official HCB seal but the rim letters are too blurry to read, reply exactly: GENERIC_HALAL_SEAL"
            ),
            raw_b64=raw_b64,
            models=["gemini-3.1-flash-lite", "gemini-flash-lite-latest", "gemini-flash-latest"],
            max_output_tokens=140,
            timeout=8,
            log_prefix="Gemini visual seal fallback",
        )
        if ok:
            up = ans.upper().strip(" .!?:;\"'")
            if not ans or up == "NO_SEAL" or up.startswith("NO_SEAL"):
                return {"has_visual_seal": False, "seal_text": "", "is_non_accredited": False, "reason": ""}
            if up.startswith("NON_ACCREDITED_SEAL"):
                reason_part = ans.split(":", 1)[1].strip() if ":" in ans else (
                    "Generic or unofficial Halal mark without an accredited certifying body."
                )
                logger.info(f"Gemini visual seal fallback flagged non-accredited seal ({model_name}): {reason_part[:80]}")
                return {
                    "has_visual_seal": True,
                    "seal_text": "",
                    "is_non_accredited": True,
                    "reason": sanitize_ocr_text(reason_part),
                }
            if up == "GENERIC_HALAL_SEAL" or up.startswith("GENERIC_HALAL_SEAL"):
                return {"has_visual_seal": True, "seal_text": "", "is_non_accredited": False, "reason": ""}
            logger.info(f"Gemini visual seal fallback succeeded with {model_name}: {ans[:80]}")
            return {
                "has_visual_seal": True,
                "seal_text": sanitize_ocr_text(ans),
                "is_non_accredited": False,
                "reason": "",
            }
    except Exception as err:
        logger.debug(f"Gemini visual seal fallback general error: {err}")

    return {"has_visual_seal": False, "seal_text": "", "is_non_accredited": False, "reason": ""}


def extract_label_and_seal_with_gemini(image_input) -> dict:
    """
    Single-pass high-speed Cloud Vision call that simultaneously performs:
      1) Full-label OCR (brand, ingredients, additives, E-numbers, seal rim text)
      2) Visual Halal logo authenticity screening (ACCREDITED vs NON_ACCREDITED_OR_FAKE vs UNREADABLE vs NO_SEAL)

    Replaces two sequential Gemini HTTP round-trips with ONE structured JSON call (~1.5-2.5s faster per scan).
    Accepts either an already-decoded PIL.Image (avoids duplicate base64 decoding) or a base64 string.
    """
    fallback = {
        "cloud_ok": False,
        "text": "",
        "engine": "Gemini Cloud Vision",
        "mean_confidence": 0.0,
        "line_count": 0,
        "seal_checked": False,
        "seal_verdict": "NO_SEAL",
        "seal_hcb_text": "",
        "seal_reason": "",
        "seal_box": None,
    }
    if not _get_gemini_api_keys() or not image_input:
        return fallback

    try:
        import json

        if isinstance(image_input, Image.Image):
            pil_img = image_input
        else:
            pil_img = safe_load_pil_image(image_input)

        w, h = pil_img.size
        longest = max(w, h)
        if longest > 1080:
            scale = 1080 / float(longest)
            resized = pil_img.resize((int(w * scale), int(h * scale)), Image.Resampling.BILINEAR)
        else:
            resized = pil_img

        buf = BytesIO()
        resized.save(buf, format="JPEG", quality=82)
        raw_b64 = base64.b64encode(buf.getvalue()).decode()

        prompt = (
            "You are a fast Philippine Halal product label OCR and certification seal auditor (NCMF / DTI standards).\n"
            "Analyze this packaging image in ONE pass and return valid JSON with these exact keys:\n"
            '{\n'
            '  "ocr_text": "Product brand/name, the COMPLETE verbatim Ingredients and Allergens declarations (with all additives and E-numbers), and any Halal seal/certifier text ONLY. Omit Nutrition Facts tables, daily-value percentages, storage directions, and marketing slogans. Empty string if no readable text. Never invent text.",\n'
            '  "seal_verdict": "ACCREDITED | NON_ACCREDITED_OR_FAKE | UNREADABLE | NO_SEAL",\n'
            '  "seal_hcb_text": "Exact visible letters, acronym, or certifying body name printed inside or around the Halal seal rim. Empty string if none or unreadable.",\n'
            '  "seal_reason": "1 concise sentence explaining why the Halal logo is accredited, non-accredited/fake, or unreadable. Empty string if NO_SEAL.",\n'
            '  "seal_box": [ymin, xmin, ymax, xmax] or null (tight 0-1000 normalized bounding box around ONLY the visual Halal logo/seal; null if NO_SEAL)\n'
            '}\n\n'
            "Rules for seal_verdict:\n"
            "- ACCREDITED: Visual seal of an NCMF-accredited Philippine HCB (IDCP, HDIP, MMHCB, BUSC, BPCC, HICCIP, MinHA, PUCOI, AHIP, PRIME, FIQHI, MASLAHA, PHILCOSED, NCMF, Philippine National Halal Seal, UCZP) or recognized foreign HCB (Malaysia JAKIM, Indonesia BPJPH/MUI, Singapore MUIS, Thailand CICOT).\n"
            "- NON_ACCREDITED_OR_FAKE: Visual Halal logo/emblem/stamp that is generic clip-art/crescent/ribbon with NO certifying body name, self-printed '100% Halal' badge, misspelled English or corrupted Arabic ('حلال'), altered/counterfeit seal, or unaccredited certifier.\n"
            "- UNREADABLE: Visual Halal emblem clearly exists but rim letters are too small or blurry to confirm the certifying body.\n"
            "- NO_SEAL: No visual Halal logo/emblem in this photo (including plain paragraph text only)."
        )

        ok, ans, model_name = _call_gemini_vision(
            prompt=prompt,
            raw_b64=raw_b64,
            models=["gemini-3.1-flash-lite", "gemini-flash-lite-latest", "gemini-flash-latest"],
            max_output_tokens=680,
            timeout=9,
            log_prefix="Gemini single-pass OCR+Seal",
            response_mime_type="application/json",
        )
        if not ok or not ans:
            return fallback

        cleaned = ans.strip()
        if cleaned.startswith("```"):
            cleaned = re.sub(r"^```(?:json)?\s*|\s*```$", "", cleaned, flags=re.IGNORECASE | re.DOTALL).strip()
        start_idx = cleaned.find("{")
        end_idx = cleaned.rfind("}")
        if start_idx != -1 and end_idx > start_idx:
            cleaned = cleaned[start_idx:end_idx + 1]

        parsed = json.loads(cleaned)
        raw_ocr = str(parsed.get("ocr_text") or "").strip()
        lower_ocr = raw_ocr.lower()
        no_text_phrases = (
            "no readable text", "no text visible", "no text found",
            "no visible text", "there is no text", "nothing visible",
        )
        if (len(raw_ocr) <= 3) or (any(p in lower_ocr for p in no_text_phrases) and len(raw_ocr) < 120):
            raw_ocr = ""

        sanitized_ocr = sanitize_ocr_text(raw_ocr) if raw_ocr else ""
        verdict = str(parsed.get("seal_verdict") or "NO_SEAL").strip().upper()
        if verdict not in ("ACCREDITED", "NON_ACCREDITED_OR_FAKE", "UNREADABLE", "NO_SEAL"):
            verdict = "NO_SEAL"
        seal_hcb_text = sanitize_ocr_text(str(parsed.get("seal_hcb_text") or ""))
        seal_reason = sanitize_ocr_text(str(parsed.get("seal_reason") or ""))

        # Validate optional 0-1000 [ymin, xmin, ymax, xmax] bounding box for consistent seal cropping
        validated_box = None
        raw_box = parsed.get("seal_box")
        if verdict != "NO_SEAL" and isinstance(raw_box, (list, tuple)) and len(raw_box) == 4:
            try:
                ymin, xmin, ymax, xmax = [float(v) for v in raw_box]
                if 0.0 <= ymin < ymax <= 1000.0 and 0.0 <= xmin < xmax <= 1000.0:
                    bh = ymax - ymin
                    bw = xmax - xmin
                    if 20.0 <= bw <= 950.0 and 20.0 <= bh <= 950.0:
                        validated_box = [ymin, xmin, ymax, xmax]
            except (TypeError, ValueError):
                validated_box = None

        lines = [ln for ln in sanitized_ocr.splitlines() if ln.strip()]
        logger.info(
            f"Gemini single-pass OCR+Seal succeeded ({model_name}): "
            f"{len(sanitized_ocr)} chars | seal={verdict} | box={bool(validated_box)} | hcb='{seal_hcb_text[:40]}'"
        )
        return {
            "cloud_ok": True,
            "text": sanitized_ocr,
            "engine": "Gemini Cloud Vision (Single-Pass)",
            "mean_confidence": 0.92 if sanitized_ocr else 0.0,
            "line_count": len(lines),
            "seal_checked": True,
            "seal_verdict": verdict,
            "seal_hcb_text": seal_hcb_text,
            "seal_reason": seal_reason,
            "seal_box": validated_box,
        }
    except Exception as err:
        logger.warning(f"Gemini single-pass OCR+Seal fallback triggered: {err}")
        return fallback


def _extract_text_with_gemini_status(image_input) -> tuple[bool, str]:
    """
    Returns (cloud_succeeded, extracted_text).
    When Gemini responds cleanly that no readable text exists, returns (True, "")
    so 512MB cloud containers do not unnecessarily load local RapidOCR and OOM.
    """
    if not _get_gemini_api_keys():
        return False, ""

    try:
        pil_img = image_input if isinstance(image_input, Image.Image) else safe_load_pil_image(image_input)
        w, h = pil_img.size
        longest = max(w, h)
        if longest > 1080:
            scale = 1080 / longest
            pil_img = pil_img.resize((int(w * scale), int(h * scale)), Image.Resampling.BILINEAR)

        buf = BytesIO()
        pil_img.save(buf, format="JPEG", quality=84)
        raw_b64 = base64.b64encode(buf.getvalue()).decode()

        ok, extracted, model_name = _call_gemini_vision(
            prompt=(
                "Extract all readable text printed on this packaging or label verbatim. "
                "Include brand name, ingredients, food additives, chemical E-numbers, "
                "and any small or curved text/acronyms visibly printed inside certification marks "
                "or Halal logos. Do NOT invent, assume, or hallucinate text not clearly visible "
                "on the image. Output ONLY the exact visible text."
            ),
            raw_b64=raw_b64,
            models=["gemini-3.1-flash-lite", "gemini-flash-lite-latest", "gemini-3.6-flash", "gemini-flash-latest"],
            max_output_tokens=600,
            timeout=12,
            log_prefix="Cloud Vision OCR",
        )
        if ok:
            if not extracted or len(extracted) <= 3:
                logger.info(f"Cloud Vision OCR succeeded ({model_name}) with no readable text.")
                return True, ""

            lower_text = extracted.lower()
            no_text_phrases = [
                "no readable text",
                "no text visible",
                "no text found",
                "no text is visible",
                "no visible text",
                "there is no text",
                "there is no readable text",
                "there is no packaging",
                "no packaging",
                "nothing visible",
                "unable to read text",
                "cannot read any text",
                "no text could be",
            ]
            if any(phrase in lower_text for phrase in no_text_phrases) and len(extracted) < 160:
                logger.info("Cloud Vision indicated no readable text in image.")
                return True, ""

            logger.info(f"Cloud Vision OCR succeeded with {model_name}.")
            return True, extracted
    except Exception as err:
        logger.warning(f"Cloud Vision OCR general error: {err}")

    return False, ""


def extract_text_with_gemini(image_base64: str) -> str:
    _, text = _extract_text_with_gemini_status(image_base64)
    return text


def extract_text_with_metadata(image_input) -> dict:
    """
    Extracts label text along with provenance metadata (engine used, mean line confidence, line count).
    Accepts either an already-decoded PIL.Image or a base64 string.
    """
    # 1. Primary Engine: High-Speed Cloud AI Vision (0MB RAM, fast cloud inference)
    cloud_ok, cloud_text = _extract_text_with_gemini_status(image_input)
    if cloud_ok:
        sanitized_cloud = sanitize_ocr_text(cloud_text) if cloud_text else ""
        lines = [ln for ln in sanitized_cloud.splitlines() if ln.strip()]
        return {
            "text": sanitized_cloud,
            "engine": "Gemini Cloud Vision",
            "mean_confidence": 0.92 if sanitized_cloud else 0.0,
            "line_count": len(lines),
        }

    # 2. Local Fallback Engine: RapidOCR (ONNX Runtime) with contrast-enhanced retry
    try:
        engine = get_rapid_ocr()
        if engine is not None:
            image = image_input if isinstance(image_input, Image.Image) else safe_load_pil_image(image_input)
            norm_img = normalize_ocr_image(image)
            arr = np.array(norm_img)
            result, _ = engine(arr)

            text_parts = []
            confidences = []
            if result:
                for line in result:
                    if line and len(line) > 1 and line[1]:
                        line_conf = float(line[2]) if len(line) > 2 and line[2] is not None else 0.75
                        if line_conf >= 0.40:
                            text_parts.append(str(line[1]))
                            confidences.append(line_conf)

            mean_conf = float(np.mean(confidences)) if confidences else 0.0
            extracted = dedupe_text_parts(text_parts)

            # Retry with contrast/sharpness preprocessing if primary pass had sparse or low-confidence text
            if len(extracted) < 25 or mean_conf < 0.68:
                for enhanced_arr in build_ocr_images(norm_img):
                    res_enh, _ = engine(enhanced_arr)
                    if res_enh:
                        for line in res_enh:
                            if line and len(line) > 1 and line[1]:
                                line_conf = float(line[2]) if len(line) > 2 and line[2] is not None else 0.75
                                if line_conf >= 0.45:
                                    text_parts.append(str(line[1]))
                                    confidences.append(line_conf)
                extracted = dedupe_text_parts(text_parts)
                mean_conf = float(np.mean(confidences)) if confidences else 0.0

            gc.collect()
            if extracted and len(extracted.strip()) > 3:
                return {
                    "text": extracted,
                    "engine": "RapidOCR (ONNX Runtime)",
                    "mean_confidence": round(mean_conf, 3),
                    "line_count": len(text_parts),
                }
    except Exception as err:
        logger.warning(f"RapidOCR extraction warning: {err}")

    return {
        "text": "",
        "engine": "RapidOCR (ONNX Runtime)",
        "mean_confidence": 0.0,
        "line_count": 0,
    }


def extract_text_from_image(image_base64: str) -> str:
    meta = extract_text_with_metadata(image_base64)
    return meta.get("text", "")


def sanitize_ocr_text(text: str) -> str:
    """
    Sanitize OCR extracted strings against potential XSS and control-character injection
    from adversarial camera inputs.
    """
    if not text:
        return ""
    # Strip any embedded HTML/XML tags
    clean = re.sub(r"<[^>]*>", "", str(text))
    # Neutralize dangerous characters and null bytes
    clean = clean.replace("<", "&lt;").replace(">", "&gt;").replace("\x00", "")
    return clean.strip()


def dedupe_text_parts(text_parts):
    seen = set()
    unique_parts = []

    for part in text_parts:
        sanitized = sanitize_ocr_text(part)
        normalized = normalize_text(sanitized)

        if not normalized or normalized in seen:
            continue

        seen.add(normalized)
        unique_parts.append(sanitized)

    return " ".join(unique_parts)


_OCR_DIGIT_CONFUSIONS = str.maketrans({
    "I": "1",
    "L": "1",
    "|": "1",
    "O": "0",
    "S": "5",
    "Z": "2",
})

_FUNCTIONAL_ADDITIVE_CLASSES = (
    r"(?:emulsifiers?|colors?|colours?|colouring|coloring|antioxidants?|preservatives?|"
    r"stabilizers?|stabilisers?|thickeners?|acidity\s+regulators?|acidulants?|acids?|"
    r"flavou?r\s+enhancers?|humectants?|raising\s+agents?|glazing\s+agents?|"
    r"sweeteners?|firming\s+agents?|anti[-\s]?caking\s+agents?|bulking\s+agents?|"
    r"gelling\s+agents?|flour\s+treatment\s+agents?|sequestrants?)"
)


def _clean_ocr_ecode_token(raw_code: str) -> str:
    """
    Repairs OCR character-digit confusions inside E/INS numbers (e.g., '47I' -> '471', '12O' -> '120')
    while preserving valid trailing sub-letters (a-f) such as E472e or E150d.
    Rejects non-digit words (e.g. 'oil', 'loss', 'size') and out-of-range numbers (e.g. years like 2026).
    """
    token = raw_code.strip().upper()
    if not token or len(token) < 3 or len(token) > 5:
        return ""

    # Must contain at least 2 real ASCII digits so English words like 'oil' (O,I,L) or 'loss' (L,O,S,S) never match
    if sum(ch.isdigit() for ch in token) < 2:
        return ""

    prefix = token[:3].translate(_OCR_DIGIT_CONFUSIONS)
    suffix = token[3:]
    if not prefix.isdigit():
        return ""

    if len(token) == 3:
        num = int(prefix)
        return f"E{prefix}" if 100 <= num <= 999 else ""

    # Valid trailing sub-letter on 3-digit E-code (e.g. 472E, 150A, 150D, 160A)
    if len(suffix) == 1 and suffix in "ABCDEF":
        num = int(prefix)
        return f"E{prefix}{suffix}" if 100 <= num <= 999 else ""

    # 4-digit E-number (Codex/EU range E1000–E1599, e.g. E1105, E1422, E1442, E1520)
    suffix_fixed = suffix.translate(_OCR_DIGIT_CONFUSIONS)
    if len(suffix_fixed) == 1 and suffix_fixed.isdigit():
        full_digits = f"{prefix}{suffix_fixed}"
        num = int(full_digits)
        return f"E{full_digits}" if 1000 <= num <= 1599 else ""

    return ""


def find_e_numbers(text: str):
    if not text:
        return []

    cleaned = set()

    # 1. Explicit E-numbers and INS codes (including OCR-corrupted digits like E47I, E12O, INS-471)
    explicit_pattern = r"\b(?:E|INS)(?:\s*[-]\s*|\s+(?=\d)|(?=[0-9IL|OSZ]))([0-9IL|OSZ]{3,4}[a-fA-F]?)\b"
    for match in re.findall(explicit_pattern, text, flags=re.IGNORECASE):
        fixed = _clean_ocr_ecode_token(match)
        if fixed:
            cleaned.add(fixed)

    # 2. Bare parenthesized or bracketed INS codes preceded by a functional additive class
    # e.g., "Emulsifier (471)", "Emulsifiers (471, 472e)", "Antioxidant (319)", "Color (120)"
    func_pattern = _FUNCTIONAL_ADDITIVE_CLASSES + r"\s*[:\-]?\s*[\(\[]([^\)\]]{3,35})[\)\]]"
    for group_content in re.findall(func_pattern, text, flags=re.IGNORECASE):
        for candidate in re.findall(r"\b(?:E|INS)?\s*[-]?\s*([0-9IL|OSZ]{3,4}[a-fA-F]?)\b", group_content, flags=re.IGNORECASE):
            fixed = _clean_ocr_ecode_token(candidate)
            if fixed:
                cleaned.add(fixed)

    return sorted(cleaned)


def normalize_text(text: str) -> str:
    text = text.lower()
    text = re.sub(r"[^a-z0-9\s]", " ", text)
    text = re.sub(r"\s+", " ", text).strip()
    return text
