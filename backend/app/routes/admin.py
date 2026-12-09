from concurrent.futures import ThreadPoolExecutor
import datetime
import logging
import re
from typing import Optional

from app.auth import require_admin
from app.auto_verification_service import (
    evaluate_establishment_submission,
    evaluate_product_submission,
)
from app.notification_service import notify_user
from app.routes.registry import enrich_establishment_tier
from app.schemas.admin import (
    EstablishmentVerifyRequest,
    ProductVerifyRequest,
    ReportResolveRequest,
)
from app.schemas.registry import (
    AdditiveCreate,
    AdditiveUpdate,
    HcbRegistryCreate,
    HcbRegistryUpdate,
)
from app.supabase_client import supabase
from app.utils.db_helpers import normalize_additive_code
from fastapi import APIRouter, Depends, HTTPException, Query

logger = logging.getLogger(__name__)
router = APIRouter(prefix="/api/v1/admin", tags=["admin"])


def _is_machine_note(text: str) -> bool:
    """True when an admin_notes value was written by the screening engine."""
    if not text:
        return False
    cleaned = text.strip()
    return cleaned.startswith(
        ("FATAL INVARIANT", "AI ", "[AI ", "Classification Tier:")
    )


@router.get("/pending-approvals")
def get_pending_approvals(user: dict = Depends(require_admin)):
    """
    Fetches pending establishment entries, community-submitted products,
    and open user-flagged issue reports for administrative anti-fraud review.
    """
    try:
        # 1. Fetch pending establishments
        est_res = (
            supabase.table("establishments")
            .select("*, certifying_bodies(*)")
            .or_("halal_status.ilike.%pending%,halal_status.ilike.%review%,halal_status.ilike.%needs_review%")
            .order("created_at", desc=True)
            .execute()
        )
        pending_establishments = enrich_establishment_tier(est_res.data or [])

        # If associated products exist, attach them
        if pending_establishments:
            est_ids = [e["id"] for e in pending_establishments if e.get("id")]
            if est_ids:
                try:
                    p_res = (
                        supabase.table("products")
                        .select("id, name, category, status, establishment_id")
                        .in_("establishment_id", est_ids)
                        .execute()
                    )
                    prod_map = {}
                    for p in (p_res.data or []):
                        eid = p.get("establishment_id")
                        if eid:
                            prod_map.setdefault(eid, []).append(p)
                    for e in pending_establishments:
                        existing = prod_map.get(e["id"], [])
                        dishes = e.get("menu_highlights") or []
                        if not dishes:
                            raw_text = e.get('description') or ''
                            m = re.search(r'(?:Dishes|Specialties|Menu):\s*([^|\]\n]+)', raw_text, re.IGNORECASE)
                            if m:
                                raw_dishes = [d.strip() for d in m.group(1).split(',') if d.strip()]
                                dishes = [d for d in raw_dishes if not re.search(r'(?:AI AUDITED|Confidence:|Issues:|FATAL INVARIANT)', d, re.I)]
                                e["menu_highlights"] = dishes
                        if not existing and dishes:
                            e["associated_products"] = [
                                {"id": f"dish-{idx}", "name": d, "category": "Food & Beverage", "status": "PENDING_VERIFICATION"}
                                for idx, d in enumerate(dishes)
                            ]
                        else:
                            e["associated_products"] = existing
                except Exception as p_err:
                    logger.warning("Attaching products to pending establishments failed: %s", p_err)

        # 2. Fetch pending standalone community products (exclude restaurant dishes)
        prod_res = (
            supabase.table("products")
            .select("*, establishments(id, name, city, halal_status)")
            .ilike("status", "%pending%")
            .order("created_at", desc=True)
            .execute()
        )
        pending_products = [
            p for p in (prod_res.data or [])
            if not (p.get("establishment_id") and not p.get("brand") and not p.get("barcode") and not p.get("ingredients_summary"))
        ]

        # 3. Fetch open / reviewing user issue reports
        rep_res = (
            supabase.table("issue_reports")
            .select("*, products(id, name), establishments(id, name, city)")
            .or_("status.eq.open,status.eq.reviewing")
            .order("created_at", desc=True)
            .execute()
        )
        open_reports = rep_res.data or []

        return {
            "success": True,
            "counts": {
                "establishments": len(pending_establishments),
                "products": len(pending_products),
                "reports": len(open_reports),
                "total": len(pending_establishments) + len(pending_products) + len(open_reports),
            },
            "data": {
                "establishments": pending_establishments,
                "products": pending_products,
                "reports": open_reports,
            },
        }
    except Exception as e:
        logger.error("Error fetching pending approvals: %s", e)
        raise HTTPException(status_code=500, detail="Failed to fetch pending approvals")


@router.patch("/establishments/{establishment_id}/verify")
def verify_establishment(
    establishment_id: str,
    payload: EstablishmentVerifyRequest,
    user: dict = Depends(require_admin),
):
    """
    Administrative audit action to approve (VERIFIED) or reject (REJECTED) an establishment.
    Cross-matches issuing HCB credentials and updates audit notes.
    """
    user_id = user.get("id") if isinstance(user, dict) else getattr(user, "id", None)
    status_clean = (payload.status or "").strip().lower().replace(" ", "_").replace("-", "_")
    valid_est_statuses = {
        "verified", "for_renewal", "needs_review", "pending_review",
        "pending_verification", "expired", "flagged", "suspended",
        "rejected", "relocated", "permanently_closed", "demolished", "closed",
        "community_listed", "muslim_owned", "muslim_friendly", "vegetarian_vegan",
    }
    if status_clean not in valid_est_statuses:
        raise HTTPException(
            status_code=400,
            detail="Invalid status. Must be a valid certification, community tier, or lifecycle status.",
        )

    now_iso = datetime.datetime.now(datetime.timezone.utc).isoformat()

    tier_note_map = {
        "muslim_owned": ("muslim_owned", "Community Listed - Muslim-Owned"),
        "community_listed": ("muslim_owned", "Community Listed - Muslim-Owned"),
        "muslim_friendly": ("muslim_friendly", "Community Listed - Muslim-Friendly"),
        "vegetarian_vegan": ("vegetarian_vegan", "Community Listed - Vegetarian / Vegan"),
    }
    notes_str = (payload.admin_notes or "").strip()
    has_admin_notes = payload.admin_notes is not None
    if status_clean in tier_note_map:
        canonical_tier, required_tag = tier_note_map[status_clean]
        tier_marker = f"[Tier: {canonical_tier}]"
        if required_tag.lower() not in notes_str.lower():
            notes_str = f"{required_tag}. {notes_str}".strip(". ")
        if tier_marker.lower() not in notes_str.lower():
            notes_str = f"{tier_marker} {notes_str}".strip()
        db_status = "verified"
    else:
        db_status = status_clean

    is_approval = status_clean in {
        "verified", "community_listed", "muslim_owned",
        "muslim_friendly", "vegetarian_vegan",
    }

    update_fields = {"halal_status": db_status}
    if has_admin_notes or status_clean in tier_note_map:
        # Community tiers always persist their canonical marker so that tier
        # derivation still works on databases without the halal_tier column.
        update_fields["admin_notes"] = notes_str
    if is_approval:
        # verified_at means "approved by a reviewer", not "last touched".
        update_fields["verified_at"] = now_iso
        update_fields["verified_by"] = str(user_id) if user_id else None
    elif status_clean != "for_renewal":
        update_fields["verified_at"] = None
        update_fields["verified_by"] = None

    if payload.certificate_number:
        update_fields["certificate_number"] = payload.certificate_number.strip()
    if payload.expiry_date:
        update_fields["expiry_date"] = payload.expiry_date.strip()
    if payload.certifying_body_id:
        update_fields["certifying_body_id"] = payload.certifying_body_id.strip()
    if payload.name and payload.name.strip():
        update_fields["name"] = payload.name.strip()
    if payload.address and payload.address.strip():
        update_fields["address"] = payload.address.strip()
    if payload.latitude is not None and payload.longitude is not None:
        update_fields["latitude"] = float(payload.latitude)
        update_fields["longitude"] = float(payload.longitude)
    if payload.type and payload.type.strip():
        update_fields["type"] = payload.type.strip()
    if payload.phone and payload.phone.strip():
        update_fields["phone"] = payload.phone.strip()
    if payload.source_url and payload.source_url.strip():
        update_fields["source_url"] = payload.source_url.strip()
    if payload.submitter_role and payload.submitter_role.strip():
        update_fields["submitter_role"] = payload.submitter_role.strip().lower()
    if payload.source and payload.source.strip():
        update_fields["source"] = payload.source.strip()
    if payload.halal_tier:
        update_fields["halal_tier"] = payload.halal_tier.strip().lower()
    elif status_clean in tier_note_map:
        update_fields["halal_tier"] = tier_note_map[status_clean][0]
    elif status_clean == "verified":
        update_fields["halal_tier"] = "halal_certified"

    # Enforce mandatory HCB certificate credentials when approving as Formally Halal Certified
    effective_tier = update_fields.get("halal_tier")
    if db_status == "verified" and effective_tier == "halal_certified":
        existing_est = {}
        try:
            cur_res = (
                supabase.table("establishments")
                .select("certifying_body_id, certificate_number, expiry_date")
                .eq("id", establishment_id)
                .maybe_single()
                .execute()
            )
            existing_est = cur_res.data or {}
        except Exception:
            existing_est = {}

        eff_hcb = update_fields.get("certifying_body_id") or existing_est.get("certifying_body_id")
        eff_cert_no = update_fields.get("certificate_number") or existing_est.get("certificate_number")
        eff_expiry = update_fields.get("expiry_date") or existing_est.get("expiry_date")
        missing_fields = []
        if not eff_hcb:
            missing_fields.append("certifying body")
        if not eff_cert_no or not str(eff_cert_no).strip():
            missing_fields.append("certificate number")
        if not eff_expiry or not str(eff_expiry).strip():
            missing_fields.append("expiry date")
        if missing_fields:
            raise HTTPException(
                status_code=422,
                detail=f"Cannot approve as Halal Certified without: {', '.join(missing_fields)}.",
            )
        try:
            manila_today = datetime.datetime.now(datetime.timezone(datetime.timedelta(hours=8))).date()
            if datetime.date.fromisoformat(str(eff_expiry).strip()[:10]) < manila_today:
                raise HTTPException(
                    status_code=422,
                    detail="Cannot approve as Halal Certified with an expired certificate date.",
                )
        except ValueError:
            raise HTTPException(status_code=422, detail="Invalid certificate expiry date format (YYYY-MM-DD required).")

    if payload.menu_highlights is not None:
        cleaned_dishes = [d.strip() for d in payload.menu_highlights if isinstance(d, str) and d.strip()]
        update_fields["menu_highlights"] = cleaned_dishes
        try:
            cur_est = supabase.table("establishments").select("description").eq("id", establishment_id).maybe_single().execute()
            cur_desc = (cur_est.data or {}).get("description") or ""
            dishes_str = f"Dishes: {', '.join(cleaned_dishes)}"
            if re.search(r'(?:Dishes|Specialties|Menu):\s*[^|\n\]]+', cur_desc, re.I):
                cur_desc = re.sub(r'(?:Dishes|Specialties|Menu):\s*[^|\n\]]+', dishes_str if cleaned_dishes else '', cur_desc, flags=re.I).strip()
            elif cleaned_dishes:
                cur_desc = f"{cur_desc} | {dishes_str}" if cur_desc else dishes_str
            cur_desc = re.sub(r'\s*\|\s*\|\s*', ' | ', cur_desc).strip(' |')
            update_fields["description"] = cur_desc or None
        except Exception as desc_err:
            logger.warning("Updating description dishes notice: %s", desc_err)

    if payload.amenities is not None:
        update_fields["amenities"] = payload.amenities

    try:
        res = (
            supabase.table("establishments")
            .update(update_fields)
            .eq("id", establishment_id)
            .execute()
        )
    except Exception as upd_err:
        err_msg = str(upd_err).lower()
        if "column" in err_msg or "42703" in err_msg or "halal_tier" in err_msg:
            legacy_update = {k: v for k, v in update_fields.items() if k not in {"halal_tier", "amenities", "menu_highlights"}}
            res = (
                supabase.table("establishments")
                .update(legacy_update)
                .eq("id", establishment_id)
                .execute()
            )
        else:
            raise upd_err

    if not res.data:
        raise HTTPException(status_code=404, detail="Establishment not found or update failed")

    # If rejected, clean up any legacy pending dishes so they do not orphan the product queue
    if status_clean == "rejected":
        try:
            supabase.table("products").update({
                "status": "REJECTED",
                "admin_notes": f"Establishment rejected: {notes_str}",
            }).eq("establishment_id", establishment_id).ilike("status", "%pending%").execute()
        except Exception as p_err:
            logger.warning("Cascaded product rejection notice: %s", p_err)

    updated_row = enrich_establishment_tier(res.data)[0]

    submitted_by = res.data[0].get("submitted_by") if res.data else None
    if submitted_by:
        est_name = updated_row.get("name") or "Your establishment"
        if is_approval:
            notify_user(
                submitted_by,
                category="verification",
                title="Establishment approved",
                message=f'"{est_name}" has been verified and published to the directory.',
                entity_type="establishment",
                entity_id=establishment_id,
                action_view="profile",
            )
        elif status_clean in {"rejected", "flagged", "suspended", "expired", "for_renewal"}:
            status_reason = notes_str or "Does not meet verification standards."
            notify_user(
                submitted_by,
                category="verification",
                title="Establishment declined" if status_clean == "rejected" else "Establishment status update",
                message=f'"{est_name}" was marked as {status_clean.replace("_", " ")}. Note - {status_reason}',
                entity_type="establishment",
                entity_id=establishment_id,
                action_view="profile",
            )

    return {
        "success": True,
        "message": f"Establishment marked as {payload.status.upper()}.",
        "data": updated_row,
    }


@router.patch("/products/{product_id}/verify")
def verify_product(
    product_id: str,
    payload: ProductVerifyRequest,
    user: dict = Depends(require_admin),
):
    """
    Administrative audit action to approve (VERIFIED/HALAL) or reject (REJECTED) a community product.
    Preserves granular halal tiers (pork_free, vegetarian_vegan, community_listed) rather than blindly flattening.
    """
    user_id = user.get("id") if isinstance(user, dict) else getattr(user, "id", None)
    status_clean = (payload.status or "").strip().upper().replace(" ", "_").replace("-", "_")
    valid_prod_statuses = {
        "VERIFIED", "REJECTED", "HALAL", "COMMUNITY_LISTED", "DOUBTFUL",
        "EXPIRED", "FOR_RENEWAL", "FLAGGED", "SUSPENDED", "HARAM",
        "PENDING_VERIFICATION", "NEEDS_REVIEW",
    }
    if status_clean not in valid_prod_statuses:
        raise HTTPException(status_code=400, detail="Status must be a valid verification status")

    now_iso = datetime.datetime.now(datetime.timezone.utc).isoformat()

    product_status_display_map = {
        "EXPIRED": "Expired",
        "FOR_RENEWAL": "For Renewal",
        "FLAGGED": "Flagged",
        "SUSPENDED": "Suspended",
        "HARAM": "HARAM",
        "REJECTED": "REJECTED",
        "DOUBTFUL": "DOUBTFUL",
        "PENDING_VERIFICATION": "PENDING_VERIFICATION",
        "NEEDS_REVIEW": "PENDING_VERIFICATION",
    }
    target_status = product_status_display_map.get(status_clean, status_clean)
    target_tier = (payload.halal_tier or "").strip().lower()

    if status_clean in {"VERIFIED", "HALAL"}:
        if not target_tier:
            try:
                curr_p = supabase.table("products").select("halal_tier, status, admin_notes").eq("id", product_id).execute()
                if curr_p.data:
                    target_tier = (curr_p.data[0].get("halal_tier") or "").strip().lower()
                    if not target_tier:
                        notes = (curr_p.data[0].get("admin_notes") or "").lower()
                        if "pork-free" in notes:
                            target_tier = "pork_free"
                        elif "vegetarian" in notes or "vegan" in notes:
                            target_tier = "vegetarian_vegan"
                        elif "community" in notes:
                            target_tier = "community_listed"
                        else:
                            target_tier = "halal_certified"
            except Exception:
                # Fail safe: if the stored tier cannot be read, do not promote a
                # self-declared product to Halal Certified.
                target_tier = "community_listed"

        if target_tier in {"pork_free", "pork_free_declared"}:
            target_tier = "pork_free_declared"
            target_status = "Pork-Free Declared"
        elif target_tier == "vegetarian_vegan":
            target_status = "Vegetarian / Vegan"
        elif target_tier == "community_listed":
            target_status = "COMMUNITY_LISTED"
        elif target_tier == "halal_certified":
            target_status = "Halal"
        else:
            # Never silently promote an unknown/self-declared tier to Halal Certified.
            target_tier = "community_listed"
            target_status = "COMMUNITY_LISTED"

    non_approved_prod_statuses = {
        "REJECTED", "DOUBTFUL", "Expired", "Flagged", "Suspended", "HARAM", "PENDING_VERIFICATION",
    }
    update_fields = {"status": target_status}
    if target_status not in non_approved_prod_statuses:
        # verified_at means "approved by a reviewer", not "last touched".
        update_fields["verified_at"] = now_iso
        update_fields["verified_by"] = str(user_id) if user_id else None
    elif target_status != "For Renewal":
        update_fields["verified_at"] = None
        update_fields["verified_by"] = None
    if target_tier:
        update_fields["halal_tier"] = target_tier
    if payload.admin_notes is not None:
        update_fields["admin_notes"] = payload.admin_notes
    if payload.name and payload.name.strip():
        update_fields["name"] = payload.name.strip()
    if payload.brand is not None and payload.brand.strip():
        update_fields["brand"] = payload.brand.strip()
    if payload.ingredients_summary is not None:
        cleaned_ingredients = payload.ingredients_summary.strip()
        update_fields["ingredients_summary"] = cleaned_ingredients or None
    if payload.certificate_no and payload.certificate_no.strip():
        update_fields["certificate_no"] = payload.certificate_no.strip()
    if payload.expiry_date and payload.expiry_date.strip():
        update_fields["expiry_date"] = payload.expiry_date.strip()
    if payload.certifying_body_id and payload.certifying_body_id.strip():
        update_fields["certifying_body_id"] = payload.certifying_body_id.strip()

    try:
        res = (
            supabase.table("products")
            .update(update_fields)
            .eq("id", product_id)
            .execute()
        )
    except Exception as upd_err:
        err_msg = str(upd_err).lower()
        if "column" in err_msg or "42703" in err_msg or "halal_tier" in err_msg:
            legacy_update = {k: v for k, v in update_fields.items() if k != "halal_tier"}
            res = (
                supabase.table("products")
                .update(legacy_update)
                .eq("id", product_id)
                .execute()
            )
        else:
            raise upd_err

    if not res.data:
        raise HTTPException(status_code=404, detail="Product not found or update failed")

    submitted_by = res.data[0].get("submitted_by") if res.data else None
    if submitted_by:
        prod_name = res.data[0].get("name") or "Your product"
        if target_status in non_approved_prod_statuses or target_status == "For Renewal":
            rej_reason = payload.admin_notes or "Does not meet verification criteria."
            notify_user(
                submitted_by,
                category="verification",
                title="Product review update",
                message=f'"{prod_name}" was marked as {target_status}: {rej_reason}',
                entity_type="product",
                entity_id=product_id,
                action_view="profile",
            )
        else:
            notify_user(
                submitted_by,
                category="verification",
                title="Product approved",
                message=f'"{prod_name}" has been verified and published to the catalog.',
                entity_type="product",
                entity_id=product_id,
                action_view="profile",
            )

    return {
        "success": True,
        "message": f"Product marked as {status_clean}.",
        "data": res.data[0],
    }


@router.patch("/reports/{report_id}/resolve")
def resolve_issue_report(
    report_id: str,
    payload: ReportResolveRequest,
    user: dict = Depends(require_admin),
):
    """
    Administrative moderation action to resolve or dismiss a user-flagged issue report.
    Optionally flags/suspends the establishment if violation is verified.
    """
    user_id = user.get("id") if isinstance(user, dict) else getattr(user, "id", None)
    status_clean = payload.status.strip().lower()
    if status_clean not in ["resolved", "dismissed", "reviewing"]:
        raise HTTPException(
            status_code=400,
            detail="Status must be 'resolved', 'dismissed', or 'reviewing'",
        )

    now_iso = datetime.datetime.now(datetime.timezone.utc).isoformat()

    clean_notes = (payload.resolution_notes or "").strip()
    if status_clean == "dismissed" and not clean_notes:
        clean_notes = "Dismissed by administrator."

    update_fields = {
        "status": status_clean,
        "resolution_notes": clean_notes,
        "resolved_at": now_iso,
        "resolved_by": str(user_id) if user_id else None,
    }

    try:
        res = (
            supabase.table("issue_reports")
            .update(update_fields)
            .eq("id", report_id)
            .execute()
        )
    except Exception as rep_err:
        err_lower = str(rep_err).lower()
        if status_clean == "dismissed" and ("check" in err_lower or "23514" in err_lower or "issue_reports_status_check" in err_lower):
            fallback_notes = clean_notes if clean_notes.lower().startswith("dismissed") else f"Dismissed: {clean_notes}"
            res = (
                supabase.table("issue_reports")
                .update({
                    **update_fields,
                    "status": "resolved",
                    "resolution_notes": fallback_notes,
                })
                .eq("id", report_id)
                .execute()
            )
        else:
            raise

    if not res.data:
        raise HTTPException(status_code=404, detail="Issue report not found or update failed")

    resolved_report = res.data[0]

    if payload.suspend_establishment and resolved_report.get("establishment_id"):
        est_id = resolved_report["establishment_id"]
        try:
            supabase.table("establishments").update({
                "halal_status": "suspended",
                "verified_at": None,
                "verified_by": None,
                "admin_notes": f"Suspended via report #{report_id}: {payload.resolution_notes or ''}",
            }).eq("id", est_id).execute()
        except Exception as s_err:
            logger.warning("Suspending establishment failed: %s", s_err)

    reporter_id = resolved_report.get("user_id")
    if reporter_id:
        rep_subj = resolved_report.get("subject_name") or "Reported item"
        res_notes = (payload.resolution_notes or "").strip()
        is_dismissed = status_clean == "dismissed" or res_notes.lower().startswith("dismissed")
        if is_dismissed:
            cleaned_note = re.sub(r"^dismissed\s*[:\-]?\s*", "", res_notes, flags=re.IGNORECASE).strip()
            notif_title = "Report Dismissed"
            notif_msg = f'Your report regarding "{rep_subj}" was dismissed.'
            if cleaned_note:
                notif_msg += f" Note - {cleaned_note}"
        elif status_clean == "reviewing":
            notif_title = "Report Under Review"
            notif_msg = f'Your report regarding "{rep_subj}" is now under investigation.'
            if res_notes:
                notif_msg += f" Note - {res_notes}"
        else:
            notif_title = "Report Resolved"
            notif_msg = f'Your report regarding "{rep_subj}" was marked as resolved.'
            if res_notes:
                notif_msg += f" Note - {res_notes}"

        notify_user(
            reporter_id,
            category="report",
            title=notif_title,
            message=notif_msg,
            entity_type="issue_report",
            entity_id=report_id,
            action_view="profile",
        )

    return {
        "success": True,
        "message": f"Issue report marked as {status_clean.capitalize()}.",
        "data": resolved_report,
    }


@router.get("/analytics/trends")
def get_analytics_trends(
    interval: Optional[str] = "weekly",
    region: Optional[str] = "all",
    user: dict = Depends(require_admin),
):
    """
    Fetches system-wide usage metrics, most-scanned non-compliant E-numbers,
    and verification statistics across Zamboanga City / Philippines.
    """
    try:
        interval_key = (interval or "weekly").strip().lower()
        cutoff_iso = None
        if interval_key == "daily":
            cutoff_iso = (datetime.datetime.now(datetime.timezone.utc) - datetime.timedelta(days=7)).isoformat()
        elif interval_key == "weekly":
            cutoff_iso = (datetime.datetime.now(datetime.timezone.utc) - datetime.timedelta(days=30)).isoformat()

        def _fetch_scans():
            q = (
                supabase.table("scan_history")
                .select("verdict, created_at, raw_result")
                .order("created_at", desc=True)
                .limit(5000)
            )
            if cutoff_iso:
                q = q.gte("created_at", cutoff_iso)
            return q.execute()

        with ThreadPoolExecutor(max_workers=3) as pool:
            fut_scans = pool.submit(_fetch_scans)
            fut_est = pool.submit(
                lambda: supabase.table("establishments")
                .select("halal_status, expiry_date")
                .execute()
            )
            fut_add = pool.submit(
                lambda: supabase.table("additives")
                .select("code, name, status, source_description")
                .execute()
            )
            scans = fut_scans.result().data or []
            establishments = fut_est.result().data or []
            additives_map = {a["code"].upper(): a for a in (fut_add.result().data or [])}

        total_scans = len(scans)
        verdicts = {"Halal": 0, "Doubtful": 0, "Haram": 0, "Other": 0}
        scans_by_date = {}
        additive_counts = {}

        for scan in scans:
            v = (scan.get("verdict") or "").strip().capitalize()
            v_lower = v.lower()
            if v in verdicts:
                verdicts[v] += 1
            elif "invalid" in v_lower or "expired" in v_lower or "haram" in v_lower or "flag" in v_lower or "prohibit" in v_lower:
                verdicts["Haram"] += 1
            elif "valid" in v_lower or "halal" in v_lower:
                verdicts["Halal"] += 1
            elif "doubt" in v_lower or "yellow" in v_lower or "suspicious" in v_lower:
                verdicts["Doubtful"] += 1
            else:
                verdicts["Other"] += 1

            created_at = scan.get("created_at")
            if created_at:
                date_key = created_at[:10]
                scans_by_date[date_key] = scans_by_date.get(date_key, 0) + 1

            raw = scan.get("raw_result") or {}
            flagged_ingrs = raw.get("flaggedIngredients") or []
            for item in flagged_ingrs:
                ingr_str = item.get("ingredient") if isinstance(item, dict) else str(item)
                e_matches = re.findall(r"E\d+[a-z]?", ingr_str, re.IGNORECASE)
                for code in e_matches:
                    c_upper = code.upper()
                    additive_counts[c_upper] = additive_counts.get(c_upper, 0) + 1

        ranked_additives = []
        for code, count in sorted(additive_counts.items(), key=lambda x: x[1], reverse=True)[:5]:
            ref = additives_map.get(code.upper(), {})
            ranked_additives.append({
                "code": code,
                "name": ref.get("name") or "Chemical Additive",
                "status": ref.get("status") or "Doubtful",
                "source_description": ref.get("source_description") or "Potential animal or synthetic origin",
                "detection_count": count,
            })

        manila_today = datetime.datetime.now(datetime.timezone(datetime.timedelta(hours=8))).date()
        warning_cutoff = manila_today + datetime.timedelta(days=30)
        est_breakdown = {
            "verified": 0,
            "for_renewal": 0,
            "expired": 0,
            "pending_review": 0,
            "flagged": 0,
            "rejected": 0,
        }
        for e in establishments:
            hs = (e.get("halal_status") or "").strip().lower()
            raw_exp = e.get("expiry_date")
            exp_date = None
            if raw_exp:
                try:
                    exp_date = datetime.date.fromisoformat(str(raw_exp).strip()[:10])
                except ValueError:
                    exp_date = None

            is_past_exp = bool(exp_date is not None and exp_date < manila_today)
            is_expiring_soon = bool(exp_date is not None and manila_today <= exp_date <= warning_cutoff)

            if hs in {"rejected", "relocated", "permanently_closed", "demolished", "closed"}:
                est_breakdown["rejected"] += 1
            elif hs in {"flagged", "suspended", "expired"} or (
                hs in {"verified", "halal_certified", "halal", "for_renewal", "renewal"} and is_past_exp
            ):
                est_breakdown["flagged"] += 1
                if hs == "expired" or is_past_exp:
                    est_breakdown["expired"] += 1
            elif hs == "for_renewal":
                est_breakdown["verified"] += 1
                est_breakdown["for_renewal"] += 1
            elif hs in {"verified", "halal_certified", "halal"}:
                est_breakdown["verified"] += 1
                if is_expiring_soon:
                    est_breakdown["for_renewal"] += 1
            else:
                est_breakdown["pending_review"] += 1

        timeline = [
            {"date": k, "scans": v}
            for k, v in sorted(scans_by_date.items())[-14:]
        ]

        return {
            "success": True,
            "data": {
                "totals": {
                    "total_scans": total_scans,
                    "total_establishments": len(establishments),
                    "verdicts": verdicts,
                    "compliance_rate": round((verdicts["Halal"] / total_scans * 100), 1) if total_scans > 0 else 0.0,
                },
                "top_non_compliant_additives": ranked_additives,
                "establishment_breakdown": est_breakdown,
                "timeline": timeline,
                "interval": interval,
            },
        }
    except Exception as e:
        logger.error("Error in analytics trends: %s", e)
        raise HTTPException(status_code=500, detail="Failed to generate analytics trends")


@router.get("/analytics/reports-summary")
def get_reports_summary(
    interval: Optional[str] = "weekly",
    user: dict = Depends(require_admin),
):
    """
    Returns summaries of pending vs. resolved flags and user reports for the selected reporting window.
    """
    try:
        interval_key = (interval or "weekly").strip().lower()
        cutoff_iso = None
        if interval_key == "daily":
            cutoff_iso = (datetime.datetime.now(datetime.timezone.utc) - datetime.timedelta(days=7)).isoformat()
        elif interval_key == "weekly":
            cutoff_iso = (datetime.datetime.now(datetime.timezone.utc) - datetime.timedelta(days=30)).isoformat()

        rep_query = supabase.table("issue_reports").select("status, resolution_notes, issue_type, created_at")
        if cutoff_iso:
            rep_query = rep_query.gte("created_at", cutoff_iso)
        rep_res = rep_query.execute()
        reports = rep_res.data or []

        total = len(reports)
        open_count = 0
        resolved_count = 0
        dismissed_count = 0
        categories = {}

        for r in reports:
            st = (r.get("status") or "").lower()
            notes_lower = (r.get("resolution_notes") or "").strip().lower()
            if st in ["open", "reviewing", "pending"]:
                open_count += 1
            elif st == "dismissed" or (st == "resolved" and notes_lower.startswith("dismissed")):
                dismissed_count += 1
            elif st == "resolved":
                resolved_count += 1
            else:
                open_count += 1

            itype = r.get("issue_type") or "Other Concern"
            categories[itype] = categories.get(itype, 0) + 1

        resolution_rate = round(((resolved_count + dismissed_count) / total * 100), 1) if total > 0 else 0.0

        return {
            "success": True,
            "data": {
                "total_reports": total,
                "open_count": open_count,
                "resolved_count": resolved_count,
                "dismissed_count": dismissed_count,
                "resolution_rate": resolution_rate,
                "categories": categories,
            },
        }
    except Exception as e:
        logger.error("Error in reports summary: %s", e)
        raise HTTPException(status_code=500, detail="Failed to fetch reports summary")


# ==========================================================
# Section 8: Master Additives & HCB Registry Management
# ==========================================================

@router.get("/additives")
def list_admin_additives(
    query: Optional[str] = Query(None, description="Search term for code or name"),
    status: Optional[str] = Query(None, description="Filter by status (Halal, Haram, Doubtful)"),
    origin: Optional[str] = Query(None, description="Filter by origin (Plant, Animal, etc.)"),
    user: dict = Depends(require_admin),
):
    """
    Fetches full chemical additives ledger for administrative master management.
    """
    try:
        req = supabase.table("additives").select("*").order("code")
        if status and status.lower() != "all":
            req = req.eq("status", status)
        if origin and origin.lower() != "all":
            req = req.ilike("origin", f"%{origin}%")
        res = req.execute()
        data = res.data or []
        if query:
            q = query.lower().strip()
            data = [
                a for a in data
                if q in (a.get("code") or "").lower()
                or q in (a.get("name") or "").lower()
                or q in (a.get("source_description") or "").lower()
            ]
        return {"success": True, "data": data}
    except Exception as e:
        logger.error("Failed to fetch additives: %s", e)
        raise HTTPException(status_code=500, detail="Failed to fetch additives")


@router.post("/additives")
def create_admin_additive(additive: AdditiveCreate, user: dict = Depends(require_admin)):
    """
    Adds a new chemical additive record to the Supabase master database.
    """
    payload = {k: v for k, v in additive.model_dump().items() if v is not None}
    if not payload.get("code") or not payload.get("name"):
        raise HTTPException(status_code=400, detail="Additive code and name are required")
    payload["code"] = normalize_additive_code(payload["code"])
    if payload.get("status"):
        st = payload["status"].strip().lower()
        if st in ["halal", "permissible"]:
            payload["status"] = "Halal"
        elif st in ["haram", "prohibited"]:
            payload["status"] = "Haram"
        else:
            payload["status"] = "Doubtful"
    try:
        res = supabase.table("additives").insert(payload).execute()
        if not res.data:
            raise HTTPException(status_code=400, detail="Failed to create additive")
        return {"success": True, "data": res.data[0]}
    except Exception as e:
        logger.error("Failed to create additive: %s", e)
        raise HTTPException(status_code=500, detail="Failed to create additive")


@router.put("/additives/{additive_id}")
@router.patch("/additives/{additive_id}")
def update_admin_additive(additive_id: str, additive: AdditiveUpdate, user: dict = Depends(require_admin)):
    """
    Updates an existing additive record with scientific name, compliance status, or origin.
    """
    payload = {k: v for k, v in additive.model_dump().items() if v is not None}
    if not payload:
        raise HTTPException(status_code=400, detail="No additive fields to update")
    if "code" in payload and payload["code"]:
        payload["code"] = normalize_additive_code(payload["code"])
    if payload.get("status"):
        st = payload["status"].strip().lower()
        if st in ["halal", "permissible"]:
            payload["status"] = "Halal"
        elif st in ["haram", "prohibited"]:
            payload["status"] = "Haram"
        else:
            payload["status"] = "Doubtful"
    try:
        res = supabase.table("additives").update(payload).eq("id", additive_id).execute()
        if not res.data:
            raise HTTPException(status_code=404, detail="Additive not found")
        return {"success": True, "data": res.data[0]}
    except HTTPException:
        raise
    except Exception as e:
        logger.error("Failed to update additive: %s", e)
        raise HTTPException(status_code=500, detail="Failed to update additive")


@router.delete("/additives/{additive_id}")
def delete_admin_additive(additive_id: str, user: dict = Depends(require_admin)):
    """
    Deletes an additive entry from the master chemical database.
    """
    try:
        try:
            supabase.table("scan_flagged_items").update({"additive_id": None}).eq("additive_id", additive_id).execute()
        except Exception as fk_err:
            logger.info("Cascade scan_flagged_items on additive delete: %s", fk_err)
        res = supabase.table("additives").delete().eq("id", additive_id).execute()
        return {"success": True, "data": {"id": additive_id, "deleted": True}}
    except Exception as e:
        logger.error("Failed to delete additive: %s", e)
        raise HTTPException(status_code=500, detail="Failed to delete additive")


@router.get("/hcb-registry")
def list_admin_hcb_registry(
    category: Optional[str] = Query(None, description="Filter by category (Accredited HCB, Government Oversight)"),
    user: dict = Depends(require_admin),
):
    """
    Lists accredited HCBs and regulatory bodies with full accreditation metadata.
    """
    try:
        req = supabase.table("certifying_bodies").select("*").order("category").order("code")
        if category and category.lower() != "all":
            req = req.eq("category", category)
        res = req.execute()
        return {"success": True, "data": res.data or []}
    except Exception as e:
        logger.error("Failed to fetch HCB registry: %s", e)
        raise HTTPException(status_code=500, detail="Failed to fetch HCB registry")


@router.post("/hcb-registry")
def create_admin_hcb_entry(hcb: HcbRegistryCreate, user: dict = Depends(require_admin)):
    """
    Registers a new Halal Certification Body (HCB) or government oversight entity.
    """
    payload = {k: v for k, v in hcb.model_dump().items() if v is not None}
    if not payload.get("name"):
        raise HTTPException(status_code=400, detail="Organization name is required")
    if payload.get("code"):
        payload["code"] = payload["code"].strip().upper()
    try:
        res = supabase.table("certifying_bodies").insert(payload).execute()
        if not res.data:
            raise HTTPException(status_code=400, detail="Failed to create HCB registry entry")
        return {"success": True, "data": res.data[0]}
    except Exception as e:
        logger.error("Failed to create HCB entry: %s", e)
        raise HTTPException(status_code=500, detail="Failed to create HCB entry")


@router.put("/hcb-registry/{hcb_id}")
@router.patch("/hcb-registry/{hcb_id}")
def update_admin_hcb_entry(hcb_id: str, hcb: HcbRegistryUpdate, user: dict = Depends(require_admin)):
    """
    Updates an HCB entry (seal formats, validity periods, registry references).
    """
    payload = hcb.model_dump(exclude_unset=True)
    if not payload:
        raise HTTPException(status_code=400, detail="No HCB fields to update")
    for k, v in list(payload.items()):
        if isinstance(v, str) and not v.strip():
            payload[k] = None
    if payload.get("code"):
        payload["code"] = payload["code"].strip().upper()
    try:
        res = supabase.table("certifying_bodies").update(payload).eq("id", hcb_id).execute()
        if not res.data:
            raise HTTPException(status_code=404, detail="HCB registry entry not found")
        return {"success": True, "data": res.data[0]}
    except HTTPException:
        raise
    except Exception as e:
        logger.error("Failed to update HCB entry: %s", e)
        raise HTTPException(status_code=500, detail="Failed to update HCB entry")


@router.delete("/hcb-registry/{hcb_id}")
def delete_admin_hcb_entry(hcb_id: str, user: dict = Depends(require_admin)):
    """
    Removes an HCB entry from the registry.
    """
    try:
        try:
            supabase.table("products").update({"certifying_body_id": None}).eq("certifying_body_id", hcb_id).execute()
            supabase.table("establishments").update({"certifying_body_id": None}).eq("certifying_body_id", hcb_id).execute()
        except Exception as fk_err:
            logger.info("Cascade certifying_body_id on HCB delete: %s", fk_err)
        res = supabase.table("certifying_bodies").delete().eq("id", hcb_id).execute()
        return {"success": True, "data": {"id": hcb_id, "deleted": True}}
    except Exception as e:
        logger.error("Failed to delete HCB entry: %s", e)
        raise HTTPException(status_code=500, detail="Failed to delete HCB entry")


# ---------------------------------------------------------------------------
# Automated AI Verification Endpoints
# ---------------------------------------------------------------------------

@router.post("/establishments/{establishment_id}/auto-verify")
def auto_verify_establishment_endpoint(
    establishment_id: str,
    auto_approve: bool = Query(True, description="Automatically mark as VERIFIED if all certification invariants pass"),
    user: dict = Depends(require_admin),
):
    """
    Triggers the AI Automated Verification Engine for a specific establishment submission.
    Performs OCR on the certificate image, validates against accredited HCB registries,
    and updates or auto-approves the submission.
    """
    res = supabase.table("establishments").select("*, certifying_bodies(*)").eq("id", establishment_id).execute()
    if not res.data:
        raise HTTPException(status_code=404, detail="Establishment not found")

    est = res.data[0]
    eval_result = evaluate_establishment_submission(est)

    existing_notes = (est.get("admin_notes") or "").strip()
    update_fields = {}
    if not existing_notes or _is_machine_note(existing_notes):
        update_fields["admin_notes"] = eval_result["admin_notes"]
    elif eval_result["admin_notes"] not in existing_notes:
        update_fields["admin_notes"] = f"{existing_notes}\n\nAI screening: {eval_result['admin_notes']}"
    if eval_result.get("certificate_number") and not est.get("certificate_number"):
        update_fields["certificate_number"] = eval_result["certificate_number"]
    if eval_result.get("expiry_date") and not est.get("expiry_date"):
        update_fields["expiry_date"] = eval_result["expiry_date"]
    if eval_result.get("certifying_body_id") and not est.get("certifying_body_id"):
        update_fields["certifying_body_id"] = eval_result["certifying_body_id"]

    now_iso = datetime.datetime.now(datetime.timezone.utc).isoformat()

    user_id = user.get("id") if isinstance(user, dict) else getattr(user, "id", None)
    admin_uuid = str(user_id) if user_id else None

    can_approve_est = bool(eval_result.get("is_auto_approved"))

    if auto_approve and can_approve_est:
        update_fields["halal_status"] = "verified"
        update_fields["halal_tier"] = "halal_certified"
        update_fields["verified_at"] = now_iso
        update_fields["verified_by"] = admin_uuid
        eval_result["is_auto_approved"] = True
        # Do NOT cascade-approve pending products here: each product is a separate
        # submission that must pass its own screening before publication.

    if update_fields:
        supabase.table("establishments").update(update_fields).eq("id", establishment_id).execute()

    updated_res = supabase.table("establishments").select("*, certifying_bodies(*)").eq("id", establishment_id).execute()
    updated_row = enrich_establishment_tier(updated_res.data)[0] if updated_res.data else est

    if eval_result.get("is_auto_approved") and est.get("submitted_by"):
        notify_user(
            est["submitted_by"],
            category="verification",
            title="Establishment auto-verified",
            message=f'"{est.get("name", "Your establishment")}" has been verified via AI audit.',
            entity_type="establishment",
            entity_id=establishment_id,
            action_view="profile",
        )

    return {
        "success": True,
        "is_auto_approved": eval_result["is_auto_approved"],
        "score": eval_result["score"],
        "evaluation": eval_result,
        "data": updated_row,
    }


@router.post("/products/{product_id}/auto-verify")
def auto_verify_product_endpoint(
    product_id: str,
    auto_approve: bool = Query(True, description="Automatically mark as VERIFIED if all certification and additive invariants pass"),
    user: dict = Depends(require_admin),
):
    """
    Triggers the AI Automated Verification Engine for a specific community product submission.
    Screens chemical additives, runs YOLOv8 logo detection, and cross-checks certifying body credentials.
    """
    res = supabase.table("products").select("*, certifying_bodies(*)").eq("id", product_id).execute()
    if not res.data:
        raise HTTPException(status_code=404, detail="Product not found")

    prod = res.data[0]
    eval_result = evaluate_product_submission(prod)

    existing_notes = (prod.get("admin_notes") or "").strip()
    update_fields = {}
    if not existing_notes or _is_machine_note(existing_notes):
        update_fields["admin_notes"] = eval_result["admin_notes"]
    elif eval_result["admin_notes"] not in existing_notes:
        update_fields["admin_notes"] = f"{existing_notes}\n\nAI screening: {eval_result['admin_notes']}"
    if eval_result.get("certificate_no") and not prod.get("certificate_no"):
        update_fields["certificate_no"] = eval_result["certificate_no"]
    if eval_result.get("expiry_date") and not prod.get("expiry_date"):
        update_fields["expiry_date"] = eval_result["expiry_date"]
    if eval_result.get("certifying_body_id") and not prod.get("certifying_body_id"):
        update_fields["certifying_body_id"] = eval_result["certifying_body_id"]

    now_iso = datetime.datetime.now(datetime.timezone.utc).isoformat()
    user_id = user.get("id") if isinstance(user, dict) else getattr(user, "id", None)
    admin_uuid = str(user_id) if user_id else None

    can_approve_prod = bool(eval_result.get("is_auto_approved"))

    if auto_approve and can_approve_prod:
        approved_status = "Halal" if eval_result["status"] in {"PENDING_VERIFICATION", "VERIFIED"} else eval_result["status"]
        update_fields["status"] = approved_status
        update_fields["halal_tier"] = eval_result.get("halal_tier") or "halal_certified"
        update_fields["verified_at"] = now_iso
        update_fields["verified_by"] = admin_uuid
        eval_result["is_auto_approved"] = True

    if update_fields:
        try:
            supabase.table("products").update(update_fields).eq("id", product_id).execute()
        except Exception as upd_err:
            if "halal_tier" in str(upd_err).lower() or "42703" in str(upd_err):
                supabase.table("products").update(
                    {k: v for k, v in update_fields.items() if k != "halal_tier"}
                ).eq("id", product_id).execute()
            else:
                raise

    updated_res = supabase.table("products").select("*, certifying_bodies(*)").eq("id", product_id).execute()

    if eval_result.get("is_auto_approved") and prod.get("submitted_by"):
        notify_user(
            prod["submitted_by"],
            category="verification",
            title="Product auto-verified",
            message=f'"{prod.get("name", "Your product")}" has been verified via AI screening.',
            entity_type="product",
            entity_id=product_id,
            action_view="profile",
        )

    return {
        "success": True,
        "is_auto_approved": eval_result["is_auto_approved"],
        "score": eval_result["score"],
        "evaluation": eval_result,
        "data": updated_res.data[0] if updated_res.data else prod,
    }


@router.post("/auto-verify-all")
def auto_verify_all_pending(
    auto_approve: bool = Query(True, description="Automatically approve submissions that satisfy all strict verification invariants"),
    user: dict = Depends(require_admin),
):
    """
    Batch administrative action: runs AI verification across all pending establishments and products.
    Auto-approves qualifying submissions and flags dubious or expired ones for manual inspection.
    """
    est_res = (
        supabase.table("establishments")
        .select("*, certifying_bodies(*)")
        .or_("halal_status.ilike.%pending%,halal_status.ilike.%review%,halal_status.ilike.%needs_review%")
        .execute()
    )
    pending_establishments = est_res.data or []

    approved_est_count = 0
    audited_est_count = 0

    now_iso = datetime.datetime.now(datetime.timezone.utc).isoformat()
    user_id = user.get("id") if isinstance(user, dict) else getattr(user, "id", None)
    admin_uuid = str(user_id) if user_id else None

    for est in pending_establishments:
        try:
            eval_res = evaluate_establishment_submission(est)
            audited_est_count += 1

            existing_notes = (est.get("admin_notes") or "").strip()
            update_fields = {}
            if not existing_notes or _is_machine_note(existing_notes):
                update_fields["admin_notes"] = eval_res["admin_notes"]
            elif eval_res["admin_notes"] not in existing_notes:
                update_fields["admin_notes"] = f"{existing_notes}\n\nAI screening: {eval_res['admin_notes']}"
            if eval_res.get("certificate_number") and not est.get("certificate_number"):
                update_fields["certificate_number"] = eval_res["certificate_number"]
            if eval_res.get("expiry_date") and not est.get("expiry_date"):
                update_fields["expiry_date"] = eval_res["expiry_date"]
            if eval_res.get("certifying_body_id") and not est.get("certifying_body_id"):
                update_fields["certifying_body_id"] = eval_res["certifying_body_id"]

            can_approve_est = bool(eval_res.get("is_auto_approved"))

            if auto_approve and can_approve_est:
                update_fields["halal_status"] = "verified"
                update_fields["halal_tier"] = "halal_certified"
                update_fields["verified_at"] = now_iso
                update_fields["verified_by"] = admin_uuid
                approved_est_count += 1

            if update_fields:
                supabase.table("establishments").update(update_fields).eq("id", est["id"]).execute()
                if auto_approve and can_approve_est and est.get("submitted_by"):
                    notify_user(
                        est["submitted_by"],
                        category="verification",
                        title="Establishment approved",
                        message=f'"{est.get("name", "Your establishment")}" has been verified via AI audit.',
                        entity_type="establishment",
                        entity_id=est["id"],
                        action_view="profile",
                    )
        except Exception as e:
            logger.error("Error auto-verifying establishment %s: %s", est.get("id"), e)

    prod_res = (
        supabase.table("products")
        .select("*, certifying_bodies(*)")
        .ilike("status", "%pending%")
        .execute()
    )
    pending_products = [
        p for p in (prod_res.data or [])
        if not (p.get("establishment_id") and not p.get("brand") and not p.get("barcode") and not p.get("ingredients_summary"))
    ]

    approved_prod_count = 0
    audited_prod_count = 0

    for prod in pending_products:
        try:
            eval_res = evaluate_product_submission(prod)
            audited_prod_count += 1

            existing_notes = (prod.get("admin_notes") or "").strip()
            update_fields = {}
            if not existing_notes or _is_machine_note(existing_notes):
                update_fields["admin_notes"] = eval_res["admin_notes"]
            elif eval_res["admin_notes"] not in existing_notes:
                update_fields["admin_notes"] = f"{existing_notes}\n\nAI screening: {eval_res['admin_notes']}"
            if eval_res.get("certificate_no") and not prod.get("certificate_no"):
                update_fields["certificate_no"] = eval_res["certificate_no"]
            if eval_res.get("expiry_date") and not prod.get("expiry_date"):
                update_fields["expiry_date"] = eval_res["expiry_date"]
            if eval_res.get("certifying_body_id") and not prod.get("certifying_body_id"):
                update_fields["certifying_body_id"] = eval_res["certifying_body_id"]

            can_approve_prod = bool(eval_res.get("is_auto_approved"))

            if auto_approve and can_approve_prod:
                approved_status = "Halal" if eval_res["status"] in {"PENDING_VERIFICATION", "VERIFIED"} else eval_res["status"]
                update_fields["status"] = approved_status
                update_fields["halal_tier"] = eval_res.get("halal_tier") or "halal_certified"
                update_fields["verified_at"] = now_iso
                update_fields["verified_by"] = admin_uuid
                approved_prod_count += 1

            if update_fields:
                try:
                    supabase.table("products").update(update_fields).eq("id", prod["id"]).execute()
                except Exception as upd_err:
                    if "halal_tier" in str(upd_err).lower() or "42703" in str(upd_err):
                        supabase.table("products").update(
                            {k: v for k, v in update_fields.items() if k != "halal_tier"}
                        ).eq("id", prod["id"]).execute()
                    else:
                        raise
                if auto_approve and can_approve_prod and prod.get("submitted_by"):
                    notify_user(
                        prod["submitted_by"],
                        category="verification",
                        title="Product approved",
                        message=f'"{prod.get("name", "Your product")}" has been verified via AI screening.',
                        entity_type="product",
                        entity_id=prod["id"],
                        action_view="profile",
                    )
        except Exception as e:
            logger.error("Error auto-verifying product %s: %s", prod.get("id"), e)

    msg = (
        f"Auto-checked {audited_est_count} establishments and {audited_prod_count} products for admin review."
        if not auto_approve
        else f"Processed {audited_est_count} establishments ({approved_est_count} auto-approved) and {audited_prod_count} products ({approved_prod_count} auto-approved)."
    )
    return {
        "success": True,
        "message": msg,
        "summary": {
            "establishments_audited": audited_est_count,
            "establishments_approved": approved_est_count,
            "products_audited": audited_prod_count,
            "products_approved": approved_prod_count,
        },
    }


@router.post("/sync-expirations")
def sync_certificate_expirations(
    warning_days: int = Query(30, ge=1, le=90),
    user: dict = Depends(require_admin),
):
    """Run an immediate certificate expiration & renewal check and return updated counts."""
    try:
        res = supabase.rpc(
            "admin_sync_certificate_expirations",
            {"p_warning_days": warning_days},
        ).execute()
        summary = res.data if isinstance(res.data, dict) else {}
        return {
            "success": True,
            "summary": summary,
        }
    except Exception as exc:
        logger.error("Failed to sync certificate expirations: %s", exc)
        raise HTTPException(status_code=500, detail="Could not run expiration sync")
