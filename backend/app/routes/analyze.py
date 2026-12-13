import uuid
from app.auth import get_optional_current_user
from app.certificate_service import analyze_certificate_image
from app.scan_service import (
    analyze_label_image,
    save_scan_history,
)
from app.schemas.analyze import AnalyzeRequest
from fastapi import APIRouter, BackgroundTasks, Depends

router = APIRouter(tags=["analyze"])


@router.post("/analyze/label")
def analyze_label(
    request: AnalyzeRequest,
    background_tasks: BackgroundTasks,
    user=Depends(get_optional_current_user),
) -> dict:
    user_id = getattr(user, "id", None) or (user.get("id") if isinstance(user, dict) else None)
    result = analyze_label_image(request.imageBase64)
    if result.get("riskLevel") not in ("No Product Detected", "No Food Label Found"):
        scan_id = str(uuid.uuid4())
        result["scan_id"] = scan_id
        background_tasks.add_task(
            save_scan_history,
            "label",
            dict(result),
            str(user_id) if user_id else None,
            scan_id,
        )
    return result


@router.post("/analyze/certificate")
def analyze_certificate(
    request: AnalyzeRequest,
    background_tasks: BackgroundTasks,
    user=Depends(get_optional_current_user),
) -> dict:
    user_id = getattr(user, "id", None) or (user.get("id") if isinstance(user, dict) else None)
    result = analyze_certificate_image(request.imageBase64)
    scan_id = str(uuid.uuid4())
    result["scan_id"] = scan_id
    background_tasks.add_task(
        save_scan_history,
        "certificate",
        dict(result),
        str(user_id) if user_id else None,
        scan_id,
    )
    return result
