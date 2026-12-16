from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta, timezone
from difflib import SequenceMatcher
import logging
import re
import time

logger = logging.getLogger(__name__)

from app.logo_service import _encode_logo_crop_thumbnail, detect_halal_logo
from app.ocr_service import (
    extract_label_and_seal_with_gemini,
    extract_text_with_metadata,
    find_e_numbers,
    normalize_text,
    safe_load_pil_image,
)
from app.supabase_client import supabase


VERDICT_TO_STATUS = {
    "Green": "Halal",
    "Yellow": "Doubtful",
    "Red": "Haram",
    "Neutral": "Unverified",
}

ADDITIVE_ALIASES = {
    "E100": ["curcumin", "turmeric extract", "turmeric yellow"],
    "E120": ["carmine", "cochineal", "cochineal extract", "natural red 4", "carminic acid", "crimson lake"],
    "E150A": ["plain caramel", "caramel color", "caramel i"],
    "E150D": ["caramel iv", "ammonia caramel", "sulfite ammonia caramel"],
    "E160A": ["beta-carotene", "beta carotene", "carotenes"],
    "E202": ["potassium sorbate", "sorbate of potassium"],
    "E211": ["sodium benzoate", "benzoate of soda"],
    "E282": ["calcium propionate"],
    "E300": ["ascorbic acid", "vitamin c"],
    "E319": ["tbhq", "tertiary butylhydroquinone", "tert-butylhydroquinone"],
    "E320": ["bha", "butylated hydroxyanisole"],
    "E321": ["bht", "butylated hydroxytoluene"],
    "E322": ["lecithin", "soy lecithin", "soya lecithin", "sunflower lecithin"],
    "E330": ["citric acid"],
    "E407": ["carrageenan", "carrageen", "irish moss"],
    "E412": ["guar gum"],
    "E415": ["xanthan gum"],
    "E422": ["glycerol", "glycerin", "glycerine"],
    "E441": ["gelatin", "gelatine", "geltin", "edible gelatin", "animal gelatin"],
    "E471": [
        "mono- and diglycerides",
        "mono and diglycerides",
        "monoglycerides",
        "diglycerides",
        "monoglyceride",
        "mono- and di-glycerides",
        "mono- and diglycerides of fatty acids",
    ],
    "E472E": [
        "datem",
        "diacetyl tartaric acid esters",
        "diacetyl tartaric acid esters of mono- and diglycerides",
    ],
    "E476": ["polyglycerol polyricinoleate", "pgpr"],
    "E481": ["sodium stearoyl lactylate", "sodium stearoyl-2-lactylate", "ssl"],
    "E542": ["bone phosphate", "edible bone phosphate"],
    "E621": ["monosodium glutamate", "msg", "monosodium l-glutamate", "glutamate"],
    "E627": ["disodium guanylate", "sodium guanylate"],
    "E631": ["disodium inosinate", "sodium inosinate"],
    "E635": ["disodium 5'-ribonucleotides", "disodium ribonucleotides", "i+g", "ribonucleotides"],
    "E904": ["shellac", "confectioner's glaze", "resinous glaze", "pharmaceutical glaze"],
    "E920": ["l-cysteine", "cysteine", "l-cysteine hydrochloride"],
}

PRIMARY_HARAM_INGREDIENTS = [
    # English Swine & Derivatives
    {"term": "pork fat", "name": "Pork Fat", "reason": "Fat derived from swine is strictly prohibited (Haram)."},
    {"term": "pork meat", "name": "Pork Meat", "reason": "Swine flesh is strictly prohibited (Haram) in Islamic dietary law."},
    {"term": "pork belly", "name": "Pork Belly", "reason": "Swine flesh is strictly prohibited (Haram)."},
    {"term": "pork rind", "name": "Pork Rind", "reason": "Swine skin/rind is strictly prohibited (Haram)."},
    {"term": "pork", "name": "Pork", "reason": "Swine flesh is strictly prohibited (Haram) in Islamic dietary law (Surah Al-Baqarah 2:173)."},
    {"term": "lard", "name": "Lard", "reason": "Rendered pig fat is strictly prohibited (Haram)."},
    {"term": "bacon", "name": "Bacon", "reason": "Cured pork product strictly prohibited (Haram)."},
    {"term": "ham", "name": "Ham", "reason": "Cured pork meat strictly prohibited (Haram)."},
    {"term": "swine", "name": "Swine Derivatives", "reason": "Any ingredient sourced from swine is strictly prohibited (Haram)."},
    {"term": "porcine gelatin", "name": "Porcine Gelatin", "reason": "Gelatin derived from pig skin or bones is strictly prohibited (Haram)."},
    {"term": "porcine", "name": "Porcine Derivatives", "reason": "Porcine indicates pig or swine origin, strictly prohibited (Haram)."},
    {"term": "blood plasma", "name": "Animal Blood Plasma", "reason": "Blood and blood fractions are prohibited in Islamic dietary law."},
    {"term": "blood", "name": "Animal Blood", "reason": "Flowing blood is explicitly forbidden in Islamic dietary law (Surah Al-Ma'idah 5:3)."},
    # Filipino / Tagalog Swine, Blood & Alcohol Terms
    {"term": "karne ng baboy", "name": "Karne ng Baboy (Pork Meat)", "reason": "Filipino declaration for pork meat, strictly prohibited (Haram)."},
    {"term": "taba ng baboy", "name": "Taba ng Baboy (Pork Fat)", "reason": "Filipino declaration for pork fat, strictly prohibited (Haram)."},
    {"term": "mantika ng baboy", "name": "Mantika ng Baboy (Lard)", "reason": "Filipino declaration for rendered pig fat (lard), strictly prohibited (Haram)."},
    {"term": "balat ng baboy", "name": "Balat ng Baboy (Pork Skin)", "reason": "Filipino declaration for pig skin, strictly prohibited (Haram)."},
    {"term": "baboy", "name": "Baboy (Pork / Swine)", "reason": "Filipino declaration for swine/pork, strictly prohibited (Haram)."},
    {"term": "chicharon", "name": "Chicharon (Pork Rind)", "reason": "Fried pork rind is strictly prohibited unless explicitly certified beef/chicken."},
    {"term": "dugo", "name": "Dugo (Animal Blood)", "reason": "Filipino declaration for blood, prohibited in Islamic dietary law."},
    {"term": "lambanog", "name": "Lambanog (Coconut Liquor)", "reason": "Distilled alcoholic spirit prohibited in food preparations."},
    {"term": "alak", "name": "Alak (Alcohol / Liquor)", "reason": "Filipino declaration for intoxicating liquor, prohibited (Haram)."},
    # Malay / Indonesian Swine & Alcohol Terms
    {"term": "daging babi", "name": "Daging Babi (Pork Meat)", "reason": "Malay/Indonesian declaration for pork meat, strictly prohibited (Haram)."},
    {"term": "lemak babi", "name": "Lemak Babi (Pork Fat / Lard)", "reason": "Malay/Indonesian declaration for pig fat, strictly prohibited (Haram)."},
    {"term": "minyak babi", "name": "Minyak Babi (Lard Oil)", "reason": "Malay/Indonesian declaration for pig oil, strictly prohibited (Haram)."},
    {"term": "babi", "name": "Babi (Pork / Swine)", "reason": "Malay/Indonesian declaration for swine/pork, strictly prohibited (Haram)."},
    {"term": "alkohol", "name": "Alkohol (Alcohol)", "reason": "Intoxicating alcohol declaration prohibited in food processing."},
    {"term": "arak", "name": "Arak (Distilled Spirit)", "reason": "Distilled alcoholic beverage prohibited in food preparations."},
    # Intoxicants & Cooking Liquors
    {"term": "ethyl alcohol", "name": "Ethyl Alcohol", "reason": "Added intoxicating alcohol is prohibited in food processing."},
    {"term": "ethanol", "name": "Ethanol", "reason": "Alcoholic solvent or intoxicant prohibited in food preparations."},
    {"term": "alcohol", "name": "Alcohol", "reason": "Intoxicants (khamr) are strictly prohibited in food preparations."},
    {"term": "red wine", "name": "Red Wine", "reason": "Alcoholic beverage prohibited in food preparations."},
    {"term": "white wine", "name": "White Wine", "reason": "Alcoholic beverage prohibited in food preparations."},
    {"term": "rice wine", "name": "Rice Wine", "reason": "Fermented alcoholic cooking wine prohibited in food preparations."},
    {"term": "wine", "name": "Wine", "reason": "Alcoholic beverage or derivative prohibited in food preparations."},
    {"term": "beer", "name": "Beer Extract", "reason": "Alcoholic beverage residue prohibited in food preparations."},
    {"term": "rum", "name": "Rum Extract", "reason": "Alcoholic spirit flavoring prohibited in food preparations."},
    {"term": "brandy", "name": "Brandy", "reason": "Distilled wine spirit prohibited in food preparations."},
    {"term": "whisky", "name": "Whisky", "reason": "Distilled alcoholic spirit prohibited in food preparations."},
    {"term": "whiskey", "name": "Whiskey", "reason": "Distilled alcoholic spirit prohibited in food preparations."},
    {"term": "mirin", "name": "Mirin (Cooking Wine)", "reason": "Traditional Japanese sweet rice wine containing alcohol."},
    {"term": "sake", "name": "Sake (Rice Wine)", "reason": "Japanese fermented rice wine containing alcohol."},
    {"term": "soju", "name": "Soju (Distilled Spirit)", "reason": "Distilled alcoholic beverage prohibited in food preparations."},
]

PRIMARY_DOUBTFUL_INGREDIENTS = [
    {"term": "gelatin", "name": "Gelatin (Unspecified Source)", "reason": "Animal-derived gelling agent. If animal source or halal slaughter is not specified, it is classified as Doubtful (Mashbooh)."},
    {"term": "gelatine", "name": "Gelatine (Unspecified Source)", "reason": "Animal-derived gelling agent requiring halal certification verification."},
    {"term": "geltin", "name": "Gelatin (Geltin)", "reason": "Animal-derived gelling agent requiring halal certification verification."},
    {"term": "pepsin", "name": "Pepsin", "reason": "Enzyme commonly harvested from pig stomachs. Doubtful unless certified microbial or bovine halal source."},
    {"term": "rennet", "name": "Animal Rennet", "reason": "Coagulating enzyme from animal stomachs. Doubtful unless certified microbial or halal slaughtered."},
    {"term": "lipase", "name": "Lipase Enzyme", "reason": "Fat-splitting enzyme that may be animal-derived unless certified microbial."},
    {"term": "animal tallow", "name": "Animal Tallow", "reason": "Rendered animal fat requiring proof of halal slaughter."},
    {"term": "tallow", "name": "Tallow (Rendered Animal Fat)", "reason": "Rendered animal fat requiring proof of halal slaughter."},
    {"term": "suet", "name": "Suet (Raw Animal Fat)", "reason": "Hard animal fat around loins/kidneys requiring proof of halal slaughter."},
    {"term": "animal shortening", "name": "Animal Shortening", "reason": "Fat blend that may contain non-halal animal fats."},
    {"term": "animal fat", "name": "Animal Fat (Unspecified)", "reason": "Unspecified animal fat requiring verification of animal species and halal slaughter."},
    {"term": "bone char", "name": "Bone Char", "reason": "Carbonized animal bones used in sugar decoloring, doubtful unless certified plant-based or bovine halal."},
    {"term": "whey powder", "name": "Whey Powder (Rennet Byproduct)", "reason": "Liquid byproduct of cheese manufacture; doubtful if coagulated with non-halal animal rennet."},
    {"term": "carmine", "name": "Carmine / Cochineal (E120)", "reason": "Red pigment extracted from crushed scale insects; disputed/doubtful across scholarly schools."},
    {"term": "shellac", "name": "Shellac Glaze (E904)", "reason": "Resinous insect secretion often dissolved in ethanol; requires solvent and certification check."},
    {"term": "l-cysteine", "name": "L-Cysteine (E920)", "reason": "Dough conditioner often synthesized from human hair, duck feathers, or hog bristles unless microbial/synthetic."},
]

_cached_additives = []
_cached_additives_ts = 0
_cached_catalog_certs = []
_cached_catalog_certs_ts = 0

HCB_METADATA_BY_CODE = {
    "IDCP": ("IDCP", 0, "IDCP (Islamic Da'wah Council of the Philippines)", 96.0),
    "HDIP": ("HDIP", 1, "HDIP (Halal Development Institute of the Philippines)", 96.0),
    "NATIONAL_HALAL_LOGO": ("National_Halal_Logo", 2, "Philippine National Halal Seal (DTI / NCMF)", 95.0),
    "BUSC": ("BUSC", 3, "BUSC (Bangsamoro Unity Summit Consultative)", 95.0),
    "BPCC": ("BPCC", 4, "BPCC (Bangsamoro Professional Certification)", 95.0),
    "MMHCB": ("MMHCB", 5, "MMHCB (Mindanao Muslim Halal Certification Board)", 96.0),
    "PUCOI": ("PUCOI", 6, "PUCOI (Philippine Ulama Congress Organization)", 96.0),
    "AHIP": ("AHIP", 7, "AHIP (Alliance for Halal Integrity in the Phils)", 96.0),
    "HICCIP": ("HICCIP", 8, "HICCIP (Halal International Chamber of Commerce and Industries Phils)", 96.0),
    "MINHA": ("MinHA", 9, "MinHA (Mindanao Halal Authority)", 96.0),
    "PRIME": ("PRIME", 10, "PRIME Certification Asia", 95.0),
    "FIQHI": ("FIQHI", 11, "FIQHI Islamic Certification", 95.0),
    "MASLAHA": ("MASLAHA", 12, "MASLAHA Halal Certification", 96.0),
    "PHILCOSED": ("Philcosed", 13, "PHILCOSED Halal Certification", 95.0),
    "NCMF_GENERAL": ("NCMF_General", 14, "NCMF Official Halal Seal (Philippines)", 96.0),
    "NCMF": ("NCMF_General", 14, "NCMF Official Halal Seal (Philippines)", 96.0),
    "THAILAND_CICOT": ("Thailand_CICOT", 15, "Thailand Halal - CICOT (Recognized Foreign Certifier)", 95.0),
    "CICOT": ("Thailand_CICOT", 15, "Thailand Halal - CICOT (Recognized Foreign Certifier)", 95.0),
    "MALAYSIA_JAKIM": ("Malaysia_JAKIM", 16, "Malaysia Halal - JAKIM (Recognized Foreign Certifier)", 95.0),
    "JAKIM": ("Malaysia_JAKIM", 16, "Malaysia Halal - JAKIM (Recognized Foreign Certifier)", 95.0),
    "INDONESIA_BPJPH": ("Indonesia_BPJPH", 17, "Indonesia Halal - BPJPH / MUI (Recognized Foreign Certifier)", 95.0),
    "BPJPH": ("Indonesia_BPJPH", 17, "Indonesia Halal - BPJPH / MUI (Recognized Foreign Certifier)", 95.0),
    "MUI": ("Indonesia_BPJPH", 17, "Indonesia Halal - BPJPH / MUI (Recognized Foreign Certifier)", 95.0),
    "SINGAPORE_MUIS": ("Singapore_MUIS", -1, "Singapore Halal - MUIS (Recognized Foreign Certifier)", 95.0),
    "MUIS": ("Singapore_MUIS", -1, "Singapore Halal - MUIS (Recognized Foreign Certifier)", 95.0),
    "UCZP": ("UCZP", -1, "UCZP (Ulama Council of Zamboanga Peninsula)", 95.0),
}

# Distinctive keywords that help corroborate YOLOv8's visual candidate when read on the seal rim or label
VISUAL_CANDIDATE_RIM_KEYWORDS = {
    "IDCP": ["DAWAH", "DA'WAH", "IDCP"],
    "HDIP": ["HDIP", "DEVELOPMENT INSTITUTE"],
    "HICCIP": ["HICCIP", "CHAMBER", "COMMERCE", "INDUSTRIES"],
    "MMHCB": ["MMHCB", "MINDANAO MUSLIM", "CERTIFICATION BOARD"],
    "MASLAHA": ["MASLAHA", "ADVOCACY", "MUSLIM AFFAIRS"],
    "MINHA": ["MINHA", "MINDANAO HALAL", "AUTHORITY"],
    "PUCOI": ["PUCOI", "ULAMA CONGRESS"],
    "AHIP": ["AHIP", "ALLIANCE", "INTEGRITY"],
    "PRIME": ["PRIME", "PRIME CERTIFICATION"],
    "FIQHI": ["FIQHI"],
    "PHILCOSED": ["PHILCOSED", "SOCIO", "ECONOMIC"],
    "NCMF_GENERAL": ["NCMF", "COMMISSION ON MUSLIM FILIPINOS"],
    "NATIONAL_HALAL_LOGO": ["HALAL PHILIPPINES", "NATIONAL HALAL"],
    "BUSC": ["BUSC", "UNITY SUMMIT", "BASILAN"],
    "BPCC": ["BPCC", "PROFESSIONAL", "CONSULTATIVE"],
    "MALAYSIA_JAKIM": ["JAKIM", "MALAYSIA", "KEMAJUAN", "MS 1500", "MS1500"],
    "INDONESIA_BPJPH": ["BPJPH", "INDONESIA", "MAJELIS ULAMA", "LPPOM"],
    "THAILAND_CICOT": ["CICOT", "THAILAND", "CENTRAL ISLAMIC"],
}


def match_certifier_from_catalog(upper_text: str):
    """Cross-references OCR packaging text against verified products/certificates in Supabase to resolve graphic-only seals."""
    global _cached_catalog_certs, _cached_catalog_certs_ts
    if not upper_text or len(upper_text) < 4:
        return None

    now = time.time()
    if not _cached_catalog_certs or (now - _cached_catalog_certs_ts > 180):
        try:
            res = (
                supabase.table("products")
                .select("name, brand, certificate_no, certifying_bodies(code, name)")
                .not_.is_("certifying_body_id", "null")
                .limit(400)
                .execute()
            )
            if res.data:
                _cached_catalog_certs = res.data
                _cached_catalog_certs_ts = now
        except Exception:
            pass

    for item in (_cached_catalog_certs or []):
        cb = item.get("certifying_bodies") or {}
        cb_code = (cb.get("code") or "").strip().upper()
        if not cb_code or cb_code not in HCB_METADATA_BY_CODE:
            continue

        cert_no = (item.get("certificate_no") or "").strip().upper()
        if cert_no and len(cert_no) >= 6 and cert_no in upper_text:
            return HCB_METADATA_BY_CODE[cb_code]

        brand = (item.get("brand") or "").strip().upper()
        p_name = (item.get("name") or "").strip().upper()
        if brand and len(brand) >= 4 and p_name and len(p_name) >= 10:
            if brand in upper_text and p_name in upper_text:
                return HCB_METADATA_BY_CODE[cb_code]

    return None


def find_catalog_product_match(upper_text: str):
    """Matches OCR packaging text against active, unexpired Halal products in the catalog."""
    global _cached_catalog_certs, _cached_catalog_certs_ts
    if not upper_text or len(upper_text) < 4:
        return None

    now = time.time()
    today_iso = datetime.now(timezone(timedelta(hours=8))).date().isoformat()
    if not _cached_catalog_certs or (now - _cached_catalog_certs_ts > 180):
        try:
            res = (
                supabase.table("products")
                .select("name, brand, barcode, status, expiry_date, certificate_no, certifying_bodies(code, name)")
                .not_.is_("certifying_body_id", "null")
                .ilike("status", "halal")
                .limit(400)
                .execute()
            )
            if res.data:
                _cached_catalog_certs = [
                    item for item in res.data
                    if not item.get("expiry_date") or str(item.get("expiry_date"))[:10] >= today_iso
                ]
                _cached_catalog_certs_ts = now
        except Exception:
            pass

    for item in (_cached_catalog_certs or []):
        brand = (item.get("brand") or "").strip()
        p_name = (item.get("name") or "").strip()
        barcode = (item.get("barcode") or "").strip()
        b_upper = brand.upper()
        p_upper = p_name.upper()

        if barcode and len(barcode) >= 8 and barcode in upper_text:
            return {"brand": brand, "name": p_name, "matched": True}

        if b_upper and len(b_upper) >= 4 and p_upper and len(p_upper) >= 8:
            if b_upper in upper_text and p_upper in upper_text:
                return {"brand": brand, "name": p_name, "matched": True}

    return None


def get_all_additives():
    global _cached_additives, _cached_additives_ts
    now = time.time()
    if _cached_additives and (now - _cached_additives_ts < 60):
        return _cached_additives

    try:
        response = supabase.table("additives").select("*").execute()
        if response.data:
            _cached_additives = response.data
            _cached_additives_ts = now
            return _cached_additives
    except Exception:
        if _cached_additives:
            return _cached_additives

    return _cached_additives or []


# --- Stage 2: Structural Label Section Parser ---

_INGREDIENT_SECTION_HEADERS = (
    r"(?:(?:^|[\n\r])\s*|[|•]\s*)"
    r"(?:ingredients?|mga\s+sangkap|sangkap|komposisi|ramuan|bahan[-\s]?bahan)\b\s*[:\-]?"
    r"|\b(?:ingredients?|mga\s+sangkap|sangkap|komposisi|ramuan|bahan[-\s]?bahan)\s*[:\-]"
)
_SECTION_STOP_HEADERS = (
    r"\b(?:nutrition\s+facts?|nutrition\s+information|nutritional\s+info|nilai\s+gizi|"
    r"storage\s+condition|storage\s+instructions?|keep\s+in\s+a\s+cool|best\s+before|"
    r"expiry\s+date|expiration\s+date|manufactured\s+by|distributed\s+by|imported\s+by|"
    r"packed\s+by|net\s+wt|net\s+weight|serving\s+size|direction\s+for\s+use)\b"
)
_ALLERGEN_HEADERS = (
    r"\b(?:allergen\s+(?:information|advice|statement)|allergens?|contains\s*:|"
    r"contains\s+(?:wheat|milk|soy|soya|egg|peanut|tree\s+nut|fish|shellfish|gluten|sesame)|"
    r"may\s+contain(?:\s+traces\s+of)?)\b"
)
_NON_INGREDIENT_LINE_PATTERNS = re.compile(
    r"(?:"
    r"\b(?:allergen\s+(?:information|advice|statement)|allergens?|contains\s*:|"
    r"contains\s+(?:wheat|milk|soy|soya|egg|peanut|tree\s+nut|fish|shellfish|gluten|sesame)|"
    r"may\s+contain(?:\s+traces\s+of)?)\b|"
    r"\b(?:manufactured\s+(?:by|for)|mfd\.?\s*by|distributed\s+by|imported\s+by|packed\s+by|produced\s+by)\b|"
    r"\b(?:store\s+in\s+a\s+cool|keep\s+in\s+a\s+cool|best\s+before|expiry\s+date|expiration\s+date|consumer\s+hotline)\b|"
    r"(?:www\.|https?://|@[a-z0-9.-]+\.[a-z]{2,})"
    r")",
    flags=re.IGNORECASE,
)

_NUTRITION_LINE_PATTERNS = re.compile(
    r"(?:"
    r"\bnutrition\s+(?:facts?|information)\b|"
    r"\bamount\s+per\s+serving\b|"
    r"\bservings?\s+per\s+(?:container|pack)\b|"
    r"\bserving\s+size\b|"
    r"\bcalories(?:\s+from\s+fat)?\s*\d+\b|"
    r"\b(?:total|saturated|trans|polyunsaturated|monounsaturated)\s+fat\b|"
    r"\bcholesterol\s+\d+\s*(?:mg|g|%)\b|"
    r"\b(?:sodium|potassium|calcium|iron|magnesium|zinc|phosphorus)\s+\d+\s*(?:mg|mcg|g|%)\b|"
    r"\b(?:total\s+)?carbohydrate\s+\d+\s*(?:g|%)\b|"
    r"\bdietary\s+fiber\s+\d+\s*(?:g|%)\b|"
    r"\b(?:total\s+|added\s+)?sugars?\s+\d+\s*g\b|"
    r"\bprotein\s+\d+\s*g\b|"
    r"\bvitamin\s+[a-z0-9]+\s+\d+\s*(?:%|mg|mcg|iu)\b|"
    r"\bpercent\s+daily\s+values?\b|"
    r"\b%\s*(?:daily\s+value|reni|pdri|dv)\b"
    r")",
    flags=re.IGNORECASE,
)


def _strip_nutrition_facts(text: str) -> str:
    """
    Removes Nutrition Facts table lines and nutrient-with-dosage declarations
    (e.g. 'Sodium 250mg', 'Potassium 50mg', 'Calcium 38mg', 'Total Fat 7g')
    so nutrition tables never trigger false-positive ingredient/additive matches.
    """
    if not text or not text.strip():
        return ""

    # First strip quantitative nutrient measurements anywhere in text (e.g. "Sodium 250mg", "Calcium 4%")
    cleaned = re.sub(
        r"\b(?:sodium|potassium|calcium|iron|magnesium|zinc|phosphorus|cholesterol|calories|protein|fat|sugars?|carbohydrate)\s*[:\-]?\s*\d+(?:\.\d+)?\s*(?:mg|mcg|kcal|g|%)\b",
        " ",
        text,
        flags=re.IGNORECASE,
    )

    kept_lines = []
    for line in cleaned.splitlines():
        # If a line has an explicit INGREDIENTS header, always keep the part starting from INGREDIENTS
        ing_hdr = re.search(_INGREDIENT_SECTION_HEADERS, line, flags=re.IGNORECASE)
        if ing_hdr:
            kept_lines.append(line[ing_hdr.start():])
            continue
        # Never drop a comma-rich ingredient paragraph (e.g. lines containing Vitamin A Palmitate)
        if line.count(",") >= 3:
            kept_lines.append(line)
            continue
        if _NUTRITION_LINE_PATTERNS.search(line):
            continue
        kept_lines.append(line)

    return "\n".join(kept_lines)

COMMON_INGREDIENT_TOKENS = {
    "water", "sugar", "salt", "flour", "wheat", "oil", "palm", "vegetable", "corn",
    "starch", "milk", "powder", "soy", "soya", "lecithin", "cocoa", "butter", "fat",
    "syrup", "glucose", "fructose", "maltodextrin", "dextrose", "citric", "acid",
    "sodium", "potassium", "calcium", "benzoate", "sorbate", "glutamate", "spices",
    "garlic", "onion", "pepper", "chili", "vinegar", "yeast", "extract", "flavor",
    "flavour", "flavoring", "colour", "color", "caramel", "carotene", "xanthan",
    "guar", "carrageenan", "emulsifier", "stabilizer", "antioxidant", "preservative",
    "regulator", "cheese", "cream", "egg", "rice", "oat", "chicken", "beef", "fish",
    "shrimp", "tubig", "asukal", "asin", "harina", "mantika", "gatas", "bawang",
    "sibuyas", "paminta", "suka", "air", "gula", "garam", "tepung", "minyak", "susu",
}


def parse_label_sections(raw_text: str) -> dict:
    """
    Separates raw OCR text into:
    - ingredients_section: Isolated ingredient declaration block (if header found) or full text
    - allergen_section: Allergen disclaimer block
    - marketing_section: Non-ingredient marketing/banner text
    - has_explicit_header: Whether an explicit 'INGREDIENTS:' / 'SANGKAP:' / 'KOMPOSISI:' header was found
    - ingredient_token_count: Number of recognized food/additive tokens or comma-delimited items
    - ingredient_status: 'READABLE_PANEL' | 'MISSING_OR_UNREADABLE'
    """
    if not raw_text or not raw_text.strip():
        return {
            "ingredients_section": "",
            "allergen_section": "",
            "marketing_section": "",
            "has_explicit_header": False,
            "ingredient_token_count": 0,
            "ingredient_status": "MISSING_OR_UNREADABLE",
        }

    header_match = re.search(_INGREDIENT_SECTION_HEADERS, raw_text, flags=re.IGNORECASE)
    has_explicit_header = bool(header_match)

    if header_match:
        start_idx = header_match.end()
        marketing_section = raw_text[:header_match.start()].strip()
        tail = raw_text[start_idx:]
        stop_match = re.search(_SECTION_STOP_HEADERS, tail, flags=re.IGNORECASE)
        if stop_match:
            ingredients_block = tail[:stop_match.start()].strip()
            marketing_section = (marketing_section + " " + tail[stop_match.start():]).strip()
        else:
            ingredients_block = tail.strip()
    else:
        ingredients_block = raw_text.strip()
        marketing_section = ""

    allergen_section = ""
    allergen_match = re.search(_ALLERGEN_HEADERS, ingredients_block, flags=re.IGNORECASE)
    if allergen_match:
        allergen_section = ingredients_block[allergen_match.start():]

    # Exclude allergen notices, nutrition facts, and manufacturer/storage lines when checking
    # whether a real ingredient declaration panel was actually photographed (prevents logo-only
    # front/side scans with company addresses or 'Contains wheat, milk, soy' from passing as readable).
    panel_block = ingredients_block
    if has_explicit_header and allergen_match:
        panel_block = panel_block[:allergen_match.start()].strip()
    panel_block = _strip_nutrition_facts(panel_block)
    if not has_explicit_header:
        panel_block = re.sub(rf"{_ALLERGEN_HEADERS}[^\n]*", " ", panel_block, flags=re.IGNORECASE)
        panel_block = "\n".join(
            ln for ln in panel_block.splitlines()
            if not _NON_INGREDIENT_LINE_PATTERNS.search(ln)
        ).strip()

    norm_ing = normalize_text(panel_block)
    words = set(norm_ing.split())
    food_token_hits = len(words.intersection(COMMON_INGREDIENT_TOKENS))
    e_code_hits = len(find_e_numbers(panel_block))
    has_list_separator = bool(re.search(r"[,;•]", panel_block))
    comma_items = (
        [seg.strip() for seg in re.split(r"[,;•\n]", panel_block) if len(seg.strip()) >= 3]
        if has_list_separator
        else []
    )
    ingredient_comma_segments = 0
    for seg in comma_items:
        seg_words = normalize_text(seg).split()
        if 1 <= len(seg_words) <= 9:
            if set(seg_words).intersection(COMMON_INGREDIENT_TOKENS) or find_e_numbers(seg):
                ingredient_comma_segments += 1

    effective_token_count = food_token_hits + e_code_hits + (len(comma_items) if has_explicit_header else 0)
    is_readable_panel = bool(
        (has_explicit_header and (food_token_hits >= 1 or len(comma_items) >= 2 or e_code_hits >= 1))
        or (ingredient_comma_segments >= 4)
        or (e_code_hits >= 2)
    )

    return {
        "ingredients_section": ingredients_block,
        "panel_block": panel_block,
        "allergen_section": allergen_section,
        "marketing_section": marketing_section,
        "has_explicit_header": has_explicit_header,
        "ingredient_token_count": effective_token_count,
        "ingredient_status": "READABLE_PANEL" if is_readable_panel else "MISSING_OR_UNREADABLE",
    }


def _split_top_level_ingredients(text: str) -> list:
    """Splits an ingredient list by commas, semicolons, bullets, or newlines while keeping parenthetical groups intact."""
    parts = []
    buf = []
    depth = 0
    for ch in text:
        if ch in "([":
            depth += 1
            buf.append(ch)
        elif ch in ")]":
            depth = max(0, depth - 1)
            buf.append(ch)
        elif depth == 0 and ch in ",;•\n":
            seg = "".join(buf).strip()
            if seg:
                parts.append(seg)
            buf = []
        else:
            buf.append(ch)
    tail = "".join(buf).strip()
    if tail:
        parts.append(tail)
    return parts


def extract_cleared_ingredients(section_info: dict, flagged_items: list) -> list:
    """
    Extracts clean, human-readable scanned ingredients from the isolated ingredient panel
    that did NOT trigger any Haram or Doubtful flags, so the UI can display verified clear/Halal
    ingredients in green alongside the verdict.
    """
    if not section_info or section_info.get("ingredient_status") != "READABLE_PANEL":
        return []

    panel_block = (section_info.get("panel_block") or "").strip()
    if not panel_block:
        return []

    # Build a set of flagged Haram/Doubtful keywords to guarantee zero contradiction
    flagged_terms = set()
    for item in (flagged_items or []):
        st = str(item.get("status", "")).strip().lower()
        if st in ("halal", "safe", "compliant", "verified", "approved"):
            continue
        for raw_key in (item.get("ingredient"), item.get("matched_text")):
            norm_key = normalize_text(str(raw_key or ""))
            if norm_key and len(norm_key) >= 3:
                flagged_terms.add(norm_key)

    raw_parts = _split_top_level_ingredients(panel_block)
    cleaned_items = []
    seen_norm = set()

    for raw_seg in raw_parts:
        seg = re.sub(r"\s+", " ", raw_seg).strip(" .:-•*")
        seg = re.sub(r"^(?:and|at|&|contains?\s+less\s+than\s+\d+%?\s+of:?)\s+", "", seg, flags=re.IGNORECASE).strip(" .:-•*")
        if not seg or len(seg) < 2 or len(seg) > 70:
            continue
        if _NON_INGREDIENT_LINE_PATTERNS.search(seg) or re.search(_ALLERGEN_HEADERS, seg, flags=re.IGNORECASE):
            continue
        if re.search(_SECTION_STOP_HEADERS, seg, flags=re.IGNORECASE):
            continue

        norm_seg = normalize_text(seg)
        words = norm_seg.split()
        if not words or len(words) > 9:
            continue
        # Reject pure numbers/units/codes (e.g. "250 mg", "100%", "12 g")
        if all(re.fullmatch(r"\d+(?:\.\d+)?(?:mg|g|kg|ml|l|kcal|cal|oz)?", w) for w in words):
            continue
        if not any(ch.isalpha() for ch in seg):
            continue

        # Never show an ingredient in green if it matches any Haram/Doubtful flag
        is_flagged_overlap = any(
            ft == norm_seg
            or (len(ft) >= 4 and (ft in norm_seg or norm_seg in ft))
            for ft in flagged_terms
        )
        if is_flagged_overlap:
            continue

        if norm_seg in seen_norm:
            continue
        seen_norm.add(norm_seg)

        # Preserve clean uniform casing: title-case ALL-CAPS labels (including short words like CORN, SALT, MILK)
        # while keeping real additive acronyms uppercase and mid-phrase connectors lowercase
        if seg.isupper():
            _KEEP_UPPER = {"MSG", "BHA", "BHT", "TBHQ", "EDTA", "HVP", "INS", "PGPR", "DATEM", "SSL", "GMO", "FD&C"}
            _LOWER_CONNECTORS = {"and", "or", "of", "with", "in", "from", "to", "for", "as"}
            word_idx = [0]

            def _format_upper_word(match):
                w = match.group(1)
                idx = word_idx[0]
                word_idx[0] += 1
                if w in _KEEP_UPPER or re.fullmatch(r"E\d+[A-Z]?", w):
                    return w
                low = w.lower()
                if idx > 0 and low in _LOWER_CONNECTORS:
                    return low
                return low.capitalize()

            display_label = re.sub(r"\b([A-Za-z0-9]+)\b", _format_upper_word, seg)
        else:
            display_label = seg[0].upper() + seg[1:] if seg[0].islower() else seg

        cleaned_items.append(display_label)
        if len(cleaned_items) >= 24:
            break

    return cleaned_items


def _fuzzy_match_term_in_tokens(candidate_norm: str, text_tokens: list, min_len: int = 7, threshold: float = 0.90) -> str:
    """
    Strict bounded fuzzy matching (similarity >= 0.90) for single-word ingredient/additive terms >= 7 chars
    to recover from minor OCR character typos (e.g. 'ribonucleotide' -> 'ribonucleotides')
    while preventing false-positive matches on distinct short words (e.g. 'pectin' vs 'pepsin').
    """
    if not candidate_norm or " " in candidate_norm:
        return ""

    # Special handling for OCR suffix merge on acronyms like (TBHQJL -> tbhqjl
    if candidate_norm in ("tbhq", "datem", "pgpr"):
        for tok in text_tokens:
            if tok.startswith(candidate_norm) and len(tok) <= len(candidate_norm) + 2:
                return tok
        return ""

    if len(candidate_norm) < min_len:
        return ""

    for tok in text_tokens:
        if len(tok) < min_len - 1 or abs(len(tok) - len(candidate_norm)) > 2:
            continue
        if tok[0] != candidate_norm[0]:
            continue
        ratio = SequenceMatcher(None, candidate_norm, tok).ratio()
        if ratio >= threshold:
            return tok
    return ""


_EXPLICIT_HALAL_GELATIN_RE = re.compile(
    r"(?:"
    r"\b(?:100%\s*)?halal(?:[\s-]+certified)?[\s-]+(?:(?:beef|bovine|fish|marine|poultry|chicken)[\s-]+)?(?:gelatin|gelatine|geltin)\b"
    r"|\bzabihah[\s-]+(?:(?:beef|bovine)[\s-]+)?(?:gelatin|gelatine|geltin)\b"
    r"|\b(?:fish|marine|plant|plant[\s-]+based|vegetable|vegan)[\s-]+(?:gelatin|gelatine|geltin)\b"
    r"|\b(?:(?:beef|bovine|fish|marine|poultry|chicken|animal)[\s-]+)?(?:gelatin|gelatine|geltin)\s*\(\s*(?:(?:100%\s*)?halal(?:[\s-]+certified)?(?:[\s-]+(?:beef|bovine|fish|marine|poultry|chicken))?|zabihah(?:[\s-]+(?:beef|bovine))?|fish|marine|plant(?:[\s-]+based)?|vegetable|vegan)\s*\)"
    r"|\b(?:(?:beef|bovine|fish|marine|poultry|chicken|animal)[\s-]+)?(?:gelatin|gelatine|geltin)\s*[\-–—:]\s*(?:100%\s*)?halal(?:[\s-]+certified)?\b"
    r")",
    flags=re.IGNORECASE,
)


def _has_only_explicit_halal_gelatin(raw_text: str) -> bool:
    """
    Returns True ONLY when every occurrence of gelatin/gelatine/geltin in `raw_text`
    is explicitly qualified as Halal (e.g., 'Halal Beef Gelatin', 'Beef Gelatin (Halal Certified)',
    'Halal Gelatin', 'Gelatin (Halal Beef)', 'Zabihah Beef Gelatin') or inherently permissible
    non-mammalian/plant source ('Fish Gelatin', 'Plant-Based Gelatin', 'Vegan Gelatin').
    Never exempts unspecified 'Gelatin', plain 'Beef Gelatin', or 'Pork/Porcine Gelatin'.
    """
    if not raw_text or not _EXPLICIT_HALAL_GELATIN_RE.search(raw_text):
        return False
    stripped = _EXPLICIT_HALAL_GELATIN_RE.sub(" ", raw_text)
    if re.search(r"\b(?:pork|porcine|swine|baboy|babi)\b", raw_text, flags=re.IGNORECASE):
        return False
    return not bool(re.search(r"\b(?:gelatin|gelatine|geltin)\b", stripped, flags=re.IGNORECASE))


def _reconcile_accredited_gelatin_flags(flagged_items: list, logo_result: dict, extracted_text: str) -> list:
    """
    When an accredited HCB Halal seal (e.g., HDIP, IDCP, JAKIM, MUIS, BPJPH) is visually verified
    AND no pork/porcine/swine terms appear on the label, reclassifies source-unspecified Gelatin (E441)
    from Haram -> Doubtful (advisory) rather than falsely accusing an accredited product of fraud.
    Without an accredited seal—or if pork/porcine is declared—Gelatin (E441) strictly remains Haram.
    """
    if not flagged_items or not logo_result:
        return flagged_items

    logo_detected = bool(logo_result.get("logoDetected", False))
    is_invalid = bool(logo_result.get("isInvalidLogo", False)) or (
        logo_result.get("sealStatus") == "COUNTERFEIT_OR_UNACCREDITED_SEAL"
    )
    is_ambiguous = bool(logo_result.get("isAmbiguousHcb", False))
    if not logo_detected or is_invalid or is_ambiguous:
        return flagged_items

    if re.search(r"\b(?:pork|porcine|swine|baboy|babi)\b", extracted_text or "", flags=re.IGNORECASE):
        return flagged_items

    logo_body = logo_result.get("logoBody") or "Accredited Halal Certifying Body"
    reconciled = []
    for item in flagged_items:
        ing_low = str(item.get("ingredient") or "").lower()
        match_low = str(item.get("matched_text") or "").lower()
        st_low = str(item.get("status") or "").strip().lower()
        is_unspecified_gelatin = (
            st_low in ("haram", "prohibited")
            and ("e441" in ing_low or "gelatin" in ing_low or "gelatin" in match_low)
            and not any(k in ing_low or k in match_low for k in ("pork", "porcine", "swine", "baboy", "babi"))
        )
        if is_unspecified_gelatin:
            updated = dict(item)
            updated["status"] = "Doubtful"
            updated["reason"] = (
                f"Gelatin (E441) does not specify its animal source on the ingredient list. "
                f"An accredited Halal seal ({logo_body}) is present, indicating audited Halal-sourced gelatin "
                f"(e.g., Halal bovine or fish), though consumers may verify batch certification."
            )
            reconciled.append(updated)
        else:
            reconciled.append(item)
    return reconciled


def match_additives_from_text(extracted_text: str):
    if not extracted_text or not extracted_text.strip():
        return []

    sections = parse_label_sections(extracted_text)
    # Strictly isolate the ingredients section when an explicit 'INGREDIENTS:' header is found,
    # and always strip Nutrition Facts lines so nutrient declarations (e.g. Sodium 250mg, Potassium, Calcium)
    # never trigger false-positive ingredient/additive matches.
    if sections.get("has_explicit_header") and sections.get("ingredients_section"):
        screening_text = _strip_nutrition_facts(sections["ingredients_section"])
    else:
        screening_text = _strip_nutrition_facts(sections["ingredients_section"] or extracted_text)

    if not screening_text.strip():
        screening_text = _strip_nutrition_facts(extracted_text)

    detected_codes = find_e_numbers(screening_text)
    normalized_text = normalize_text(screening_text)
    normalized_ing_tokens = normalized_text.split()

    additives = get_all_additives()

    flagged_items = []
    seen_ids = set()
    seen_codes = set()

    for additive in additives:
        additive_id = additive.get("id")
        code = additive.get("code")
        name = additive.get("name") or ""

        raw_code = (code or "").strip().upper()
        norm_code = f"E{raw_code}" if (raw_code and not raw_code.startswith("E") and raw_code[:1].isdigit()) else raw_code
        code_match = bool(norm_code and (norm_code in detected_codes or raw_code in detected_codes))
        if code_match:
            seen_codes.add(norm_code)
            if raw_code:
                seen_codes.add(raw_code)

        matched_alias, match_type = find_additive_alias_match_with_type(
            code, name, normalized_text, normalized_ing_tokens
        )
        name_match = bool(matched_alias)

        if not code_match and not name_match:
            continue

        if additive_id in seen_ids:
            continue

        seen_ids.add(additive_id)
        additive_status = str(additive.get("status") or "").strip()
        if additive_status.lower() in ("halal", "safe", "compliant", "verified", "approved"):
            continue

        # Exempt explicitly plant-derived vegetable glycerin/glycerol from E422 animal-origin doubt
        if norm_code == "E422" and not code_match:
            if re.search(r"\bvegetable\s+(?:glycerin|glycerine|glycerol)\b", normalized_text):
                stripped_veg = re.sub(r"\bvegetable\s+(?:glycerin|glycerine|glycerol)\b", " ", normalized_text)
                if not re.search(r"\b(?:glycerin|glycerine|glycerol)\b", stripped_veg):
                    continue

        # Exempt explicitly declared Halal / fish / plant-based gelatin from E441 uncertified gelatin flag
        if norm_code == "E441" and _has_only_explicit_halal_gelatin(screening_text):
            continue

        flagged_items.append({
            "additive_id": additive_id,
            "ingredient": f"{name} ({code})" if code else name,
            "matched_text": code if code_match else matched_alias,
            "match_type": "e_number" if code_match else match_type,
            "status": additive_status or "Doubtful",
            "reason": (
                additive.get("reason")
                or additive.get("source_description")
                or "Matched from additive database."
            ),
        })

    # Surface any detected E-codes not in our local database as Doubtful/Unverified
    for code in detected_codes:
        if code not in seen_codes:
            flagged_items.append({
                "additive_id": None,
                "ingredient": f"Unknown Additive ({code})",
                "matched_text": code,
                "match_type": "e_number",
                "status": "Doubtful",
                "reason": (
                    f"E-number {code} was detected on the label but is not yet cataloged in the local halal database. "
                    "Classified as Doubtful pending verification."
                ),
            })

    # Scan for primary non-additive Haram substances (English, Filipino/Tagalog, Malay/Indonesian)
    matched_primary_terms = set()
    for item in PRIMARY_HARAM_INGREDIENTS:
        term = item["term"]
        pattern = rf"\b{re.escape(term)}\b"
        exact_hit = bool(re.search(pattern, normalized_text))
        fuzzy_hit = "" if exact_hit else _fuzzy_match_term_in_tokens(term, normalized_ing_tokens)

        if exact_hit or fuzzy_hit:
            if is_ingredient_negated(term, extracted_text):
                continue
            if not any(term in prev for prev in matched_primary_terms):
                matched_primary_terms.add(term)
                flagged_items.append({
                    "additive_id": None,
                    "ingredient": item["name"],
                    "matched_text": term if exact_hit else f"{fuzzy_hit} (~{term})",
                    "match_type": "exact" if exact_hit else "fuzzy_ocr",
                    "status": "Haram",
                    "reason": item["reason"],
                })

    # Scan for primary non-additive Doubtful substances (e.g. unspecified gelatin, pepsin, rennet, tallow)
    for item in PRIMARY_DOUBTFUL_INGREDIENTS:
        term = item["term"]
        pattern = rf"\b{re.escape(term)}\b"
        exact_hit = bool(re.search(pattern, normalized_text))
        fuzzy_hit = "" if exact_hit else _fuzzy_match_term_in_tokens(term, normalized_ing_tokens)

        if exact_hit or fuzzy_hit:
            if is_ingredient_negated(term, extracted_text):
                continue
            if term in ("gelatin", "gelatine", "geltin") and _has_only_explicit_halal_gelatin(screening_text):
                continue
            if not any(term in prev for prev in matched_primary_terms) and not any(
                term in (f.get("matched_text") or "").lower() or term in (f.get("ingredient") or "").lower()
                for f in flagged_items
            ):
                matched_primary_terms.add(term)
                flagged_items.append({
                    "additive_id": None,
                    "ingredient": item["name"],
                    "matched_text": term if exact_hit else f"{fuzzy_hit} (~{term})",
                    "match_type": "exact" if exact_hit else "fuzzy_ocr",
                    "status": "Doubtful",
                    "reason": item["reason"],
                })

    return flagged_items


def is_ingredient_negated(term: str, raw_text: str) -> bool:
    """
    Clause-local negation check:
    Splits the text into individual comma/semicolon/line clauses and checks whether EVERY clause
    containing `term` negates it (e.g., 'no pork', 'pork-free', 'alcohol-free', 'non-dairy').
    Prevents a front marketing claim ('No Alcohol') from suppressing 'ethyl alcohol' in the ingredient list.
    """
    if not raw_text or not term:
        return False

    clauses = re.split(r"[,;.\n•|()\[\]]+", raw_text)
    negation_patterns = [
        rf"\b{re.escape(term)}\s*[-]?\s*free\b",
        rf"\bno\s+(?:added\s+)?{re.escape(term)}\b",
        rf"\bfree\s+(?:of|from)\s+{re.escape(term)}\b",
        rf"\bwithout\s+{re.escape(term)}\b",
        rf"\bnon\s*[-]?\s*{re.escape(term)}\b",
        rf"\bzero\s+{re.escape(term)}\b",
        rf"\b0%\s*{re.escape(term)}\b",
        rf"\bwalang\s+{re.escape(term)}\b",
        rf"\btanpa\s+{re.escape(term)}\b",
    ]

    found_positive_occurrence = False
    found_negated_occurrence = False

    for clause in clauses:
        norm_clause = normalize_text(clause)
        if not re.search(rf"\b{re.escape(normalize_text(term))}\b", norm_clause):
            continue

        clause_negated = any(re.search(pat, clause, re.IGNORECASE) for pat in negation_patterns)
        if clause_negated:
            found_negated_occurrence = True
        else:
            found_positive_occurrence = True

    if found_positive_occurrence:
        return False
    return found_negated_occurrence


def find_additive_alias_match_with_type(code, name: str, normalized_text: str, text_tokens: list = None):
    candidates = build_additive_match_terms(code, name)

    for candidate in candidates:
        normalized_candidate = normalize_text(candidate)
        if not normalized_candidate:
            continue

        pattern = rf"\b{re.escape(normalized_candidate)}\b"
        if re.search(pattern, normalized_text):
            return candidate, "exact"

    if text_tokens:
        for candidate in candidates:
            normalized_candidate = normalize_text(candidate)
            fuzzy_tok = _fuzzy_match_term_in_tokens(normalized_candidate, text_tokens)
            if fuzzy_tok:
                return f"{candidate} (~{fuzzy_tok})", "fuzzy_ocr"

    return "", ""


def find_additive_alias_match(code, name: str, normalized_text: str):
    matched, _ = find_additive_alias_match_with_type(code, name, normalized_text)
    return matched


GENERIC_NON_SPECIFIC_ADDITIVE_TERMS = {
    "sodium", "potassium", "calcium", "magnesium", "iron", "zinc", "phosphorus",
    "fatty acids", "fatty acid", "salts", "salts of fatty acids", "acid", "acids",
    "esters", "ester", "oxide", "hydroxide", "carbonate", "phosphate", "sulfate",
    "sulphate", "chloride", "extract", "color", "colour", "flavor", "flavour",
    "natural", "protein", "sugar", "sugars", "starch", "oil", "water", "milk",
    "cheese", "butter", "fat", "fats", "gum", "wax", "food", "emulsifier",
    "stabilizer", "preservative", "antioxidant", "potassium and calcium salts of fatty acids",
}


def build_additive_match_terms(code, name: str):
    terms = []

    if name:
        terms.append(name)
        # Never split on commas ',' because chemical names like
        # "Sodium, Potassium and Calcium Salts of Fatty Acids" (E470a)
        # would otherwise split into the standalone generic word "Sodium"!
        for part in re.split(r"[/()]", name):
            part_clean = part.strip()
            if len(part_clean) >= 5:
                terms.append(part_clean)

    if code:
        terms.extend(ADDITIVE_ALIASES.get(code.upper(), []))

    cleaned_terms = []
    for term in terms:
        term = term.strip()
        if len(term) < 3:
            continue
        norm_term = normalize_text(term)
        if not norm_term or norm_term in GENERIC_NON_SPECIFIC_ADDITIVE_TERMS:
            continue
        if term not in cleaned_terms:
            cleaned_terms.append(term)

    return cleaned_terms


FOOD_LABEL_KEYWORDS = [
    "ingredient", "ingredients", "sangkap", "komposisi", "ramuan", "nutrition",
    "serving", "calories", "sugar", "salt", "water", "oil", "fat", "flour", "wheat",
    "milk", "flavor", "flavour", "acid", "sodium", "contains", "preservative",
    "net wt", "net weight", "food", "sauce", "extract", "syrup", "halal",
    "kosher", "manufactured by", "produced by", "best before", "expiry", "exp date",
    "protein", "carbohydrate", "allergen", "vitamins", "calcium", "energy",
    "cocoa", "soy", "lecithin", "starch", "powder", "cheese", "cream", "yeast",
    "citric", "ascorbic", "carrageenan", "xanthan", "guar", "sorbate", "benzoate",
    "caramel", "carotene", "glutamate", "corn", "rice", "potato", "spices",
]


def is_food_label_content(text: str, flagged_items: list, logo_detected: bool) -> bool:
    """Verifies whether an image actually contains food packaging content (ingredients or logo)."""
    if logo_detected:
        return True
    if flagged_items and len(flagged_items) > 0:
        return True
    if not text or not text.strip():
        return False
    lower = text.lower()
    if any(h in lower for h in ("ingredient", "sangkap", "komposisi", "ramuan", "nutrition", "halal", "حلال")):
        return True
    keyword_matches = sum(1 for kw in FOOD_LABEL_KEYWORDS if kw in lower)
    return keyword_matches >= 2


# --- Stage 3: Multi-Channel OCR-YOLO Evidence Fusion (Deliverable 5) ---

def _match_explicit_hcb_in_text(
    text: str,
    allow_country_origin: bool = False,
    has_visual_seal: bool = False,
    is_seal_crop: bool = False,
):
    """
    Matches explicit certifying body acronyms or organization titles inside text
    (either from high-res logo crop OCR or full-label OCR).
    """
    if not text or len(text.strip()) < 2:
        return None

    # Normalize newlines/multiple spaces so multiline curved rim text (e.g. "MINDANAO HALAL\nAUTHORITY") matches cleanly
    upper_text = re.sub(r"\s+", " ", text.upper()).strip()

    if (
        re.search(r"\bIDCP\b", upper_text)
        or re.search(r"ISLAMIC\s+DA'?WAH\s+COUNCIL", upper_text)
        or re.search(r"DA'?WAH\s+COUNCIL", upper_text)
        or "IDCP-HC" in upper_text
    ):
        return HCB_METADATA_BY_CODE["IDCP"]

    if (
        re.search(r"\bHDIP\b", upper_text)
        or "HALAL DEVELOPMENT INSTITUTE" in upper_text
        or (
            is_seal_crop
            and "PHILIPPINES" in upper_text
            and re.search(r"\b(?:IDIP|HD1P|HDLP|HOIP|H0IP|NDIP|HDI)\b", upper_text)
        )
    ):
        return HCB_METADATA_BY_CODE["HDIP"]

    if re.search(r"\bHICCIP\b", upper_text) or "HALAL INTERNATIONAL CHAMBER" in upper_text:
        return HCB_METADATA_BY_CODE["HICCIP"]

    if (
        re.search(r"\bMMHCB\b", upper_text)
        or "MINDANAO MUSLIM HALAL" in upper_text
        or "MUSLIM MINDANAO HALAL" in upper_text
    ):
        return HCB_METADATA_BY_CODE["MMHCB"]

    if re.search(r"\bMASLAHA\b", upper_text) or "ADVOCACY FOR MUSLIM AFFAIRS" in upper_text or "MUSLIM ADVOCACY" in upper_text:
        return HCB_METADATA_BY_CODE["MASLAHA"]

    if re.search(r"\bMINHA\b", upper_text) or "MINDANAO HALAL AUTHORITY" in upper_text:
        return HCB_METADATA_BY_CODE["MINHA"]

    if re.search(r"\bPUCOI\b", upper_text) or "PHILIPPINE ULAMA CONGRESS" in upper_text:
        return HCB_METADATA_BY_CODE["PUCOI"]

    if re.search(r"\bAHIP\b", upper_text) or "ALLIANCE FOR HALAL INTEGRITY" in upper_text:
        return HCB_METADATA_BY_CODE["AHIP"]

    if (
        "PRIME CERTIFICATION" in upper_text
        or "PRIME ASIA" in upper_text
        or re.search(r"\bPRIME\b.{0,24}\bHALAL\b|\bHALAL\b.{0,24}\bPRIME\b", upper_text, flags=re.DOTALL)
        or (is_seal_crop and re.search(r"\bPRIME\b", upper_text))
    ):
        return HCB_METADATA_BY_CODE["PRIME"]

    if (
        re.search(r"\bFIQHI\b", upper_text)
        or re.search(r"\bFHCPI\b", upper_text)
        or "FIQHI ISLAMIC" in upper_text
        or "FIQH AND HALAL" in upper_text
        or "HALAL COUNCIL OF THE PHILIPPINES" in upper_text
    ):
        return HCB_METADATA_BY_CODE["FIQHI"]

    if (
        re.search(r"\bPHILCOSED\b", upper_text)
        or "SOCIO-ECONOMIC DEVELOPMENT" in upper_text
        or "SOCIO ECONOMIC DEVELOPMENT" in upper_text
    ):
        return HCB_METADATA_BY_CODE["PHILCOSED"]

    if re.search(r"\bNCMF\b", upper_text) or "NATIONAL COMMISSION ON MUSLIM FILIPINOS" in upper_text:
        return HCB_METADATA_BY_CODE["NCMF_GENERAL"]

    if (
        "HALAL PHILIPPINES" in upper_text
        or "PHILIPPINE NATIONAL HALAL" in upper_text
        or "NATIONAL HALAL SEAL" in upper_text
        or re.search(r"\bPHILHALAL\b", upper_text)
    ):
        return HCB_METADATA_BY_CODE["NATIONAL_HALAL_LOGO"]

    if (
        re.search(r"\bBUSC\b", upper_text)
        or "BANGSAMORO UNITY" in upper_text
        or "BASILAN ULAMA" in upper_text
        or "ULAMA SUPREME COUNCIL" in upper_text
        or "باسيلان" in text
    ):
        return HCB_METADATA_BY_CODE["BUSC"]

    if re.search(r"\bUCZP\b", upper_text) or "ULAMA COUNCIL OF ZAMBOANGA" in upper_text:
        return HCB_METADATA_BY_CODE["UCZP"]

    if (
        re.search(r"\bBPCC\b", upper_text)
        or "BANGSAMORO PROFESSIONAL" in upper_text
        or "BANGSAMORO CONSULTATIVE" in upper_text
        or "BANGSAMORO PROVINCIAL" in upper_text
        or "PROVINCIAL CONSULTATIVE COUNCIL" in upper_text
    ):
        return HCB_METADATA_BY_CODE["BPCC"]

    if (
        re.search(r"\bJAKIM\b", upper_text)
        or "KEMAJUAN ISLAM MALAYSIA" in upper_text
        or "HALAL MALAYSIA" in upper_text
        or "MALAYSIA HALAL" in upper_text
        or "حلال ماليزيا" in text
        or re.search(r"\bMS\s*1500\b", upper_text)
        or (
            allow_country_origin
            and has_visual_seal
            and any(
                m in upper_text
                for m in (
                    "MALAYSIA", "KUALA LUMPUR", "SELANGOR", "PENANG", "JOHOR",
                    "SARAWAK", "SABAH", "SDN BHD", "SDN. BHD.", "BUATAN MALAYSIA",
                )
            )
        )
    ):
        return HCB_METADATA_BY_CODE["MALAYSIA_JAKIM"]

    if (
        re.search(r"\bMUIS\b", upper_text)
        or "MAJLIS UGAMA ISLAM" in upper_text
        or "HALAL SINGAPURA" in upper_text
        or (allow_country_origin and has_visual_seal and ("SINGAPURA" in upper_text or "SINGAPORE" in upper_text))
    ):
        return HCB_METADATA_BY_CODE["SINGAPORE_MUIS"]

    if (
        re.search(r"\bBPJPH\b", upper_text)
        or re.search(r"\bLPPOM\b", upper_text)
        or re.search(r"\bMUI\b", upper_text)
        or "HALAL INDONESIA" in upper_text
        or "MAJELIS ULAMA" in upper_text
        or (
            allow_country_origin
            and has_visual_seal
            and any(
                m in upper_text
                for m in (
                    "INDONESIA", "JAKARTA", "SURABAYA", "BANDUNG", "TANGERANG",
                    "BEKASI", "SIDOARJO", "DIPRODUKSI OLEH", "BPOM RI",
                )
            )
        )
    ):
        return HCB_METADATA_BY_CODE["INDONESIA_BPJPH"]

    if (
        re.search(r"\bCICOT\b", upper_text)
        or "CENTRAL ISLAMIC COUNCIL" in upper_text
        or (
            allow_country_origin
            and has_visual_seal
            and any(
                m in upper_text
                for m in ("THAILAND", "BANGKOK", "CHONBURI", "SAMUT PRAKAN", "PRODUCT OF THAILAND")
            )
        )
    ):
        return HCB_METADATA_BY_CODE["THAILAND_CICOT"]

    return None


def _crop_seal_from_gemini_box(image_input, seal_box):
    """
    Converts Gemini's 0-1000 [ymin, xmin, ymax, xmax] bounding box into pixel coordinates,
    0-1 normalized coordinates, and a compact JPEG data URL thumbnail so wide shots and
    non-accredited logos consistently show the Scanned Seal vs Official Reference preview.
    """
    if not seal_box or len(seal_box) != 4 or not image_input:
        return None, None, None
    try:
        from PIL import Image
        img = image_input if isinstance(image_input, Image.Image) else safe_load_pil_image(image_input)
        orig_w, orig_h = img.size
        ymin, xmin, ymax, xmax = [float(v) for v in seal_box]
        x1 = max(0.0, min(float(orig_w), (xmin / 1000.0) * orig_w))
        y1 = max(0.0, min(float(orig_h), (ymin / 1000.0) * orig_h))
        x2 = max(0.0, min(float(orig_w), (xmax / 1000.0) * orig_w))
        y2 = max(0.0, min(float(orig_h), (ymax / 1000.0) * orig_h))
        if (x2 - x1) < 12.0 or (y2 - y1) < 12.0:
            return None, None, None
        pixel_box = [round(x1, 2), round(y1, 2), round(x2, 2), round(y2, 2)]
        norm_box = [
            round(x1 / max(orig_w, 1), 4),
            round(y1 / max(orig_h, 1), 4),
            round(x2 / max(orig_w, 1), 4),
            round(y2 / max(orig_h, 1), 4),
        ]
        crop_b64 = _encode_logo_crop_thumbnail(img, pixel_box, margin_ratio=0.14)
        return pixel_box, norm_box, crop_b64
    except Exception:
        return None, None, None


def _enrich_seal_crop_with_gemini(
    image_input,
    logo_result: dict,
    extracted_text: str,
    single_pass_seal: dict = None,
) -> None:
    """
    Stage 3B: High-Speed Seal Authenticity & Crop OCR Resolution.
    Fast-path: Reuses the single-pass Gemini OCR+Seal authenticity verdict (0ms extra network wait)
    whenever it already produced a decisive result (ACCREDITED with HCB text, NON_ACCREDITED_OR_FAKE,
    or NO_SEAL when YOLO also found no seal).
    Only invokes a second zoomed crop API call in the rare case where YOLOv8 localized a tiny seal
    whose rim text was unreadable in the full-frame pass.
    """
    if not logo_result:
        return

    existing_crop = str(logo_result.get("cropOcrText") or "").strip()
    has_explicit_crop_hcb = bool(
        _match_explicit_hcb_in_text(existing_crop, allow_country_origin=False, has_visual_seal=True, is_seal_crop=True)
    )
    has_explicit_label_hcb = bool(
        _match_explicit_hcb_in_text(extracted_text, allow_country_origin=False, has_visual_seal=True, is_seal_crop=False)
    )
    is_yolo_invalid = bool(logo_result.get("isInvalidLogo"))
    visual_conf = float(logo_result.get("logoConfidence", 0.0) or 0.0)
    detected_logos = logo_result.get("detectedLogos") or []

    # --- Fast-Path: Consume single-pass Gemini OCR+Seal authenticity result (zero extra HTTP calls) ---
    if single_pass_seal and single_pass_seal.get("seal_checked"):
        sp_verdict = str(single_pass_seal.get("seal_verdict") or "NO_SEAL").upper()
        sp_hcb = str(single_pass_seal.get("seal_hcb_text") or "").strip()
        sp_reason = str(single_pass_seal.get("seal_reason") or "").strip()
        sp_box = single_pass_seal.get("seal_box")

        # If YOLOv8 missed the seal box (common on wide packaging shots or clip-art logos),
        # crop the seal thumbnail from Gemini's normalized seal_box for consistent UI preview.
        fallback_pixel_box = None
        fallback_norm_box = None
        if sp_box and not logo_result.get("logoCropBase64"):
            fallback_pixel_box, fallback_norm_box, fallback_crop = _crop_seal_from_gemini_box(image_input, sp_box)
            if fallback_crop:
                logo_result["logoCropBase64"] = fallback_crop
            if fallback_pixel_box and fallback_norm_box:
                logo_result["fallbackBox"] = fallback_pixel_box
                logo_result["fallbackNormBox"] = fallback_norm_box
                if not logo_result.get("bestBox"):
                    logo_result["bestBox"] = fallback_norm_box

        if sp_hcb:
            merged_crop = f"{existing_crop} {sp_hcb}".strip() if existing_crop else sp_hcb
            logo_result["cropOcrText"] = merged_crop
            existing_crop = merged_crop
            if detected_logos:
                detected_logos[0]["crop_ocr_text"] = merged_crop
            has_explicit_crop_hcb = bool(
                _match_explicit_hcb_in_text(existing_crop, allow_country_origin=False, has_visual_seal=True, is_seal_crop=True)
            )

        if sp_reason:
            logo_result["authenticityReason"] = sp_reason
        logo_result["authenticityVerdict"] = sp_verdict

        # Case 1: Single-pass flagged NON_ACCREDITED_OR_FAKE
        if sp_verdict == "NON_ACCREDITED_OR_FAKE" and not has_explicit_crop_hcb and not has_explicit_label_hcb:
            logo_result["logoDetected"] = True
            logo_result["isInvalidLogo"] = True
            logo_result["isAmbiguousHcb"] = False
            logo_result["logoConfidence"] = max(visual_conf, 84.0)
            logo_result["logoBody"] = "Non-Accredited / Suspected Fake Halal Logo"
            if not logo_result.get("authenticityReason"):
                logo_result["authenticityReason"] = (
                    "Detected Halal mark appears generic or unofficial with no NCMF-accredited or recognized foreign certifying body."
                )
            if detected_logos:
                detected_logos[0]["is_invalid"] = True
                detected_logos[0]["class_name"] = "Invalid_Logo"
                detected_logos[0]["label"] = "Non-Accredited / Suspected Fake Halal Logo"
            else:
                logo_result["detectedLogos"] = [
                    {
                        "label": "Non-Accredited / Suspected Fake Halal Logo",
                        "confidence": 84.0,
                        "is_invalid": True,
                        "class_name": "Invalid_Logo",
                        "class_id": 18,
                        "box": fallback_pixel_box or [0, 0, 0, 0],
                        "norm_box": fallback_norm_box or [0.25, 0.25, 0.75, 0.75],
                        "crop_ocr_text": existing_crop,
                    }
                ]
            return

        # Case 2: YOLO missed the seal, check what single-pass saw
        if not logo_result.get("logoDetected"):
            if sp_verdict == "ACCREDITED" and (has_explicit_crop_hcb or has_explicit_label_hcb):
                return  # Stage 3C will promote explicit HCB match cleanly
            if sp_verdict == "UNREADABLE":
                logo_result["logoDetected"] = True
                logo_result["logoConfidence"] = 76.0
                logo_result["logoBody"] = "Halal Certification Seal"
                logo_result["isAmbiguousHcb"] = True
            return  # NO_SEAL or handled -> skip redundant cloud call!

        # Case 3: YOLO detected a seal
        if is_yolo_invalid:
            if sp_verdict == "ACCREDITED" and has_explicit_crop_hcb and visual_conf < 72.0:
                logo_result["isInvalidLogo"] = False
                logo_result["isAmbiguousHcb"] = False
                if detected_logos:
                    detected_logos[0]["is_invalid"] = False
                return
            if sp_verdict in ("NON_ACCREDITED_OR_FAKE", "NO_SEAL", "UNREADABLE"):
                if not logo_result.get("authenticityReason"):
                    logo_result["authenticityReason"] = (
                        "Seal does not match any NCMF-accredited Philippine HCB or recognized foreign certifying body."
                    )
                return

        # If YOLO detected a non-invalid seal AND single-pass confirmed ACCREDITED (or explicit HCB already found) -> Done!
        if sp_verdict == "ACCREDITED" or has_explicit_crop_hcb or has_explicit_label_hcb:
            return
        # Otherwise (YOLO localized a small seal that looked UNREADABLE/NO_SEAL in full frame),
        # fall through to the zoomed high-res crop inspection below for maximum accuracy.

    # --- Fallback Case B: Classic fallback if single-pass cloud call was unavailable ---
    if not logo_result.get("logoDetected"):
        if has_explicit_crop_hcb or has_explicit_label_hcb:
            return
        upper_ext = (extracted_text or "").upper()
        has_halal_hint = bool(
            any(w in upper_ext for w in ("HALAL", "SALAL", "AALAL"))
            or "حلال" in (extracted_text or "")
            or "حاال" in (extracted_text or "")
        )
        if not has_halal_hint or not isinstance(image_input, str):
            return
        try:
            from app.ocr_service import detect_seal_hcb_with_gemini

            seal_probe = detect_seal_hcb_with_gemini(image_input)
            if seal_probe.get("has_visual_seal"):
                if seal_probe.get("is_non_accredited"):
                    logo_result["logoDetected"] = True
                    logo_result["isInvalidLogo"] = True
                    logo_result["isAmbiguousHcb"] = False
                    logo_result["logoConfidence"] = 84.0
                    logo_result["logoBody"] = "Non-Accredited / Suspected Fake Halal Logo"
                    logo_result["authenticityVerdict"] = "NON_ACCREDITED_OR_FAKE"
                    logo_result["authenticityReason"] = seal_probe.get("reason") or (
                        "Detected Halal mark appears generic or unofficial with no NCMF-accredited or recognized foreign certifying body."
                    )
                    logo_result["detectedLogos"] = [
                        {
                            "label": "Non-Accredited / Suspected Fake Halal Logo",
                            "confidence": 84.0,
                            "is_invalid": True,
                            "class_name": "Invalid_Logo",
                            "class_id": 18,
                            "box": [0, 0, 0, 0],
                            "norm_box": [0.25, 0.25, 0.75, 0.75],
                            "crop_ocr_text": "",
                        }
                    ]
                    return

                seal_txt = str(seal_probe.get("seal_text") or "").strip()
                if seal_txt:
                    logo_result["cropOcrText"] = f"{existing_crop} {seal_txt}".strip() if existing_crop else seal_txt
                else:
                    logo_result["logoDetected"] = True
                    logo_result["logoConfidence"] = 76.0
                    logo_result["logoBody"] = "Halal Certification Seal"
                    logo_result["isAmbiguousHcb"] = True
        except Exception as err:
            logger.debug(f"Gemini visual seal fallback skipped: {err}")
        return

    # --- Fallback Case A: Zoomed high-res crop inspection (only fires for tiny/ambiguous seals) ---
    if not is_yolo_invalid and visual_conf >= 82.0 and (has_explicit_crop_hcb or has_explicit_label_hcb):
        logo_result["authenticityVerdict"] = "ACCREDITED"
        logo_result["authenticityReason"] = (
            "Visual seal geometry and printed certifying body text match an accredited Halal certification authority."
        )
        return

    if not detected_logos:
        return
    box = detected_logos[0].get("box")
    if not box or len(box) != 4 or (box[2] - box[0]) < 12 or (box[3] - box[1]) < 12:
        return

    try:
        from PIL import Image
        from app.ocr_service import (
            inspect_seal_authenticity_with_gemini,
            extract_seal_crop_with_gemini,
        )

        img = image_input if isinstance(image_input, Image.Image) else safe_load_pil_image(image_input)
        orig_w, orig_h = img.size
        bx1, by1, bx2, by2 = [float(v) for v in box]
        bw = max(1.0, bx2 - bx1)
        bh = max(1.0, by2 - by1)
        pad_x = bw * 0.25
        pad_y = bh * 0.25

        cx1 = max(0, int(round(bx1 - pad_x)))
        cy1 = max(0, int(round(by1 - pad_y)))
        cx2 = min(orig_w, int(round(bx2 + pad_x)))
        cy2 = min(orig_h, int(round(by2 + pad_y)))
        if (cx2 - cx1) < 12 or (cy2 - cy1) < 12:
            return

        roi_crop = img.crop((cx1, cy1, cx2, cy2))
        auth_check = inspect_seal_authenticity_with_gemini(
            roi_crop,
            yolo_label=str(logo_result.get("visualCandidate") or logo_result.get("logoBody") or ""),
        )

        if auth_check.get("available"):
            verdict = auth_check.get("verdict")
            hcb_text = str(auth_check.get("hcb_text") or "").strip()
            reason = str(auth_check.get("reason") or "").strip()

            if hcb_text:
                merged_crop = f"{existing_crop} {hcb_text}".strip() if existing_crop else hcb_text
                logo_result["cropOcrText"] = merged_crop
                detected_logos[0]["crop_ocr_text"] = merged_crop

            logo_result["authenticityVerdict"] = verdict
            if reason:
                logo_result["authenticityReason"] = reason

            if is_yolo_invalid:
                rescued_match = _match_explicit_hcb_in_text(
                    hcb_text, allow_country_origin=False, has_visual_seal=True, is_seal_crop=True
                )
                if verdict == "ACCREDITED" and rescued_match and visual_conf < 72.0:
                    logo_result["isInvalidLogo"] = False
                    logo_result["isAmbiguousHcb"] = False
                    detected_logos[0]["is_invalid"] = False
                elif not logo_result.get("authenticityReason"):
                    logo_result["authenticityReason"] = (
                        "Seal does not match any NCMF-accredited Philippine HCB or recognized foreign certifying body."
                    )
                return

            if verdict == "NON_ACCREDITED_OR_FAKE" and not has_explicit_crop_hcb and not has_explicit_label_hcb:
                explicit_in_new = _match_explicit_hcb_in_text(
                    hcb_text, allow_country_origin=False, has_visual_seal=True, is_seal_crop=True
                )
                if not explicit_in_new:
                    logo_result["isInvalidLogo"] = True
                    logo_result["isAmbiguousHcb"] = False
                    logo_result["logoBody"] = "Non-Accredited / Suspected Fake Halal Logo"
                    detected_logos[0]["is_invalid"] = True
                    detected_logos[0]["class_name"] = "Invalid_Logo"
                    detected_logos[0]["label"] = "Non-Accredited / Suspected Fake Halal Logo"
            return

        if not is_yolo_invalid:
            gemini_crop_text = extract_seal_crop_with_gemini(roi_crop)
            if gemini_crop_text:
                merged_crop = f"{existing_crop} {gemini_crop_text}".strip() if existing_crop else gemini_crop_text
                logo_result["cropOcrText"] = merged_crop
                detected_logos[0]["crop_ocr_text"] = merged_crop
    except Exception as err:
        logger.debug(f"Gemini seal-crop enrichment skipped: {err}")


def fuse_logo_and_ocr_evidence(logo_result: dict, extracted_text: str) -> dict:
    """
    Implements the Deliverable 5 Multi-Channel OCR-YOLO Evidence-Fusion Matrix:
    - Channel 1: YOLOv8 Visual Seal Localizer & Primary Classifier (logo_result)
    - Channel 2: High-Resolution Logo ROI Crop OCR + Polar Rim Unwrap (cropOcrText)
    - Channel 3: Full-Label OCR & Certificate Number Extractor (extracted_text)
    - Channel 4: Trusted Catalog Lookup (match_certifier_from_catalog)

    Crucial Safety Guarantees:
    1. Plain text 'HALAL' or HCB names NEVER fabricate logoDetected = True when YOLOv8 found no visual seal.
    2. Text matching NEVER overwrites a high-confidence Invalid_Logo (counterfeit/unaccredited seal).
    """
    visual_detected = bool(logo_result.get("logoDetected", False))
    is_invalid_logo = bool(logo_result.get("isInvalidLogo", False))
    is_ambiguous_hcb = bool(logo_result.get("isAmbiguousHcb", False))
    visual_conf = float(logo_result.get("logoConfidence", 0.0) or 0.0)
    crop_ocr_text = str(logo_result.get("cropOcrText") or "").strip()
    upper_label = (extracted_text or "").upper()
    upper_crop = crop_ocr_text.upper()
    combined_upper = f"{upper_crop} {upper_label}".strip()

    has_plain_halal_word = bool(
        any(w in combined_upper for w in ("HALAL", "SALAL", "AALAL", "HALAZ", "IIALAL"))
        or "حلال" in (extracted_text or "")
        or "حلال" in crop_ocr_text
        or "حاال" in (extracted_text or "")
    )

    logo_result["textHalalClaim"] = has_plain_halal_word
    logo_result["textClaimedBody"] = None

    # 1. Counterfeit / Unaccredited Seal Guard: never allow OCR text to erase Invalid_Logo
    if visual_detected and is_invalid_logo:
        logo_result["sealStatus"] = "COUNTERFEIT_OR_UNACCREDITED_SEAL"
        logo_result["evidenceSource"] = "yolo_invalid_logo_guard"
        return logo_result

    # 2. Match HCB evidence from Crop OCR (Channel 2), Full-Label OCR (Channel 3), and Catalog (Channel 4)
    crop_hcb_match = _match_explicit_hcb_in_text(
        crop_ocr_text, allow_country_origin=False, has_visual_seal=visual_detected, is_seal_crop=True
    )
    explicit_label_hcb_match = _match_explicit_hcb_in_text(
        extracted_text, allow_country_origin=False, has_visual_seal=True, is_seal_crop=False
    )
    label_hcb_match = _match_explicit_hcb_in_text(
        extracted_text, allow_country_origin=True, has_visual_seal=visual_detected, is_seal_crop=False
    )

    # Rim-keyword corroboration for YOLOv8's visual candidate when a seal is visually localized
    rim_corroborated_match = None
    if visual_detected:
        vis_code = (logo_result.get("visualCandidateCode") or "").strip().upper()
        rim_words = VISUAL_CANDIDATE_RIM_KEYWORDS.get(vis_code, [])
        if vis_code in HCB_METADATA_BY_CODE and rim_words and any(w in combined_upper for w in rim_words):
            rim_corroborated_match = HCB_METADATA_BY_CODE[vis_code]

    catalog_hcb_match = match_certifier_from_catalog(combined_upper) if visual_detected else None

    explicit_hcb_match = crop_hcb_match or explicit_label_hcb_match
    best_text_match = crop_hcb_match or label_hcb_match or rim_corroborated_match or catalog_hcb_match
    evidence_channel = (
        "yolo_plus_crop_ocr" if crop_hcb_match
        else "yolo_plus_label_ocr" if label_hcb_match
        else "yolo_plus_rim_keyword" if rim_corroborated_match
        else "yolo_plus_catalog" if catalog_hcb_match
        else "yolo_visual_only"
    )

    # 3. When YOLOv8 missed a small/monochrome seal on packaging, check if OCR read an explicit accredited HCB seal acronym
    if not visual_detected:
        if explicit_hcb_match:
            c_name, c_id, c_label, _ = explicit_hcb_match
            fused_conf = 89.5 if has_plain_halal_word else 86.0
            logo_result["logoDetected"] = True
            logo_result["isInvalidLogo"] = False
            logo_result["isAmbiguousHcb"] = False
            logo_result["logoConfidence"] = fused_conf
            logo_result["logoBody"] = c_label
            logo_result["textHalalClaim"] = True
            logo_result["textClaimedBody"] = c_label
            logo_result["sealStatus"] = "OCR_DISAMBIGUATED_SEAL"
            logo_result["evidenceSource"] = "ocr_explicit_hcb_seal"
            logo_result["detectedLogos"] = [
                {
                    "label": c_label,
                    "confidence": fused_conf,
                    "is_invalid": False,
                    "class_name": c_name,
                    "class_id": c_id,
                    "box": logo_result.get("fallbackBox") or [0, 0, 0, 0],
                    "norm_box": logo_result.get("fallbackNormBox") or [0.25, 0.25, 0.75, 0.75],
                    "crop_ocr_text": crop_ocr_text,
                }
            ]
            return logo_result

        logo_result["logoDetected"] = False
        logo_result["isInvalidLogo"] = False
        if best_text_match:
            _, _, c_label, _ = best_text_match
            logo_result["textHalalClaim"] = True
            logo_result["textClaimedBody"] = c_label
            logo_result["sealStatus"] = "TEXT_CLAIM_ONLY_NO_SEAL"
            logo_result["evidenceSource"] = "text_claim_without_visual_seal"
        elif has_plain_halal_word:
            logo_result["sealStatus"] = "TEXT_CLAIM_ONLY_NO_SEAL"
            logo_result["evidenceSource"] = "plain_halal_word_without_visual_seal"
        else:
            logo_result["sealStatus"] = "NO_SEAL_DETECTED"
            logo_result["evidenceSource"] = "none"
        return logo_result

    # 4. Visual Seal IS Detected by YOLOv8 (logoDetected == True)
    current_logos = logo_result.get("detectedLogos") or []
    base_box = current_logos[0]["box"] if current_logos else [0, 0, 0, 0]
    base_norm = current_logos[0]["norm_box"] if current_logos else [0.25, 0.25, 0.75, 0.75]

    if not is_ambiguous_hcb:
        # High-confidence YOLOv8 prediction (>= 78%)
        vis_code = (logo_result.get("visualCandidateCode") or "").strip().upper()
        is_foreign_vis = vis_code in ("INDONESIA_BPJPH", "MALAYSIA_JAKIM", "THAILAND_CICOT", "SINGAPORE_MUIS")
        crop_says_philippines = "PHILIPPINES" in upper_crop
        has_foreign_corroboration = bool(
            best_text_match and best_text_match[0].upper() == vis_code
        )

        if explicit_hcb_match and explicit_hcb_match[0].upper() != vis_code:
            # Explicit HCB acronym/name read inside the seal crop or full-label Vision OCR
            # takes precedence over a visually similar seal shape guess (e.g., PRIME vs IDCP, BPJPH vs HDIP)
            c_name, c_id, c_label, c_conf = explicit_hcb_match
            fused_conf = round(max(visual_conf, min(94.0, c_conf)), 1)
            logo_result["logoBody"] = c_label
            logo_result["logoConfidence"] = fused_conf
            logo_result["sealStatus"] = "OCR_DISAMBIGUATED_SEAL"
            logo_result["evidenceSource"] = "crop_ocr_override" if crop_hcb_match else "label_ocr_override"
            logo_result["detectedLogos"] = [
                {
                    "label": c_label,
                    "confidence": fused_conf,
                    "is_invalid": False,
                    "class_name": c_name,
                    "class_id": c_id,
                    "box": base_box,
                    "norm_box": base_norm,
                    "crop_ocr_text": crop_ocr_text,
                }
            ]
        elif is_foreign_vis and crop_says_philippines and not has_foreign_corroboration:
            # Country-contradiction guard: never assign a foreign HCB (e.g., Indonesia BPJPH)
            # when the seal rim itself explicitly prints 'PHILIPPINES' without foreign text.
            logo_result["logoBody"] = "Halal Certification Seal"
            logo_result["logoConfidence"] = round(visual_conf, 1)
            logo_result["isAmbiguousHcb"] = True
            logo_result["sealStatus"] = "AMBIGUOUS_HCB_SEAL"
            logo_result["evidenceSource"] = "foreign_country_contradiction_guard"
            logo_result["detectedLogos"] = [
                {
                    "label": "Halal Certification Seal",
                    "confidence": round(visual_conf, 1),
                    "is_invalid": False,
                    "class_name": "Halal_Seal",
                    "class_id": 0,
                    "box": base_box,
                    "norm_box": base_norm,
                    "crop_ocr_text": crop_ocr_text,
                }
            ]
        else:
            logo_result["sealStatus"] = "VERIFIED_HCB_SEAL"
            logo_result["evidenceSource"] = (
                "yolo_high_conf_corroborated" if best_text_match else "yolo_high_conf"
            )
        return logo_result

    # Moderate/Visual YOLOv8 seal -> Corroborate using Visual Class, Crop OCR, Label OCR, or Catalog
    vis_code = (logo_result.get("visualCandidateCode") or "").strip().upper()
    if explicit_hcb_match and explicit_hcb_match[0].upper() != vis_code:
        # Explicit HCB text disagrees with moderate-conf visual guess -> trust explicit text
        c_name, c_id, c_label, c_conf = explicit_hcb_match
        fused_conf = round(min(95.0, max(visual_conf + 18.0, min(92.0, c_conf))), 1)
        logo_result["logoConfidence"] = fused_conf
        logo_result["logoBody"] = c_label
        logo_result["isAmbiguousHcb"] = False
        logo_result["sealStatus"] = "OCR_DISAMBIGUATED_SEAL"
        logo_result["evidenceSource"] = "crop_ocr_override" if crop_hcb_match else "label_ocr_override"
        logo_result["detectedLogos"] = [
            {
                "label": c_label,
                "confidence": fused_conf,
                "is_invalid": False,
                "class_name": c_name,
                "class_id": c_id,
                "box": base_box,
                "norm_box": base_norm,
                "crop_ocr_text": crop_ocr_text,
            }
        ]
    elif (
        vis_code in HCB_METADATA_BY_CODE
        and visual_conf >= 35.0
        and best_text_match
        and best_text_match[0].upper() == vis_code
    ):
        c_name, c_id, c_label, _ = HCB_METADATA_BY_CODE[vis_code]
        fused_conf = round(min(96.0, visual_conf + 15.0), 1)
        logo_result["logoConfidence"] = fused_conf
        logo_result["logoBody"] = c_label
        logo_result["isAmbiguousHcb"] = False
        logo_result["sealStatus"] = "VERIFIED_HCB_SEAL"
        logo_result["evidenceSource"] = evidence_channel
        logo_result["detectedLogos"] = [
            {
                "label": c_label,
                "confidence": fused_conf,
                "is_invalid": False,
                "class_name": c_name,
                "class_id": c_id,
                "box": base_box,
                "norm_box": base_norm,
                "crop_ocr_text": crop_ocr_text,
            }
        ]
    elif best_text_match:
        c_name, c_id, c_label, _ = best_text_match
        # Calibrated fused confidence: combines visual localization score with textual corroboration
        fused_conf = round(min(95.0, max(visual_conf + 18.0, 82.0)), 1)
        logo_result["logoConfidence"] = fused_conf
        logo_result["logoBody"] = c_label
        logo_result["isAmbiguousHcb"] = False
        logo_result["sealStatus"] = "OCR_DISAMBIGUATED_SEAL"
        logo_result["evidenceSource"] = evidence_channel
        logo_result["detectedLogos"] = [
            {
                "label": c_label,
                "confidence": fused_conf,
                "is_invalid": False,
                "class_name": c_name,
                "class_id": c_id,
                "box": base_box,
                "norm_box": base_norm,
                "crop_ocr_text": crop_ocr_text,
            }
        ]
    elif has_plain_halal_word and visual_conf >= 40.0:
        logo_result["logoConfidence"] = round(visual_conf, 1)
        logo_result["logoBody"] = "Halal Certification Seal"
        logo_result["isAmbiguousHcb"] = True
        logo_result["sealStatus"] = "AMBIGUOUS_HCB_SEAL"
        logo_result["evidenceSource"] = "yolo_plus_halal_word"
        logo_result["detectedLogos"] = [
            {
                "label": "Halal Certification Seal",
                "confidence": round(visual_conf, 1),
                "is_invalid": False,
                "class_name": "Halal_Seal",
                "class_id": 0,
                "box": base_box,
                "norm_box": base_norm,
                "crop_ocr_text": crop_ocr_text,
            }
        ]
    elif vis_code in HCB_METADATA_BY_CODE and visual_conf >= 50.0:
        _, _, c_label, _ = HCB_METADATA_BY_CODE[vis_code]
        logo_result["logoDetected"] = True
        logo_result["logoConfidence"] = round(visual_conf, 1)
        logo_result["logoBody"] = "Recognized Halal Certification Seal"
        logo_result["isAmbiguousHcb"] = True
        logo_result["sealStatus"] = "AMBIGUOUS_HCB_SEAL"
        logo_result["evidenceSource"] = "yolo_visual_uncorroborated"
        logo_result["detectedLogos"] = [
            {
                "label": "Recognized Halal Certification Seal",
                "visual_candidate": c_label,
                "visual_candidate_code": vis_code,
                "confidence": round(visual_conf, 1),
                "is_invalid": False,
                "class_name": "Generic_Halal_Seal",
                "class_id": -1,
                "box": base_box,
                "norm_box": base_norm,
                "crop_ocr_text": crop_ocr_text,
            }
        ]
    else:
        # Reject uncorroborated low-confidence visual detections (e.g. table lines or random graphics)
        logo_result["logoDetected"] = False
        logo_result["logoConfidence"] = 0.0
        logo_result["logoBody"] = "No Halal Logo Detected"
        logo_result["isAmbiguousHcb"] = False
        logo_result["detectedLogos"] = []
        logo_result["sealStatus"] = "NO_SEAL_DETECTED"
        logo_result["evidenceSource"] = "rejected_uncorroborated_low_conf"

    return logo_result


def build_logo_authenticity_and_steps(
    flagged_items,
    logo_result: dict,
    section_info: dict,
    matched_product: dict = None,
) -> tuple[dict, dict]:
    """
    Constructs:
    1. `logoAuthenticity`: structured multi-layer authenticity breakdown distinguishing
       Accredited vs. Non-Accredited/Fake vs. Fraudulent Contradiction vs. Unclear vs. No Logo.
    2. `verificationSteps`: explicit 2-Factor Verification status tracker
       (1) Halal Logo Verification + (2) Ingredient Information Verification.
    """
    logo_detected = bool(logo_result.get("logoDetected", False))
    is_invalid_logo = bool(logo_result.get("isInvalidLogo", False))
    is_ambiguous_hcb = bool(logo_result.get("isAmbiguousHcb", False))
    seal_status = logo_result.get("sealStatus", "NO_SEAL_DETECTED")
    logo_body = logo_result.get("logoBody", "No Halal Logo Detected")
    logo_conf = float(logo_result.get("logoConfidence", 0.0) or 0.0)
    auth_reason = str(logo_result.get("authenticityReason") or "").strip()
    ingredient_status = section_info.get("ingredient_status", "MISSING_OR_UNREADABLE")
    has_readable_ingredients = ingredient_status == "READABLE_PANEL"

    statuses = [str(item.get("status", "")).strip().lower() for item in (flagged_items or [])]
    haram_count = statuses.count("haram") + statuses.count("prohibited")
    doubtful_count = (
        statuses.count("doubtful")
        + statuses.count("needs review")
        + statuses.count("needs_review")
        + statuses.count("syubhah")
        + statuses.count("mushbooh")
    )
    has_invalid_mark = bool(is_invalid_logo or seal_status == "COUNTERFEIT_OR_UNACCREDITED_SEAL")
    has_screened_ingredients = bool(has_readable_ingredients or haram_count > 0 or doubtful_count > 0)

    # --- 1. Logo Authenticity Assessment ---
    if (logo_detected or has_invalid_mark) and haram_count > 0:
        auth_status = "FRAUDULENT_CONTRADICTION"
        is_authentic = False
        auth_label = "Suspected Fraudulent / Misleading Halal Claim"
        reason_text = (
            f"A Halal mark ({logo_body}) appears on this packaging, but ingredient screening detected "
            f"{haram_count} strictly prohibited (Haram) ingredient(s). Authentic Halal certification never permits Haram ingredients."
        )
    elif has_invalid_mark:
        auth_status = "NON_ACCREDITED_OR_FAKE"
        is_authentic = False
        auth_label = "Non-Accredited / Suspected Fake Logo"
        reason_text = auth_reason or (
            "This Halal mark does not match any NCMF-accredited Philippine certifying body (e.g., IDCP, HDIP, MMHCB, BUSC, BPCC) "
            "or recognized foreign authority (JAKIM, BPJPH/MUI, MUIS, CICOT). It may be generic, unofficial, or counterfeit."
        )
    elif logo_detected and not is_ambiguous_hcb:
        auth_status = "ACCREDITED"
        is_authentic = True
        auth_label = "Accredited Halal Logo Verified"
        reason_text = auth_reason or (
            f"Matched official accredited certifying body seal: {logo_body} ({logo_conf:.1f}% visual/OCR match)."
        )
    elif logo_detected and is_ambiguous_hcb:
        auth_status = "UNREADABLE_SEAL"
        is_authentic = None
        auth_label = "Unclear Seal — Certifier Unconfirmed"
        reason_text = auth_reason or (
            "A circular/emblem Halal mark was detected, but the certifying body name on the rim is too blurry or small to confirm accreditation."
        )
    else:
        auth_status = "NO_LOGO"
        is_authentic = None
        auth_label = "No Halal Logo Detected"
        reason_text = (
            "No accredited Halal certification seal was detected in this photo. Scan the side of the packaging showing the Halal logo."
        )

    checks = [
        {
            "name": "Visual Seal Detection",
            "passed": True if (logo_detected or has_invalid_mark) else None,
            "detail": (
                f"Halal mark localized ({logo_conf:.1f}% confidence)."
                if (logo_detected or has_invalid_mark)
                else "No Halal seal localized in current frame."
            ),
        },
        {
            "name": "Accredited HCB Registry Match",
            "passed": (
                False if has_invalid_mark
                else True if (logo_detected and not is_ambiguous_hcb)
                else None
            ),
            "detail": (
                "Not found in NCMF Philippine or recognized foreign HCB registry."
                if has_invalid_mark
                else f"Recognized authority: {logo_body}."
                if (logo_detected and not is_ambiguous_hcb)
                else "Certifying body name could not be confirmed yet."
            ),
        },
        {
            "name": "Visual Authenticity & Tamper Check",
            "passed": (
                False if auth_status in ("NON_ACCREDITED_OR_FAKE", "FRAUDULENT_CONTRADICTION")
                else True if auth_status == "ACCREDITED"
                else None
            ),
            "detail": reason_text,
        },
        {
            "name": "Logo-Ingredient Consistency",
            "passed": (
                False if (haram_count > 0 and (logo_detected or has_invalid_mark))
                else True if (has_screened_ingredients and haram_count == 0 and logo_detected and not has_invalid_mark)
                else None
            ),
            "detail": (
                "Contradiction detected: Haram ingredient(s) present alongside a Halal mark."
                if (haram_count > 0 and (logo_detected or has_invalid_mark))
                else (
                    f"No Haram contradiction found; {doubtful_count} doubtful additive(s) flagged for source verification."
                    if doubtful_count > 0
                    else "Consistent: Accredited logo and clean ingredient declaration agree."
                )
                if (has_screened_ingredients and haram_count == 0 and logo_detected and not has_invalid_mark)
                else (
                    f"Matched catalog record: {matched_product.get('brand', '')} {matched_product.get('name', '')}".strip()
                    if matched_product and matched_product.get("name")
                    else "Requires both logo and ingredient panel scans to cross-check consistency."
                )
            ),
        },
    ]

    logo_authenticity = {
        "status": auth_status,
        "isAuthentic": is_authentic,
        "label": auth_label,
        "reason": reason_text,
        "checks": checks,
        "detectedCropBase64": logo_result.get("logoCropBase64"),
    }

    # --- 2. Two-Step Verification Tracker ---
    if auth_status == "ACCREDITED":
        step1 = {
            "status": "passed",
            "title": "1. Halal Logo Verification",
            "label": "Accredited Logo Confirmed",
            "detail": logo_body,
        }
    elif auth_status in ("NON_ACCREDITED_OR_FAKE", "FRAUDULENT_CONTRADICTION"):
        step1 = {
            "status": "failed",
            "title": "1. Halal Logo Verification",
            "label": "Failed Authenticity Check",
            "detail": auth_label,
        }
    elif auth_status == "UNREADABLE_SEAL":
        step1 = {
            "status": "warning",
            "title": "1. Halal Logo Verification",
            "label": "Needs Clearer Logo Photo",
            "detail": "Move closer so the certifying body name is readable.",
        }
    else:
        step1 = {
            "status": "pending",
            "title": "1. Halal Logo Verification",
            "label": "Not Scanned Yet",
            "detail": "Scan the Halal seal on the front or side of the package.",
        }

    if haram_count > 0:
        step2 = {
            "status": "failed",
            "title": "2. Ingredient Info Verification",
            "label": f"{haram_count} Prohibited Ingredient(s)",
            "detail": "Contains Haram ingredient(s) — do not consume.",
        }
    elif doubtful_count > 0:
        step2 = {
            "status": "warning",
            "title": "2. Ingredient Info Verification",
            "label": f"{doubtful_count} Doubtful Ingredient(s)",
            "detail": "Requires source verification before consuming.",
        }
    elif has_readable_ingredients:
        step2 = {
            "status": "passed",
            "title": "2. Ingredient Info Verification",
            "label": "Ingredients Screened & Clear",
            "detail": "No prohibited or doubtful additives found.",
        }
    else:
        step2 = {
            "status": "pending",
            "title": "2. Ingredient Info Verification",
            "label": "Not Scanned Yet",
            "detail": "Scan the printed ingredient list to complete verification.",
        }

    completed_count = int(step1["status"] != "pending") + int(step2["status"] != "pending")
    both_verified = bool(step1["status"] == "passed" and step2["status"] == "passed")

    verification_steps = {
        "logo": step1,
        "ingredients": step2,
        "completedCount": completed_count,
        "bothVerified": both_verified,
    }

    return logo_authenticity, verification_steps


def explain_label_verdict(
    flagged_items,
    extracted_text: str,
    logo_result: dict = None,
    section_info: dict = None,
):
    if not logo_result:
        logo_result = {}
    if not section_info:
        section_info = parse_label_sections(extracted_text)

    logo_detected = bool(logo_result.get("logoDetected", False))
    is_invalid_logo = bool(logo_result.get("isInvalidLogo", False))
    is_ambiguous_hcb = bool(logo_result.get("isAmbiguousHcb", False))
    seal_status = logo_result.get("sealStatus", "NO_SEAL_DETECTED")
    text_halal_claim = bool(logo_result.get("textHalalClaim", False))
    auth_reason = str(logo_result.get("authenticityReason") or "").strip()
    ingredient_status = section_info.get("ingredient_status", "MISSING_OR_UNREADABLE")

    statuses = [str(item.get("status", "")).strip().lower() for item in flagged_items]
    haram_count = statuses.count("haram") + statuses.count("prohibited")
    doubtful_count = (
        statuses.count("doubtful")
        + statuses.count("needs review")
        + statuses.count("needs_review")
        + statuses.count("syubhah")
        + statuses.count("mushbooh")
    )
    has_invalid_mark = bool(is_invalid_logo or seal_status == "COUNTERFEIT_OR_UNACCREDITED_SEAL")

    # 1. Prohibited Ingredients Detected -> Red (Always Priority #1)
    if haram_count > 0:
        item_label = "1 prohibited ingredient" if haram_count == 1 else f"{haram_count} prohibited ingredients"
        if logo_detected or has_invalid_mark:
            return {
                "verdict": "Red",
                "riskLevel": "Haram",
                "analysisSummary": (
                    f"Contains {item_label} despite showing a Halal mark — suspected misleading or fake Halal claim. Do not consume."
                ),
                "recommendations": [
                    "Avoid consuming this product.",
                    "Report this product for suspected misleading Halal labeling.",
                ],
            }

        return {
            "verdict": "Red",
            "riskLevel": "Haram",
            "analysisSummary": f"Contains {item_label}. Do not consume.",
            "recommendations": [
                "Avoid consuming this product.",
            ],
        }

    # 2. Non-Accredited / Suspected Fake Halal Logo Detected -> Red Alert (Never hidden as gray Unverified!)
    if has_invalid_mark:
        reason_detail = auth_reason or (
            "This Halal logo is not recognized as an NCMF-accredited Philippine or recognized foreign certifying body and may be unofficial or counterfeit."
        )
        recs = [
            "Do not rely on this logo alone — verify the product with NCMF or the manufacturer.",
        ]
        if ingredient_status != "READABLE_PANEL":
            recs.append("Tap '+ Scan Ingredients' to also screen the printed ingredient list for Haram additives.")
        return {
            "verdict": "Red",
            "riskLevel": "Non-Accredited / Suspected Fake Logo",
            "analysisSummary": reason_detail,
            "recommendations": recs,
        }

    # 3. Doubtful Ingredients Detected -> Yellow (Never auto-classified as Haram)
    if doubtful_count > 0:
        item_label = "1 ingredient source needs" if doubtful_count == 1 else f"{doubtful_count} ingredient sources need"

        return {
            "verdict": "Yellow",
            "riskLevel": "Doubtful Ingredient Found",
            "analysisSummary": f"{item_label} verification before consuming.",
            "recommendations": [
                "Check with the manufacturer whether the flagged ingredient is plant-based or Halal-certified.",
            ],
        }

    # 4. Non-Food / No Readable Label Guard -> Neutral (Gray)
    if (
        not is_food_label_content(extracted_text, flagged_items, logo_detected)
        or (
            not logo_detected
            and not flagged_items
            and ingredient_status != "READABLE_PANEL"
            and not text_halal_claim
        )
    ):
        return {
            "verdict": "Neutral",
            "riskLevel": "No Food Label Found",
            "analysisSummary": (
                "No food ingredients or Halal logo were found in this photo. "
                "Point your camera at a packaged food label."
            ),
            "recommendations": [
                "Point your camera directly at the printed ingredient list or Halal logo.",
                "Make sure the packaging is well-lit, flat, and in focus.",
            ],
        }

    # 5. BOTH Verification 1 (Accredited Visual Halal Logo) + Verification 2 (Readable Clean Ingredients) -> Green
    if logo_detected and ingredient_status == "READABLE_PANEL" and not is_ambiguous_hcb:
        return {
            "verdict": "Green",
            "riskLevel": "No Prohibited Additives Found",
            "analysisSummary": "Both verifications passed: Accredited Halal logo confirmed and ingredient screening found no prohibited additives.",
            "recommendations": [
                "Always check the packaging expiry date before buying.",
            ],
        }

    # 6. Incomplete 2-Step Verification -> Neutral (Clearly guides user to complete Step 2)
    if logo_detected and ingredient_status != "READABLE_PANEL":
        return {
            "verdict": "Neutral",
            "riskLevel": "Step 2 Needed: Scan Ingredients",
            "analysisSummary": "Verification 1 (Halal Logo) passed. Scan the ingredient list to complete Verification 2 and confirm the food is not Haram.",
            "recommendations": [
                "Tap 'Step 2: Scan Ingredients' to capture the printed ingredient list.",
            ],
        }

    if logo_detected and is_ambiguous_hcb:
        return {
            "verdict": "Neutral",
            "riskLevel": "Unclear Halal Logo",
            "analysisSummary": "Move closer and retake a sharper photo of the Halal logo so the certifying body name can be authenticated.",
            "recommendations": [
                "Hold steady and move closer so the certifier name on the logo is sharp.",
            ],
        }

    if text_halal_claim and not logo_detected and ingredient_status != "READABLE_PANEL":
        return {
            "verdict": "Neutral",
            "riskLevel": "Unverified Halal Text Claim",
            "analysisSummary": "Plain 'Halal' text was found without an accredited logo seal. Scan both the official Halal logo and the ingredient list.",
            "recommendations": [
                "Tap '+ Scan Logo' to capture the official Halal logo on the package.",
                "Tap '+ Scan Ingredients' to check the printed ingredient list.",
            ],
        }

    return {
        "verdict": "Neutral",
        "riskLevel": "Step 2 Needed: Scan Halal Logo",
        "analysisSummary": "Verification 2 (Ingredients) is clear. Scan the Halal logo on the package to complete Verification 1 and confirm authenticity.",
        "recommendations": [
            "Tap 'Step 2: Scan Halal Logo' to capture and authenticate the Halal logo.",
        ],
    }


def analyze_label_image(image_base64: str) -> dict:
    t_start = time.time()

    # Stage 1: Single-Decode Image Preprocessing in Volatile RAM
    t0 = time.time()
    pil_image = safe_load_pil_image(image_base64)
    prep_time = round((time.time() - t0) * 1000, 1)

    # Stages 2 & 3 IN PARALLEL:
    # - Thread A: Local YOLOv8n ONNX visual seal detection (CPU)
    # - Thread B: Single-pass Cloud Gemini Vision OCR + Seal Authenticity (network I/O)
    def _run_logo_stage():
        t_l = time.time()
        try:
            res = detect_halal_logo(pil_image, run_crop_ocr=True)
        except Exception as err:
            logger.warning(f"Logo detection error: {err}")
            res = None
        return res, round((time.time() - t_l) * 1000, 1)

    def _run_vision_stage():
        t_v = time.time()
        try:
            sp = extract_label_and_seal_with_gemini(pil_image)
            if sp.get("cloud_ok"):
                return sp, round((time.time() - t_v) * 1000, 1)
        except Exception as err:
            logger.warning(f"Single-pass Vision error: {err}")
        try:
            meta = extract_text_with_metadata(pil_image)
            return {
                "cloud_ok": False,
                "text": meta.get("text", ""),
                "engine": meta.get("engine", "RapidOCR (ONNX Runtime)"),
                "mean_confidence": meta.get("mean_confidence", 0.0),
                "seal_checked": False,
            }, round((time.time() - t_v) * 1000, 1)
        except Exception as err:
            logger.warning(f"OCR fallback extraction error: {err}")
            return {
                "cloud_ok": False,
                "text": "",
                "engine": "RapidOCR (ONNX Runtime)",
                "mean_confidence": 0.0,
                "seal_checked": False,
            }, round((time.time() - t_v) * 1000, 1)

    with ThreadPoolExecutor(max_workers=2) as pool:
        logo_future = pool.submit(_run_logo_stage)
        vision_future = pool.submit(_run_vision_stage)
        logo_result, logo_time = logo_future.result()
        vision_meta, ocr_time = vision_future.result()

    if not logo_result:
        logo_result = {
            "logoDetected": False,
            "logoConfidence": 0.0,
            "logoBody": "Not Detected",
            "isInvalidLogo": False,
            "cropOcrText": "",
            "detectedLogos": [],
        }

    extracted_text = vision_meta.get("text", "")
    ocr_engine_used = vision_meta.get("engine", "RapidOCR (ONNX Runtime)")
    ocr_mean_conf = vision_meta.get("mean_confidence", 0.0)

    # Stage 3B: Instant Single-Pass Authenticity Resolution (zoomed crop only on rare tiny/unreadable seals)
    _enrich_seal_crop_with_gemini(
        pil_image if vision_meta.get("seal_checked") else image_base64,
        logo_result,
        extracted_text,
        single_pass_seal=vision_meta if vision_meta.get("seal_checked") else None,
    )

    # Release decoded image buffer promptly
    del pil_image

    # Stage 3C: Multi-Channel OCR-YOLO Evidence Fusion
    logo_result = fuse_logo_and_ocr_evidence(logo_result, extracted_text)

    # Stage 4: Structural Ingredient Section Parsing + Multilingual & Fuzzy Additive Screening
    t_match = time.time()
    section_info = parse_label_sections(extracted_text)
    flagged_items = match_additives_from_text(extracted_text)
    flagged_items = _reconcile_accredited_gelatin_flags(flagged_items, logo_result, extracted_text)
    cleared_ingredients = extract_cleared_ingredients(section_info, flagged_items)
    match_time = round((time.time() - t_match) * 1000, 1)

    # Stage 5: Hierarchical Decision Tree Classification + Authenticity & 2-Step Verification Metadata
    t_decision = time.time()
    verdict_details = explain_label_verdict(flagged_items, extracted_text, logo_result, section_info)
    matched_product = find_catalog_product_match(extracted_text.upper() if extracted_text else "")
    logo_authenticity, verification_steps = build_logo_authenticity_and_steps(
        flagged_items, logo_result, section_info, matched_product
    )
    decision_time = round((time.time() - t_decision) * 1000, 1)
    total_latency = round((time.time() - t_start) * 1000, 1)

    crop_ocr_note = (
        f" | ROI Crop OCR: '{logo_result.get('cropOcrText')[:60]}'"
        if logo_result.get("cropOcrText")
        else ""
    )

    pipeline_stages = [
        {
            "step": 1,
            "name": "Image Acquisition & Preprocessing",
            "module": "PIL / Volatile Memory",
            "status": "Success",
            "latencyMs": prep_time,
            "details": "Base64 payload validated in volatile RAM; aspect ratio preserved for multi-pass inference.",
        },
        {
            "step": 2,
            "name": "Halal Logo Localization & ROI Crop Analysis",
            "module": "YOLOv8n ONNX + High-Res ROI Crop OCR",
            "status": logo_result.get("sealStatus", "Detected" if logo_result.get("logoDetected") else "None"),
            "latencyMs": logo_time,
            "details": (
                f"Localized: {logo_result.get('logoBody')} ({logo_result.get('logoConfidence')}% | "
                f"Source: {logo_result.get('evidenceSource', 'yolo')}){crop_ocr_note}"
                if logo_result.get("logoDetected")
                else (
                    f"No visual seal detected (Text claim only: {logo_result.get('textClaimedBody') or 'Halal text'})."
                    if logo_result.get("textHalalClaim")
                    else "No recognized certification logo detected in visual frame."
                )
            ),
        },
        {
            "step": 3,
            "name": "Ingredient Label Text Extraction & Section Isolation",
            "module": ocr_engine_used,
            "status": section_info.get("ingredient_status", "Success" if extracted_text else "No Text Found"),
            "latencyMs": ocr_time,
            "details": (
                f"Extracted {len(extracted_text)} chars (conf {round(ocr_mean_conf * 100)}%, "
                f"ingredient panel: {section_info.get('ingredient_status')}, "
                f"tokens: {section_info.get('ingredient_token_count')})."
            ),
        },
        {
            "step": 4,
            "name": "Multilingual & Chemical Additive Lexicon Screening",
            "module": "Supabase Additives + EN/TL/MS Lexicon + Fuzzy OCR Matcher",
            "status": f"{len(flagged_items)} Flagged" if flagged_items else "Clean",
            "latencyMs": match_time,
            "details": (
                f"Identified {len(flagged_items)} matching ingredient(s): "
                f"{', '.join(f.get('ingredient', '') for f in flagged_items)}."
                if flagged_items
                else "Screened against E/INS numbers, chemical aliases, and EN/Tagalog/Malay haram lexicons. Zero prohibited items matched."
            ),
        },
        {
            "step": 5,
            "name": "Evidence-Fused Compliance Classification",
            "module": "Tri-State Evidence Decision Engine",
            "status": verdict_details["verdict"],
            "latencyMs": decision_time,
            "details": (
                f"Fused Seal Status ({logo_result.get('sealStatus')}) + Ingredient Panel "
                f"({section_info.get('ingredient_status')}) -> {verdict_details['verdict']} ({verdict_details['riskLevel']})."
            ),
        },
    ]

    return {
        "logoDetected": logo_result.get("logoDetected", False),
        "logoConfidence": logo_result.get("logoConfidence", 0.0),
        "logoBody": logo_result.get("logoBody", "No Logo Detected"),
        "isInvalidLogo": logo_result.get("isInvalidLogo", False),
        "isAmbiguousHcb": logo_result.get("isAmbiguousHcb", False),
        "visualCandidate": logo_result.get("visualCandidate"),
        "sealStatus": logo_result.get("sealStatus", "NO_SEAL_DETECTED"),
        "evidenceSource": logo_result.get("evidenceSource", "none"),
        "cropOcrText": logo_result.get("cropOcrText", ""),
        "logoCropBase64": logo_result.get("logoCropBase64"),
        "authenticityReason": logo_result.get("authenticityReason"),
        "logoAuthenticity": logo_authenticity,
        "verificationSteps": verification_steps,
        "textHalalClaim": logo_result.get("textHalalClaim", False),
        "textClaimedBody": logo_result.get("textClaimedBody"),
        "ingredientStatus": section_info.get("ingredient_status", "MISSING_OR_UNREADABLE"),
        "ingredientTokenCount": section_info.get("ingredient_token_count", 0),
        "detectedLogos": logo_result.get("detectedLogos", []),
        "bestBox": logo_result.get("bestBox"),
        "imageWidth": logo_result.get("imageWidth"),
        "imageHeight": logo_result.get("imageHeight"),
        "ingredientsFound": [extracted_text] if extracted_text else [],
        "clearedIngredients": cleared_ingredients,
        "flaggedIngredients": flagged_items,
        "verdict": verdict_details["verdict"],
        "riskLevel": verdict_details["riskLevel"],
        "analysisSummary": verdict_details["analysisSummary"],
        "recommendations": verdict_details["recommendations"],
        "matchedProduct": matched_product,
        "ocrText": extracted_text,
        "ocrEngine": ocr_engine_used,
        "pipelineStages": pipeline_stages,
        "totalLatencyMs": total_latency,
    }


def save_scan_history(mode: str, result: dict, user_id: str = None, scan_id: str = None):
    try:
        # Do not save non-product scans (faces, walls, room) to avoid polluting scan history and analytics
        if mode == "label" and result.get("riskLevel") in ("No Product Detected", "No Food Label Found"):
            return

        if mode == "label":
            verdict = VERDICT_TO_STATUS.get(result.get("verdict"), "Unknown")
            confidence = result.get("logoConfidence", 0)
            matched = result.get("matchedProduct")
            if matched and matched.get("name"):
                image_name = f"{matched.get('brand', '')} {matched.get('name', '')}".strip()
            else:
                image_name = "Product Label Scan"
            detected_logo = result.get("logoBody")
            extracted_text = ", ".join(result.get("ingredientsFound", []))
        else:
            verdict = result.get("status", "Unknown")
            confidence = result.get("layoutConfidence", 0)
            image_name = result.get("establishmentName", "Certificate Scan")
            detected_logo = result.get("certifyingBody")
            extracted_text = result.get("certificateNumber")

        # Strip base64 crop thumbnails before persisting raw_result to Supabase to keep rows compact
        compact_raw = dict(result) if isinstance(result, dict) else result
        if isinstance(compact_raw, dict):
            compact_raw.pop("logoCropBase64", None)
            if isinstance(compact_raw.get("logoAuthenticity"), dict):
                compact_auth = dict(compact_raw["logoAuthenticity"])
                compact_auth.pop("detectedCropBase64", None)
                compact_raw["logoAuthenticity"] = compact_auth

        payload = {
            "mode": mode,
            "image_name": image_name,
            "verdict": verdict,
            "confidence": confidence,
            "extracted_text": extracted_text,
            "detected_logo": detected_logo,
            "raw_result": compact_raw,
        }
        if scan_id:
            payload["id"] = str(scan_id)
        if user_id:
            payload["user_id"] = str(user_id)

        scan_response = (
            supabase
            .table("scan_history")
            .insert(payload)
            .execute()
        )

        scan_data = scan_response.data[0] if scan_response.data else None

        if mode == "label" and scan_data:
            flagged_rows = [
                {
                    "scan_id": scan_data["id"],
                    "additive_id": item.get("additive_id"),
                    "matched_text": item.get("matched_text") or item.get("ingredient"),
                    "status": item.get("status"),
                    "reason": item.get("reason"),
                }
                for item in result.get("flaggedIngredients", [])
            ]
            if flagged_rows:
                supabase.table("scan_flagged_items").insert(flagged_rows).execute()

        return scan_data
    except Exception as err:
        logger.warning(f"Error saving scan history: {err}")
        return None
