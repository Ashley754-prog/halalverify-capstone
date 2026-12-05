import base64
import datetime
from difflib import SequenceMatcher
import ipaddress
import logging
import re
import socket
from typing import Any, Dict, Optional, Tuple
from urllib.parse import urljoin, urlparse

import httpx
from app.certificate_service import (
    extract_certificate_number,
    extract_expiration_date,
    fuzzy_match_score,
)
from app.logo_service import detect_halal_logo
from app.ocr_service import extract_text_from_image, normalize_text
from app.scan_service import (
    fuse_logo_and_ocr_evidence,
    is_ingredient_negated,
    match_additives_from_text,
)
from app.supabase_client import supabase

logger = logging.getLogger(__name__)

# Accredited Certifying Body Acronyms recognized by Philippine and International Halal authorities
# Note: 'DTI' is intentionally excluded because DTI business name permits are not Halal certificates.
ACCREDITED_HCB_CODES = {
    "IDCP", "HDIP", "MMHCB", "UCZP", "PUCOI", "BPCC", "AHIP",
    "HICCIP", "JAKIM", "MUIS", "PRIME", "FIQHI", "MASLAHA",
    "PHILCOSED", "BUSC", "NCMF", "MINHA", "BPJPH", "MUI",
    "CICOT", "BARMM", "BHC", "PMUHC",
}

# Regex patterns for prohibited (Haram) ingredients in food & packaged products
HARAM_INGREDIENT_PATTERNS = [
    # Swine / Pork derivatives (English, Tagalog, Malay/Indonesian)
    (
        r"\b(pork\s+fat|pork\s+meat|pork\s+belly|pork\s+rind|pork|lard|bacon|ham|swine|"
        r"porcine\s+gelatin|porcine|pig|karne\s+ng\s+baboy|taba\s+ng\s+baboy|mantika\s+ng\s+baboy|"
        r"balat\s+ng\s+baboy|baboy|chicharon|daging\s+babi|lemak\s+babi|minyak\s+babi|babi)\b",
        "Pork / Swine derivative",
    ),
    # Alcohol and intoxicating liquors
    (
        r"\b(ethyl\s+alcohol|ethanol|alcohol|alkohol|red\s+wine|white\s+wine|rice\s+wine|wine|"
        r"beer|rum|brandy|whisky|whiskey|mirin|sake|soju|arak|alak|lambanog|khamr)\b",
        "Alcohol / Intoxicant",
    ),
    # Flowing blood
    (r"\b(blood\s+plasma|animal\s+blood|blood|dugo)\b", "Animal Blood"),
]

# Regex patterns for doubtful (Mashbooh) animal derivatives requiring official certification
DOUBTFUL_INGREDIENT_PATTERNS = [
    (r"\b(gelat[i|e]?n|geltin|gelatine|gelatin|animal\s+gelatin|edible\s+gelatin)\b", "Gelatin (Unspecified source)"),
    (r"\b(pepsin)\b", "Pepsin"),
    (r"\b(animal\s+rennet|rennet)\b", "Rennet"),
    (r"\b(lipase)\b", "Lipase Enzyme"),
    (r"\b(animal\s+tallow|tallow|suet)\b", "Animal Tallow / Suet"),
    (r"\b(animal\s+shortening)\b", "Animal Shortening"),
    (r"\b(animal\s+fat)\b", "Animal Fat"),
    (r"\b(bone\s+char)\b", "Bone Char"),
    (r"\b(carmine|cochineal|carminic\s+acid|natural\s+red\s+4|e120)\b", "Carmine / Cochineal (E120)"),
    (r"\b(shellac|confectioner'?s\s+glaze|e904)\b", "Shellac (E904)"),
    (r"\b(l[-\s]?cysteine|e920)\b", "L-Cysteine (E920)"),
    (r"\b(e\s*441)\b", "Gelatin (E441)"),
]


def is_safe_public_url(url_str: str) -> bool:
    """
    Blocks Server-Side Request Forgery (SSRF) against localhost, loopback, link-local,
    cloud metadata (169.254.169.254), and private RFC-1918 networks.
    """
    try:
        parsed = urlparse(url_str.strip())
        if parsed.scheme not in ("http", "https"):
            return False
        hostname = (parsed.hostname or "").lower().strip()
        if not hostname or hostname in ("localhost", "0.0.0.0", "127.0.0.1", "::1"):
            return False

        try:
            ip_obj = ipaddress.ip_address(hostname)
            if (
                ip_obj.is_private
                or ip_obj.is_loopback
                or ip_obj.is_link_local
                or ip_obj.is_multicast
                or ip_obj.is_reserved
                or ip_obj.is_unspecified
            ):
                return False
        except ValueError:
            addr_info = socket.getaddrinfo(hostname, None)
            for item in addr_info:
                ip_str = item[4][0]
                ip_obj = ipaddress.ip_address(ip_str)
                if (
                    ip_obj.is_private
                    or ip_obj.is_loopback
                    or ip_obj.is_link_local
                    or ip_obj.is_multicast
                    or ip_obj.is_reserved
                    or ip_obj.is_unspecified
                ):
                    return False
        return True
    except Exception:
        return False


MAX_IMAGE_FETCH_BYTES = 10 * 1024 * 1024  # 10 MB upper cap per remote asset
SAFE_RASTER_DATA_URI_PREFIX = re.compile(
    r"^data:image/(?:jpeg|jpg|png|webp|gif|bmp);base64,",
    re.IGNORECASE,
)


def _safe_http_fetch(
    url: str,
    *,
    method: str = "GET",
    timeout: float = 6.0,
    max_redirects: int = 3,
    max_bytes: int = MAX_IMAGE_FETCH_BYTES,
    read_body: bool = True,
) -> Tuple[int, Optional[bytes]]:
    """
    Execute an HTTP/HTTPS request without automatic redirects so every redirect hop
    is re-validated against SSRF rules, and stream response bodies within max_bytes.
    """
    current_url = url.strip()
    headers = {"User-Agent": "HalalVerify/1.0"}
    with httpx.Client(timeout=timeout, follow_redirects=False, headers=headers) as client:
        for _ in range(max_redirects + 1):
            if not is_safe_public_url(current_url):
                raise ValueError("Blocked unsafe URL or redirect target")
            if read_body and method == "GET":
                with client.stream(method, current_url) as resp:
                    if resp.status_code in (301, 302, 303, 307, 308):
                        location = resp.headers.get("location")
                        if not location:
                            return resp.status_code, None
                        current_url = urljoin(current_url, location)
                        continue
                    cl_header = resp.headers.get("content-length")
                    if cl_header and cl_header.isdigit() and int(cl_header) > max_bytes:
                        raise ValueError("Remote asset exceeds maximum allowed size")
                    buf = bytearray()
                    for chunk in resp.iter_bytes():
                        buf.extend(chunk)
                        if len(buf) > max_bytes:
                            raise ValueError("Remote asset exceeded maximum allowed size")
                    return resp.status_code, bytes(buf)
            resp = client.request(method, current_url)
            if resp.status_code in (301, 302, 303, 307, 308):
                location = resp.headers.get("location")
                if not location:
                    return resp.status_code, None
                current_url = urljoin(current_url, location)
                continue
            return resp.status_code, None
    raise ValueError("Too many redirects")


def fetch_image_base64_from_url(url: str, timeout: float = 6.0) -> Optional[str]:
    """
    Safely retrieves an image from a URL or parses Data URI, returning clean base64 string.
    """
    if not url or not isinstance(url, str):
        return None

    trimmed = url.strip()

    if trimmed.lower().startswith("data:image"):
        if not SAFE_RASTER_DATA_URI_PREFIX.match(trimmed):
            logger.warning("[AutoVerify] Rejected unsafe or unsupported image Data URI MIME type")
            return None
        parts = trimmed.split(",", 1)
        if len(parts) == 2:
            return parts[1]
        return None

    if (trimmed.startswith("http://") or trimmed.startswith("https://")) and is_safe_public_url(trimmed):
        try:
            status_code, content = _safe_http_fetch(
                trimmed,
                method="GET",
                timeout=timeout,
                max_bytes=MAX_IMAGE_FETCH_BYTES,
                read_body=True,
            )
            if status_code == 200 and content:
                return base64.b64encode(content).decode("utf-8")
        except Exception as err:
            logger.warning("[AutoVerify] Could not fetch image from %s...: %s", trimmed[:60], err)
            return None

    return None


def is_dummy_or_sequential_phone(phone_str: str) -> bool:
    """
    Detects fake, repeating, or sequential dummy phone numbers (e.g. 09123456789, 09000000000, 09111111111).
    """
    digits = re.sub(r"\D", "", phone_str)
    if len(digits) < 7:
        return True

    subscriber_digits = digits[-7:]
    if len(set(subscriber_digits)) == 1:
        return True

    dummy_patterns = [
        "1234567", "7654321", "0123456", "6543210",
        "12345678", "87654321", "123456789", "987654321",
        "0000000", "1111111", "2222222", "3333333",
        "4444444", "5555555",
    ]
    for pattern in dummy_patterns:
        if pattern in digits:
            return True

    return False


def verify_url_liveness(url: str, timeout: float = 2.5) -> Tuple[bool, str]:
    """
    Performs a lightweight HTTP probe to verify that a web link resolves cleanly
    and does not return 404 Not Found or a DNS resolution error.
    """
    if not url or not isinstance(url, str):
        return False, "No URL provided"

    trimmed = url.strip()
    if not (trimmed.startswith("http://") or trimmed.startswith("https://")):
        return False, "Invalid URL scheme"

    if not is_safe_public_url(trimmed):
        return False, "Restricted or unreachable URL host"

    try:
        try:
            status_code, _ = _safe_http_fetch(
                trimmed,
                method="HEAD",
                timeout=timeout,
                read_body=False,
            )
        except Exception:
            status_code, _ = _safe_http_fetch(
                trimmed,
                method="GET",
                timeout=timeout,
                read_body=False,
            )

        if status_code in [200, 301, 302, 307, 308]:
            return True, f"Link active (HTTP {status_code})"
        elif status_code in [401, 403]:
            domain_match = re.findall(r"https?://(?:www\.)?([^/]+)", trimmed)
            dom = domain_match[0].lower() if domain_match else ""
            if any(k in dom for k in ["facebook.com", "instagram.com", "google.com", "maps.app.goo.gl"]):
                return True, f"Platform endpoint reachable ({dom})"
            return False, f"Server denied access (HTTP {status_code})"
        elif status_code in [404, 410]:
            return False, f"Dead link detected (HTTP {status_code} Not Found)"
        else:
            return False, f"Unreachable endpoint (HTTP {status_code})"
    except httpx.ConnectError:
        return False, "Domain does not exist or network connection failed"
    except httpx.TimeoutException:
        return False, "Connection timed out"
    except Exception as e:
        return False, f"URL verification failed: {str(e)[:40]}"


def parse_date_safe(date_str: Optional[str]) -> Optional[datetime.date]:
    """
    Safely parses various date formats (YYYY-MM-DD, DD/MM/YYYY, MM/DD/YYYY).
    """
    if not date_str or not isinstance(date_str, str):
        return None

    clean = date_str.strip()
    for fmt in ("%Y-%m-%d", "%d/%m/%Y", "%m/%d/%Y", "%Y/%m/%d", "%d-%m-%Y"):
        try:
            return datetime.datetime.strptime(clean, fmt).date()
        except ValueError:
            continue

    try:
        return datetime.date.fromisoformat(clean[:10])
    except Exception:
        return None


def evaluate_establishment_submission(payload: Dict[str, Any]) -> Dict[str, Any]:
    """
    Automated AI verification engine for submitted establishments.
    Evaluates classification tiers (Halal Certified, Muslim-Owned, Muslim-Friendly),
    accredited HCB credentials, contact transparency (PH phone, social media),
    local geofencing, duplicate prevention, and submitter ownership declarations.
    """
    name = (payload.get("name") or "").strip()
    cert_no = (payload.get("certificate_number") or "").strip() or None
    expiry_str = payload.get("expiry_date")
    hcb_id = payload.get("certifying_body_id")
    cert_url = payload.get("certificate_url")
    address = (payload.get("address") or "").strip()
    city = (payload.get("city") or "Zamboanga City").strip()
    raw_tier = (payload.get("halal_tier") or payload.get("verification_tier") or "").strip().lower()
    if not raw_tier:
        notes_and_status = f"{payload.get('halal_status') or ''} {payload.get('admin_notes') or ''}".lower()
        if "muslim-owned" in notes_and_status or "muslim_owned" in notes_and_status:
            raw_tier = "muslim_owned"
        elif "muslim-friendly" in notes_and_status or "muslim_friendly" in notes_and_status:
            raw_tier = "muslim_friendly"
        elif "vegetarian" in notes_and_status or "vegan" in notes_and_status:
            raw_tier = "vegetarian_vegan"
        elif "community" in notes_and_status and not (cert_no or hcb_id or cert_url):
            raw_tier = "muslim_owned"
        else:
            raw_tier = "halal_certified"
    halal_tier = raw_tier
    contact_phone = (payload.get("phone") or payload.get("contact_number") or "").strip()
    social_url = (payload.get("source_url") or payload.get("social_media_url") or "").strip()
    submitter_role = (payload.get("submitter_role") or "community").strip().lower()

    score = 0
    reasons = []
    audit_notes = []
    ocr_text = ""

    # 1. Public Contact & Transparency Validation
    is_valid_phone = False
    if contact_phone:
        clean_phone = re.sub(r"[\s\-\(\)\.]", "", contact_phone)
        if re.match(r"^(\+?639\d{9}|09\d{9}|062\d{7}|\+?6362\d{7})$", clean_phone):
            if is_dummy_or_sequential_phone(clean_phone):
                reasons.append(f"Contact phone appears to be a sequential or dummy placeholder ({contact_phone})")
            else:
                is_valid_phone = True
        else:
            reasons.append(f"Phone number does not match valid Philippine mobile or Zamboanga landline format ({contact_phone})")
    else:
        reasons.append("No public contact phone number provided")

    # 2. Digital Footprint (Social Media / Web)
    has_social_link = False
    live_note = ""
    if social_url:
        is_known_platform = bool(
            re.match(
                r"^https?://(www\.)?(facebook\.com|fb\.com|instagram\.com|google\.com/maps|maps\.app.goo\.gl|[\w\-\.]+\.[\w]{2,})",
                social_url,
                re.IGNORECASE,
            )
        )
        if is_known_platform:
            is_alive, live_note = verify_url_liveness(social_url)
            if is_alive:
                has_social_link = True
            else:
                reasons.append(f"Social media link unverified or unreachable ({live_note})")
        else:
            reasons.append("Social media URL has unrecognized domain structure")

    # 3. Local Zamboanga Geofence Check
    raw_address = address.lower()
    raw_city = (payload.get("city") or "").lower().strip()

    NON_ZAMBOANGA_PATTERNS = [
        r"\bpagadian\b",
        r"\bdipolog\b",
        r"\bdapitan\b",
        r"\bipil\b",
        r"\bisabela\s+city\b",
        r"\bbasilan\b",
        r"\blamitan\b",
        r"\bjolo\b",
        r"\bsulu\b",
        r"\btawi[\s\-]tawi\b",
        r"\bbongao\b",
        r"\bcotabato\b",
        r"\bdavao\b",
        r"\bcebu\b",
        r"\bmanila\b",
        r"\bquezon\s+city\b",
        r"\bcagayan\s+de\s+oro\b",
        r"\bcdo\b",
        r"\biligan\b",
        r"\bgeneral\s+santos\b",
        r"\bgensan\b",
        r"\bmarawi\b",
        r"\bzamboanga\s+del\s+sur\b",
        r"\bzamboanga\s+del\s+norte\b",
        r"\bzamboanga\s+sibugay\b",
    ]

    has_outside_location = any(re.search(pat, raw_address) for pat in NON_ZAMBOANGA_PATTERNS) or any(
        re.search(pat, raw_city) for pat in NON_ZAMBOANGA_PATTERNS
    )

    if has_outside_location:
        is_zamboanga = False
        reasons.append("Address is located outside Zamboanga City jurisdiction (HalalVerify is localized to Zamboanga City)")
    else:
        zambo_patterns = (
            r"\bzamboanga\s+city\b|\bzamboanga\b|"
            r"\btetuan\b|\bcanelar\b|\bpasonanca\b|\bsanta\s+maria\b|\bsta\.?\s*maria\b|"
            r"\bbaliwasan\b|\btumaga\b|\bguiwan\b|\bcalarian\b|\bsan\s+roque\b|\bvitali\b|"
            r"\bayala\b|\bdivisoria\b|\brecodo\b|\bsinunuc\b|\bsta\.?\s*catalina\b|\bsanta\s+catalina\b|"
            r"\bsan\s+jose\b|\bmampang\b|\bputik\b|\bboalan\b|\bmercedes\b|\btalon[\-\s]talon\b|"
            r"\bcuruan\b|\bculianan\b|\bmanicahan\b|\bcabaluay\b|\blabuan\b|\bsangali\b|"
            r"\bbolong\b|\bbunguiao\b|\bbungiao\b|\bcampo\s+islam\b|\bkasanyangan\b|"
            r"\bveterans\s+ave\b|\bgov\.?\s*camins\b|\bla\s+purisima\b|\bmayor\s+jaldon\b|"
            r"\bnu[nñ]ez\b|\bzone\s+[i|v|x\d]+\b"
        )
        if bool(re.search(zambo_patterns, raw_address)):
            is_zamboanga = True
        elif raw_address:
            is_zamboanga = False
            reasons.append("Address does not contain recognized Zamboanga City barangay, district, or street")
        elif raw_city == "zamboanga city":
            is_zamboanga = True
        else:
            is_zamboanga = False
            reasons.append("Address provided outside primary Zamboanga City municipal bounds")

    # 4. Duplicate Listing Prevention
    is_duplicate = False
    try:
        existing_res = supabase.table("establishments").select("id, name, address").limit(500).execute()
        if existing_res.data:
            norm_input = normalize_text(name).lower()
            for est in existing_res.data:
                if payload.get("id") and str(est.get("id")) == str(payload.get("id")):
                    continue
                norm_existing = normalize_text(est.get("name", "")).lower()
                sim = SequenceMatcher(None, norm_input, norm_existing).ratio()
                if sim >= 0.88 and len(norm_input) > 3:
                    is_duplicate = True
                    reasons.append(f"Potential duplicate listing detected ('{est.get('name')}', {int(sim*100)}% match)")
                    break
    except Exception as dup_err:
        logger.warning("[AutoVerify] Duplicate check warning: %s", dup_err)

    # 5. OCR Document Processing (if certificate image/URL provided)
    if cert_url:
        img_b64 = fetch_image_base64_from_url(cert_url)
        if img_b64:
            try:
                ocr_text = extract_text_from_image(img_b64)
                if ocr_text:
                    if not cert_no:
                        extracted_no, _ = extract_certificate_number(ocr_text)
                        if extracted_no:
                            cert_no = extracted_no

                    if not expiry_str:
                        extracted_exp = extract_expiration_date(ocr_text)
                        if extracted_exp:
                            expiry_str = extracted_exp
            except Exception as ocr_err:
                logger.info("[AutoVerify] OCR processing notice: %s", ocr_err)

    # 6. Branching Evaluation: Formally Certified vs. Community/Muslim-Owned Tier
    today = datetime.date.today()
    parsed_expiry = parse_date_safe(expiry_str)
    is_expired = False
    hcb_matched = False
    ocr_corroborated_hcb = False
    name_matched_in_cert = False
    hcb_name = "Not specified"

    if halal_tier == "halal_certified":
        matched_hcb_code = None

        if ocr_text:
            upper_ocr = ocr_text.upper()
            for code in ACCREDITED_HCB_CODES:
                if re.search(rf"\b{re.escape(code)}\b", upper_ocr):
                    hcb_matched = True
                    ocr_corroborated_hcb = True
                    hcb_name = f"Accredited Body ({code})"
                    matched_hcb_code = code
                    break

        # NOTE: a certificate number containing an HCB acronym is a *claim*, not
        # documentary corroboration. OCR corroboration is only set when the code
        # is actually read from the certificate image (see the OCR branch above).

        if hcb_id:
            try:
                hcb_res = supabase.table("certifying_bodies").select("id, name, code").eq("id", hcb_id).execute()
                if hcb_res.data:
                    hcb_matched = True
                    hcb_name = hcb_res.data[0].get("name", "Accredited HCB")
                    db_code = (hcb_res.data[0].get("code") or "").strip().upper()
                    if db_code and ocr_text and db_code in ocr_text.upper():
                        ocr_corroborated_hcb = True
            except Exception:
                pass

        if not hcb_id and matched_hcb_code:
            try:
                db_hcb = supabase.table("certifying_bodies").select("id, name, code").ilike("code", matched_hcb_code).execute()
                if db_hcb.data:
                    hcb_id = db_hcb.data[0]["id"]
                    hcb_name = db_hcb.data[0]["name"]
            except Exception:
                pass

        if hcb_matched and ocr_corroborated_hcb:
            score += 40
            audit_notes.append(f"Accredited Halal Certifying Body corroborated on certificate: {hcb_name} (+40 pts)")
        elif hcb_matched:
            score += 15
            audit_notes.append(f"Certifying body selected ({hcb_name}), awaiting document OCR corroboration (+15 pts)")
            reasons.append("Selected certifying body could not be corroborated in certificate document OCR")
        else:
            reasons.append("No accredited Halal Certifying Body (HCB) verified on document")

        # Expiry Check (30 pts)
        if parsed_expiry:
            if parsed_expiry >= today:
                score += 30
                audit_notes.append(f"Certificate validity active until {parsed_expiry.isoformat()} (+30 pts)")
            else:
                is_expired = True
                reasons.append(f"Certificate expired on {parsed_expiry.isoformat()} (-30 pts)")
        else:
            reasons.append("Valid certificate expiration date not detected")

        # Name Matching (20 pts)
        if ocr_text and name:
            normalized_name = normalize_text(name).lower()
            normalized_ocr = normalize_text(ocr_text).lower()
            if normalized_name in normalized_ocr:
                score += 20
                name_matched_in_cert = True
                audit_notes.append("Establishment name match confirmed in certificate document (+20 pts)")
            else:
                similarity = fuzzy_match_score(name, ocr_text)
                if similarity >= 0.70:
                    score += 20
                    name_matched_in_cert = True
                    audit_notes.append(f"Establishment name strong fuzzy match ({int(similarity*100)}%) (+20 pts)")
                elif similarity >= 0.50:
                    score += 10
                    name_matched_in_cert = True
                    audit_notes.append(f"Establishment name partial fuzzy match ({int(similarity*100)}%) (+10 pts)")
                else:
                    reasons.append("Establishment name not clearly found in certificate document")
        else:
            reasons.append("Certificate document text not available to confirm establishment holder name")

        # Contact Phone or Storefront Photo (10 pts)
        has_storefront_photo = bool(payload.get("logo_url") and payload.get("logo_url") != "none")
        if is_valid_phone:
            score += 10
            audit_notes.append(f"Public contact validated: active PH format ({contact_phone}) (+10 pts)")
        elif has_storefront_photo:
            score += 10
            audit_notes.append("Visual evidence verified: Storefront photo attached (+10 pts)")

        # Strict Invariant Guardrails for Certified Tier
        has_fatal_flaw = is_expired or (not hcb_matched) or is_duplicate or (not is_zamboanga)

        if has_fatal_flaw:
            score = 0
            is_auto_approved = False
            final_status = "needs_review"
            summary_note = (
                f"FATAL INVARIANT FAILED: Certified claim blocked from auto-approval (Confidence: 0%). "
                f"Issues: {'; '.join(reasons)}."
            )
        elif (
            score >= 80
            and bool(cert_url)
            and bool(cert_no)
            and bool(parsed_expiry and parsed_expiry >= today)
            and ocr_corroborated_hcb
            and name_matched_in_cert
        ):
            # Governance policy: AI performs pre-screening and triage only.
            # Human admin confirmation is required before publishing any Halal Certified record.
            is_auto_approved = False
            final_status = "needs_review"
            summary_note = (
                f"AI PRE-SCREENED (HIGH READINESS, {score}%): Certificate OCR corroborated {hcb_name} "
                f"(Cert #: {cert_no}, Expiry: {parsed_expiry.isoformat()}). Awaiting human admin approval."
            )
        else:
            is_auto_approved = False
            final_status = "needs_review"
            if not cert_url:
                reasons.append("Certificate photo not uploaded for automated OCR verification")
            if not cert_no:
                reasons.append("Certificate number missing or unreadable")
            summary_note = (
                f"AI AUDITED & QUEUED: Halal Certified claim scored {score}% audit readiness. "
                f"Accredited HCB: {hcb_name}. Expiry: {parsed_expiry.isoformat() if parsed_expiry else 'N/A'}. "
                f"Queued for final administrative confirmation."
            )

    else:
        # Non-certified community tiers: Muslim-Owned, Muslim-Friendly, Vegetarian/Vegan
        tier_label = (
            "Muslim-Owned (Pork-Free Kitchen)"
            if halal_tier == "muslim_owned"
            else "Muslim-Friendly Accommodations"
            if halal_tier == "muslim_friendly"
            else "Vegetarian / Vegan"
        )

        has_photo = bool((payload.get("logo_url") and payload.get("logo_url") != "none") or (payload.get("certificate_url") and payload.get("certificate_url") != "none"))
        if has_photo:
            score += 30
            audit_notes.append("Visual evidence verified: Storefront or menu photo attached (+30 pts)")
        else:
            reasons.append("No physical storefront or menu photo attached")

        if is_valid_phone:
            score += 25
            audit_notes.append(f"Active contact number validated: {contact_phone} (+25 pts)")

        if payload.get("product_names") or payload.get("menu_highlights"):
            score += 20
            audit_notes.append("Verified dishes / menu offerings specified (+20 pts)")

        if has_social_link:
            score += 15
            audit_notes.append(f"Public digital footprint verified: {live_note} (+15 pts)")

        amenities = payload.get("amenities") or []
        if amenities:
            score += 10
            audit_notes.append(f"Guest amenities declared: {', '.join(amenities)} (+10 pts)")

        if not is_zamboanga or is_duplicate:
            score = 0

        # Policy: self-declared community tiers are never auto-published.
        # They may be scored and screened automatically, but a human must confirm
        # the declaration before it is shown as "verified" to the public.
        is_auto_approved = False
        final_status = "needs_review"
        summary_note = (
            f"AI AUDITED: Community Listed - {tier_label} queued for manual review (Confidence: {score}%). "
            f"Issues: {'; '.join(reasons) if reasons else 'No blocking issues detected — awaiting human confirmation for self-declared tier.'}"
        )

    now_iso = datetime.datetime.now(datetime.timezone.utc).isoformat()

    return {
        "is_auto_approved": is_auto_approved,
        "score": score,
        "status": final_status,
        "halal_tier": halal_tier,
        "verification_tier": halal_tier,
        "verified_at": now_iso if is_auto_approved else None,
        "verified_by": None,
        "certificate_number": cert_no,
        "expiry_date": parsed_expiry.isoformat() if parsed_expiry else expiry_str,
        "certifying_body_id": hcb_id,
        "admin_notes": summary_note,
        "audit_trail": {
            "score": score,
            "halal_tier": halal_tier,
            "submitter_role": submitter_role,
            "is_duplicate": is_duplicate,
            "is_valid_phone": is_valid_phone,
            "is_zamboanga": is_zamboanga,
            "hcb_matched": hcb_matched,
            "ocr_corroborated_hcb": ocr_corroborated_hcb,
            "name_matched_in_cert": name_matched_in_cert,
            "hcb_name": hcb_name,
            "is_expired": is_expired,
            "notes": audit_notes,
            "reasons": reasons,
        },
    }


def evaluate_product_submission(payload: Dict[str, Any]) -> Dict[str, Any]:
    """
    Automated AI verification engine for submitted packaged products.
    Evaluates YOLOv8 logo detection, packaging OCR text, chemical additives,
    certificate credentials, duplicate checks, and brand matching.
    """
    name = (payload.get("name") or "").strip()
    brand = (payload.get("brand") or "").strip() or None
    cert_no = (payload.get("certificate_no") or "").strip() or None
    expiry_str = payload.get("expiry_date")
    hcb_id = payload.get("certifying_body_id")
    ingredients = (payload.get("ingredients_summary") or payload.get("ingredients_text") or "").strip()
    image_url = payload.get("image_url") or payload.get("front_label_url")
    raw_tier = (payload.get("halal_tier") or payload.get("verification_tier") or "").strip().lower()
    if not raw_tier:
        notes_and_status = f"{payload.get('status') or ''} {payload.get('admin_notes') or ''} {payload.get('source') or ''}".lower()
        if "pork-free" in notes_and_status or "pork_free" in notes_and_status:
            raw_tier = "pork_free_declared"
        elif "vegetarian" in notes_and_status or "vegan" in notes_and_status:
            raw_tier = "vegetarian_vegan"
        else:
            raw_tier = "halal_certified"
    halal_tier = raw_tier
    submitter_role = (payload.get("submitter_role") or "consumer").strip().lower()

    score = 0
    reasons = []
    audit_notes = []
    haram_found = []
    doubtful_found = []
    ocr_text = ""
    logo_result = {"logoDetected": False, "isInvalidLogo": False, "logoConfidence": 0.0, "logoBody": "Not Detected"}

    # 0. YOLOv8 Logo Detection + Packaging OCR Extraction (if product image uploaded)
    if image_url:
        img_b64 = fetch_image_base64_from_url(image_url)
        if img_b64:
            try:
                logo_result = detect_halal_logo(img_b64, run_crop_ocr=True) or logo_result
            except Exception as logo_err:
                logger.info("[AutoVerify] Product logo detection notice: %s", logo_err)

            try:
                ocr_text = extract_text_from_image(img_b64) or ""
                if ocr_text:
                    if not cert_no:
                        extracted_no, _ = extract_certificate_number(ocr_text)
                        if extracted_no:
                            cert_no = extracted_no
                    if not expiry_str:
                        extracted_exp = extract_expiration_date(ocr_text)
                        if extracted_exp:
                            expiry_str = extracted_exp
            except Exception as ocr_err:
                logger.info("[AutoVerify] Product OCR processing notice: %s", ocr_err)

            try:
                logo_result = fuse_logo_and_ocr_evidence(logo_result, ocr_text)
            except Exception:
                pass

    # Duplicate check against existing products
    is_duplicate = False
    barcode = (payload.get("barcode") or "").strip() or None
    try:
        if barcode:
            dup_bc = supabase.table("products").select("id, name, brand, barcode").eq("barcode", barcode).execute()
            if dup_bc.data:
                for prod in dup_bc.data:
                    if payload.get("id") and str(prod.get("id")) == str(payload.get("id")):
                        continue
                    is_duplicate = True
                    reasons.append(f"Barcode already registered in catalog ('{prod.get('name')}')")
                    break

        if not is_duplicate and name:
            query_name = name.strip()[:30]
            existing_prod_res = supabase.table("products").select("id, name, brand").ilike("name", f"%{query_name}%").limit(20).execute()
            if existing_prod_res.data:
                norm_target = normalize_text(f"{brand or ''} {name}").lower()
                for prod in existing_prod_res.data:
                    if payload.get("id") and str(prod.get("id")) == str(payload.get("id")):
                        continue
                    norm_cand = normalize_text(f"{prod.get('brand') or ''} {prod.get('name') or ''}").lower()
                    sim = SequenceMatcher(None, norm_target, norm_cand).ratio()
                    if sim >= 0.88 and len(norm_target) >= 5:
                        is_duplicate = True
                        reasons.append(f"Potential duplicate product in catalog ('{prod.get('name')}', {int(sim*100)}% match)")
                        break
    except Exception as dup_err:
        logger.warning("[AutoVerify] Product duplicate check warning: %s", dup_err)

    effective_ingredients = f"{ingredients} {ocr_text}".strip()
    screened_text = f"{name} {brand or ''} {effective_ingredients}".lower()

    # 1. Ingredient & Chemical Additive Screening (Unified with Scanner 4-Stage Matcher)
    for pattern, label in HARAM_INGREDIENT_PATTERNS:
        match = re.search(pattern, screened_text, re.IGNORECASE)
        if match:
            matched_term = match.group(0)
            if not is_ingredient_negated(matched_term, screened_text):
                haram_found.append(f"{label} ('{matched_term}')")

    for pattern, label in DOUBTFUL_INGREDIENT_PATTERNS:
        match = re.search(pattern, screened_text, re.IGNORECASE)
        if match:
            matched_term = match.group(0)
            if not is_ingredient_negated(matched_term, screened_text):
                doubtful_found.append(f"{label} ('{matched_term}')")

    if effective_ingredients:
        try:
            scanner_flags = match_additives_from_text(effective_ingredients)
            for item in scanner_flags:
                st = str(item.get("status") or "").strip().lower()
                disp = f"{item.get('ingredient')} ('{item.get('matched_text')}')"
                if st == "haram":
                    haram_found.append(disp)
                elif st in ("doubtful", "needs review", "needs_review"):
                    doubtful_found.append(disp)
        except Exception as add_err:
            logger.info("[AutoVerify] Additive screening notice: %s", add_err)

    haram_found = list(dict.fromkeys(haram_found))
    doubtful_found = list(dict.fromkeys(doubtful_found))

    # 2. Branching by Classification Tier
    today = datetime.date.today()
    parsed_expiry = parse_date_safe(expiry_str)
    is_expired = False
    hcb_matched = False
    evidence_corroborated_hcb = False
    hcb_name = "Not specified"
    is_invalid_logo = bool(logo_result.get("isInvalidLogo"))
    visual_logo_detected = bool(logo_result.get("logoDetected") and not is_invalid_logo)

    if is_invalid_logo:
        reasons.append("YOLOv8 detected an unaccredited or suspected counterfeit Halal logo on the packaging photo")

    if halal_tier == "halal_certified":
        matched_hcb_code = None
        cert_body_input = (payload.get("certifying_body") or payload.get("source") or "").strip().upper()

        # Check 2A: Corroborate HCB from YOLOv8 visual seal, certificate number, or OCR text
        if visual_logo_detected and not logo_result.get("isAmbiguousHcb"):
            hcb_matched = True
            evidence_corroborated_hcb = True
            hcb_name = logo_result.get("logoBody") or "Verified Visual HCB Seal"
            vis_code = (logo_result.get("visualCandidateCode") or "").strip().upper()
            if vis_code in ACCREDITED_HCB_CODES:
                matched_hcb_code = vis_code

        if not evidence_corroborated_hcb and cert_no:
            upper_cert = cert_no.upper()
            for code in ACCREDITED_HCB_CODES:
                if code in upper_cert:
                    hcb_matched = True
                    evidence_corroborated_hcb = True
                    hcb_name = f"Accredited Body ({code})"
                    matched_hcb_code = code
                    break

        if not evidence_corroborated_hcb and ocr_text:
            upper_ocr = ocr_text.upper()
            for code in ACCREDITED_HCB_CODES:
                if re.search(rf"\b{re.escape(code)}\b", upper_ocr):
                    hcb_matched = True
                    evidence_corroborated_hcb = True
                    hcb_name = f"Accredited Body ({code})"
                    matched_hcb_code = code
                    break

        # Check 2B: User-selected HCB dropdown (claim only unless corroborated by visual logo or cert/OCR)
        if hcb_id:
            try:
                hcb_res = supabase.table("certifying_bodies").select("id, name, code").eq("id", hcb_id).execute()
                if hcb_res.data:
                    hcb_matched = True
                    hcb_name = hcb_res.data[0].get("name", "Accredited HCB")
                    if visual_logo_detected:
                        evidence_corroborated_hcb = True
            except Exception:
                pass

        if not hcb_matched and cert_body_input:
            for code in ACCREDITED_HCB_CODES:
                if code == cert_body_input or code in cert_body_input:
                    matched_hcb_code = code
                    break
            if not matched_hcb_code and any(k in cert_body_input for k in ["MUI", "BPJPH"]):
                matched_hcb_code = "MUI"

            if matched_hcb_code:
                hcb_matched = True
                hcb_name = f"Accredited Body ({matched_hcb_code})"
                if visual_logo_detected:
                    evidence_corroborated_hcb = True
            elif payload.get("certifying_body") and cert_body_input != "OTHER":
                hcb_matched = True
                hcb_name = f"Certifying Body ({payload.get('certifying_body')})"

        if not hcb_id and matched_hcb_code:
            try:
                db_hcb = supabase.table("certifying_bodies").select("id, name, code").ilike("code", matched_hcb_code).execute()
                if db_hcb.data:
                    hcb_id = db_hcb.data[0]["id"]
                    hcb_name = db_hcb.data[0]["name"]
            except Exception:
                pass

        if hcb_matched and evidence_corroborated_hcb:
            score += 35
            audit_notes.append(f"Accredited Halal Certifying Body corroborated by visual seal/OCR: {hcb_name} (+35 pts)")
        elif hcb_matched:
            score += 15
            audit_notes.append(
                f"Certifying body claimed in form ({hcb_name}), but no visual Halal seal or certificate number was detected on the photo (+15 pts)"
            )
            reasons.append("Claimed certifying body was not corroborated by YOLOv8 logo detection or label OCR")
        else:
            reasons.append("No accredited Halal Certifying Body verified")

        # Expiry / Visual Seal Evidence Check (30 pts)
        if parsed_expiry:
            if parsed_expiry >= today:
                score += 30
                audit_notes.append(f"Certificate validity active until {parsed_expiry.isoformat()} (+30 pts)")
            else:
                is_expired = True
                reasons.append(f"Certificate has expired on {parsed_expiry.isoformat()} (-30 pts)")
        elif visual_logo_detected:
            score += 25
            audit_notes.append(
                f"YOLOv8 localized Halal certification seal on packaging ({logo_result.get('logoConfidence')}% confidence) (+25 pts)"
            )
        elif image_url:
            score += 10
            audit_notes.append("Packaging photo attached, but no Halal certification seal was detected by YOLOv8 (+10 pts)")
            reasons.append("No Halal certification seal detected on uploaded product photo")
        else:
            reasons.append("Neither certificate expiry date nor packaging photo provided")

        # Chemical Additive Screening (35 pts)
        if haram_found:
            reasons.append(f"Prohibited (Haram) additives detected: {', '.join(haram_found)}")
        elif not effective_ingredients:
            reasons.append("No ingredient declaration or readable label text provided for additive screening")
        elif doubtful_found and evidence_corroborated_hcb and not is_expired:
            score += 35
            audit_notes.append(
                f"Additive screening: Ingredients ({', '.join(doubtful_found)}) authenticated under corroborated {hcb_name} certification (+35 pts)"
            )
        elif doubtful_found:
            reasons.append(f"Doubtful additives detected without corroborated certification: {', '.join(doubtful_found)}")
        else:
            score += 35
            audit_notes.append("Chemical screening: Zero prohibited (Haram) additives detected across declared ingredients (+35 pts)")

        has_fatal_prod_flaw = (
            is_expired
            or is_invalid_logo
            or is_duplicate
            or bool(haram_found)
            or (not hcb_matched)
            or (bool(doubtful_found) and not evidence_corroborated_hcb)
        )
        if has_fatal_prod_flaw:
            score = 0
            is_auto_approved = False
            final_status = "PENDING_VERIFICATION"
            summary_note = (
                f"FATAL INVARIANT FAILED: Product blocked from auto-approval (Confidence: 0%). "
                f"Issues: {'; '.join(reasons)}"
            )
        elif (
            score >= 80
            and evidence_corroborated_hcb
            and bool(effective_ingredients)
            and (visual_logo_detected or (bool(cert_no) and bool(parsed_expiry and parsed_expiry >= today)))
        ):
            # Governance policy: AI performs pre-screening only; human admin must approve before live publication.
            is_auto_approved = False
            final_status = "PENDING_VERIFICATION"
            summary_note = (
                f"AI PRE-SCREENED (HIGH READINESS, {score}%): Visual seal/OCR corroborated {hcb_name} with zero prohibited additives detected. "
                f"Awaiting human admin approval."
            )
        else:
            is_auto_approved = False
            final_status = "PENDING_VERIFICATION"
            summary_note = (
                f"AI AUDITED & QUEUED: Halal Certified claim scored {score}% audit readiness. "
                f"Claimed HCB: {hcb_name}. Queued for administrative confirmation."
            )

    else:
        # Declared Pork-Free or Vegetarian/Vegan (Self-Declared Community Tier)
        tier_label = "Pork-Free Declared" if halal_tier == "pork_free_declared" else "Vegetarian / Vegan"

        if haram_found or is_invalid_logo:
            score = 0
            is_auto_approved = False
            final_status = "PENDING_VERIFICATION"
            if haram_found:
                reasons.append(f"Prohibited (Haram) ingredient detected: {', '.join(haram_found)}")
            summary_note = (
                f"FATAL INVARIANT FAILED: Prohibited ingredient or invalid seal detected in {tier_label} (Confidence: 0%). "
                f"Issues: {'; '.join(reasons)}"
            )
        elif doubtful_found:
            score = 0
            is_auto_approved = False
            final_status = "PENDING_VERIFICATION"
            reasons.append(
                f"Doubtful ingredient detected ({', '.join(doubtful_found)}): "
                f"Animal gelling agents and unspecified animal derivatives require official Halal certification to confirm non-porcine origin."
            )
            summary_note = (
                f"FATAL INVARIANT FAILED: Doubtful animal derivative detected in {tier_label} ({', '.join(doubtful_found)}). "
                f"Community self-declaration cannot verify animal origin without official Halal certificate."
            )
        else:
            if effective_ingredients:
                score += 40
                audit_notes.append("Chemical screening: Zero prohibited or doubtful ingredients detected (+40 pts)")
            else:
                reasons.append("Full ingredient declaration or clear label photo not provided")

            has_prod_photo = bool(image_url)
            if has_prod_photo:
                score += 40
                audit_notes.append("Packaging photo verified (+40 pts)")
            else:
                reasons.append("Packaging photo not provided (required for community verification)")

            if brand:
                score += 20
                audit_notes.append(f"Brand / maker name provided: {brand} (+20 pts)")

            # Policy: self-declared product tiers are never auto-published.
            # Ingredients and photos are screened, but a human must confirm the
            # declaration before it appears in the public catalog.
            is_auto_approved = False
            final_status = "PENDING_VERIFICATION"
            summary_note = (
                f"AI AUDITED: Community Listed - {tier_label} queued for manual review (Confidence: {score}%). "
                f"Issues: {'; '.join(reasons) if reasons else 'No blocking issues detected — awaiting human confirmation for self-declared tier.'}"
            )

    now_iso = datetime.datetime.now(datetime.timezone.utc).isoformat()

    return {
        "is_auto_approved": is_auto_approved,
        "score": score,
        "status": final_status,
        "halal_tier": halal_tier,
        "verification_tier": halal_tier,
        "verified_at": now_iso if is_auto_approved else None,
        "verified_by": None,
        "certificate_no": cert_no,
        "expiry_date": parsed_expiry.isoformat() if parsed_expiry else expiry_str,
        "certifying_body_id": hcb_id,
        "admin_notes": summary_note,
        "audit_trail": {
            "score": score,
            "halal_tier": halal_tier,
            "submitter_role": submitter_role,
            "hcb_matched": hcb_matched,
            "evidence_corroborated_hcb": evidence_corroborated_hcb,
            "visual_logo_detected": visual_logo_detected,
            "logo_confidence": logo_result.get("logoConfidence", 0.0),
            "logo_body": logo_result.get("logoBody"),
            "is_duplicate": is_duplicate,
            "is_expired": is_expired,
            "haram_additives": haram_found,
            "doubtful_additives": doubtful_found,
            "notes": audit_notes,
            "reasons": reasons,
        },
    }
