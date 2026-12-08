from typing import Optional
from pydantic import BaseModel, Field


class EstablishmentVerifyRequest(BaseModel):
    status: str = Field(..., description="Approval status: 'VERIFIED' or 'REJECTED'")
    admin_notes: Optional[str] = Field(None, description="Administrative audit notes")
    certificate_number: Optional[str] = Field(None, description="Updated certificate number if corrected")
    expiry_date: Optional[str] = Field(None, description="Updated certificate expiry date")
    certifying_body_id: Optional[str] = Field(None, description="Assigned certifying body ID")
    name: Optional[str] = Field(None, description="Corrected establishment name")
    address: Optional[str] = Field(None, description="Corrected establishment address")
    latitude: Optional[float] = Field(None, description="Corrected GPS latitude")
    longitude: Optional[float] = Field(None, description="Corrected GPS longitude")
    type: Optional[str] = Field(None, description="Corrected establishment venue category")
    phone: Optional[str] = Field(None, description="Corrected contact phone")
    source_url: Optional[str] = Field(None, description="Corrected website or social media URL")
    submitter_role: Optional[str] = Field(None, description="Corrected submitter role: 'owner' or 'community'")
    source: Optional[str] = Field(None, description="Corrected submission source label")
    halal_tier: Optional[str] = Field(None, description="Explicit verification tier")
    amenities: Optional[list[str]] = Field(None, description="Updated amenities list")
    menu_highlights: Optional[list[str]] = Field(None, description="Updated menu specialties/dishes")


class ProductVerifyRequest(BaseModel):
    status: str = Field(..., description="Approval status: 'VERIFIED' or 'REJECTED'")
    admin_notes: Optional[str] = Field(None, description="Administrative audit notes")
    name: Optional[str] = Field(None, description="Corrected product name")
    brand: Optional[str] = Field(None, description="Corrected product brand")
    ingredients_summary: Optional[str] = Field(None, max_length=5000, description="Updated product ingredients list")
    certificate_no: Optional[str] = Field(None, description="Updated certificate number if applicable")
    expiry_date: Optional[str] = Field(None, description="Updated certificate expiry date")
    certifying_body_id: Optional[str] = Field(None, description="Assigned certifying body ID")
    halal_tier: Optional[str] = Field(None, description="Product tier: halal_certified, pork_free, vegetarian_vegan, community_listed")


class ReportResolveRequest(BaseModel):
    status: str = Field(..., description="Resolution status: 'resolved' or 'dismissed'")
    resolution_notes: Optional[str] = Field(None, description="Resolution rationale or actions taken")
    suspend_establishment: Optional[bool] = Field(False, description="Flag or suspend establishment if violation confirmed")
