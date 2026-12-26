/**
 * Industry classifier. Every lead gets one industry, shown in the list filter
 * and the CSV. Works for filing leads (by category or name/goods keywords)
 * and business-registration leads (by NAICS code, license text or name).
 */

export const INDUSTRIES = [
  'Technology & Software',
  'Electronics & Equipment',
  'Apparel & Fashion',
  'Health & Beauty',
  'Food & Beverage',
  'Retail & E-commerce',
  'Home & Garden',
  'Construction & Real Estate',
  'Professional Services',
  'Finance & Insurance',
  'Education & Media',
  'Manufacturing & Industrial',
  'Transport & Logistics',
  'Sports & Entertainment',
  'Other',
];

export const CATEGORY_INDUSTRY = {
  'Electronics & Software': 'Technology & Software',
  'Computer & Software Services': 'Technology & Software',
  Telecommunications: 'Technology & Software',
  Electronics: 'Electronics & Equipment',
  'Lighting & Appliances': 'Home & Garden',
  Machinery: 'Manufacturing & Industrial',
  'Hand Tools': 'Manufacturing & Industrial',
  'Metal Products': 'Manufacturing & Industrial',
  'Rubber & Plastics': 'Manufacturing & Industrial',
  Chemicals: 'Manufacturing & Industrial',
  'Paints & Coatings': 'Manufacturing & Industrial',
  'Material Treatment': 'Manufacturing & Industrial',
  'Lubricants & Fuels': 'Manufacturing & Industrial',
  'Paper & Printing': 'Manufacturing & Industrial',
  Firearms: 'Manufacturing & Industrial',
  'Building Materials': 'Construction & Real Estate',
  'Construction & Repair': 'Construction & Real Estate',
  Furniture: 'Home & Garden',
  'Household Utensils': 'Home & Garden',
  'Floor Coverings': 'Home & Garden',
  Clothing: 'Apparel & Fashion',
  Fabrics: 'Apparel & Fashion',
  'Bags & Leather': 'Apparel & Fashion',
  Jewelry: 'Apparel & Fashion',
  'Lace & Buttons': 'Apparel & Fashion',
  'Ropes & Textiles': 'Apparel & Fashion',
  'Cosmetics & Cleaning': 'Health & Beauty',
  Pharmaceuticals: 'Health & Beauty',
  'Medical & Beauty Services': 'Health & Beauty',
  'Medical Devices': 'Health & Beauty',
  'Staple Foods': 'Food & Beverage',
  'Meat & Processed Foods': 'Food & Beverage',
  'Beer & Non-Alcoholic Drinks': 'Food & Beverage',
  'Wines & Spirits': 'Food & Beverage',
  Tobacco: 'Food & Beverage',
  'Food Services & Hotels': 'Food & Beverage',
  'Agricultural Products': 'Food & Beverage',
  'Advertising & Business': 'Professional Services',
  'Legal & Security Services': 'Professional Services',
  'Insurance & Finance': 'Finance & Insurance',
  'Education & Entertainment': 'Education & Media',
  'Toys & Sports': 'Sports & Entertainment',
  Vehicles: 'Transport & Logistics',
  'Transportation & Travel': 'Transport & Logistics',
};

// NAICS sector (first two digits) -> industry.
const NAICS_INDUSTRY = {
  11: 'Food & Beverage',
  23: 'Construction & Real Estate',
  31: 'Manufacturing & Industrial',
  32: 'Manufacturing & Industrial',
  33: 'Manufacturing & Industrial',
  42: 'Retail & E-commerce',
  44: 'Retail & E-commerce',
  45: 'Retail & E-commerce',
  48: 'Transport & Logistics',
  49: 'Transport & Logistics',
  51: 'Education & Media',
  52: 'Finance & Insurance',
  53: 'Construction & Real Estate',
  54: 'Professional Services',
  55: 'Professional Services',
  56: 'Professional Services',
  61: 'Education & Media',
  62: 'Health & Beauty',
  71: 'Sports & Entertainment',
  72: 'Food & Beverage',
  81: 'Professional Services',
};

const KEYWORDS = [
  [/\b(software|saas|technolog|tech\b|apps?\b|digital|cyber|cloud|web|computer|electronics?|data|it solutions?|analytics|robotics)\b/, 'Technology & Software'],
  [/\b(cloth|apparel|fashion|boutique|wear|tailor|shoes?|jewel|accessor|textile|fabric|boutique)\b/, 'Apparel & Fashion'],
  [/\b(restaurant|cafe|café|coffee|pizza|baker|bakery|foods?|grill|kitchen|catering|bar\b|brew|tavern|deli|juice|ice cream|donut|taco|burger|diner|lounge|pub\b|winery|brewery|distiller|candy|chocolate|bistro|cantina|food truck|grocer|market)\b/, 'Food & Beverage'],
  [/\b(salon|spas?\b|barber|nails?|beauty|cosmetic|skincare|massage|wellness|clinic|medical|dental|dentist|health|pharmacy|therapy|therapist|care\b|caregiver|nursing)\b/, 'Health & Beauty'],
  [/\b(construction|builder|builders|contracting|contractor|remodel|roofing|plumbing|electric(al|ian)?\b|hvac|landscap|paint(ing)?\b|flooring|concrete|masonry|excavat|handyman|realty|real estate|properties|property|homes?\b|development)\b/, 'Construction & Real Estate'],
  [/\b(truck|trucking|transport|logistics|freight|shipping|delivery|courier|taxi|limo|travel|tours?\b|airline|automotive|auto repair|car wash|towing|moving)\b/, 'Transport & Logistics'],
  [/\b(insurance|financial|finance|capital|invest|holdings?\b|bank|credit|mortgage|accounting|bookkeeping|payroll|tax services)\b/, 'Finance & Insurance'],
  [/\b(school|academy|tutor|education|training|learning|media|studio|production|film|music|publish|photograph|creative|entertainment|marketing|advertis)\b/, 'Education & Media'],
  [/\b(sport|athletic|fitness|gym|yoga|recreation|games?\b|toys?\b|golf|dance)\b/, 'Sports & Entertainment'],
  [/\b(manufactur|industr|machine|metal|steel|plastic|chemical|packaging|print|mills?\b|foundry|works\b|fabricat)\b/, 'Manufacturing & Industrial'],
  [/\b(garden|nursery|lawn|pest|cleaning|janitorial|home improvement|interior|decor|furniture|kitchen & bath|appliances?)\b/, 'Home & Garden'],
  [/\b(retail|shop|store|outlet|trading|sales|merchandise|ecommerce|e-commerce|goods|wholesale)\b/, 'Retail & E-commerce'],
  [/\b(law|legal|attorney|lawyer|consult|marketing|advertis|agency|staffing|recruit|management|services|solutions|security|consulting)\b/, 'Professional Services'],
];

function industryFromNaics(naics) {
  const digits = String(naics || '').replace(/\D/g, '');
  if (digits.length < 2) return '';
  return NAICS_INDUSTRY[Number(digits.slice(0, 2))] || '';
}

export function classifyIndustry(text) {
  const value = String(text || '').toLowerCase();
  if (!value.trim()) return '';
  for (const [pattern, industry] of KEYWORDS) {
    if (pattern.test(value)) return industry;
  }
  return '';
}

export function isValidIndustry(value) {
  return INDUSTRIES.includes(value);
}

/** One industry for a lead: an explicit industry, else the category, NAICS or keywords. */
export function leadIndustry(lead) {
  const explicit = String(lead?.industry || '').trim();
  if (isValidIndustry(explicit)) return explicit;
  const fromExplicitText = classifyIndustry(explicit);
  if (fromExplicitText) return fromExplicitText;

  const categories = Array.isArray(lead?.categories) && lead.categories.length
    ? lead.categories.filter(Boolean)
    : String(lead?.category || '')
        .split(/,\s*/)
        .map((label) => label.trim())
        .filter(Boolean);
  for (const label of categories) {
    if (CATEGORY_INDUSTRY[label]) return CATEGORY_INDUSTRY[label];
  }
  const fromCategoryText = classifyIndustry(categories.join(' '));
  if (fromCategoryText) return fromCategoryText;

  const fromNaics = industryFromNaics(lead?.naics);
  if (fromNaics) return fromNaics;

  const fromText = classifyIndustry(
    [lead?.mark, lead?.goodsServices, lead?.basis, lead?.status, lead?.owner].filter(Boolean).join(' '),
  );
  return fromText || 'Other';
}
