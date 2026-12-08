export const CATEGORIES_BY_TARGET = {
  establishment_certified: [
    'Questionable Halal Certificate',
    'Place Permanently Closed',
    'Wrong Store Details',
    'Non-Halal Food Served',
    'Food Handling Concern',
    'Duplicate Listing',
    'Other',
  ],
  establishment_community: [
    'Place Permanently Closed',
    'Wrong Store Details',
    'Non-Halal Food Served',
    'Food Handling Concern',
    'Misleading Halal Claim',
    'Duplicate Listing',
    'Other',
  ],
  product: [
    'Haram Ingredient Found',
    'Questionable Halal Claim',
    'Wrong Product Details',
    'Product No Longer Sold',
    'Duplicate Listing',
    'Other',
  ],
  scanner: [
    'Wrong Halal Logo Result',
    'Safe Ingredient Marked Haram',
    'Haram Ingredient Missed',
    'Cannot Read Label',
    'Other',
  ],
};

export function getCategoriesForTarget(relatedTo, halalTier) {
  if (relatedTo === 'product') return CATEGORIES_BY_TARGET.product;
  if (relatedTo === 'scanner' || relatedTo === 'logo') return CATEGORIES_BY_TARGET.scanner;
  const tierRaw = String(halalTier || '').trim().toLowerCase();
  if (!tierRaw) return CATEGORIES_BY_TARGET.establishment_certified;
  const isCertified = tierRaw.includes('cert') || tierRaw === 'halal_certified' || tierRaw === 'certified';
  return isCertified ? CATEGORIES_BY_TARGET.establishment_certified : CATEGORIES_BY_TARGET.establishment_community;
}
