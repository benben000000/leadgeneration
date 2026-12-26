/**
 * Industry classifier. Every lead gets one industry, shown in the list filter
 * and the CSV. Works for filing leads (by category or name/goods keywords)
 * and business-registration leads (by NAICS code, license text or name).
 *
 * Keyword lists are kept in sync with scraper/scrape_registry.py.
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
  'Nonprofit & Community',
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

// First matching rule wins, so put specific words before general ones.
// Every part matches a whole word or a word stem (\w*), because the pattern
// is wrapped in \b(...)\b: a bare stem like "consult" would miss "consulting".
const KEYWORDS = [
  [/\b(software|saas|technolog\w*|tech\b|apps?\b|digital\w*|cyber\w*|cloud\w*|websites?|web design\w*|web development|computer\w*|electronics?|analytics|robotic\w*|telecom\w*|wireless|communication\w*|automation|networks?|data\b)\b/, 'Technology & Software'],
  [/\b(cloth\w*|apparel|fashion\w*|boutiques?|wear\b|activewear|swimwear|underwear|kidswear|sportswear|outerwear|tailor\w*|shoes?|jewel\w*|accessor\w*|textile\w*|fabric\w*|garment\w*|embroider\w*|uniforms?|streetwear|t-shirts?)\b/, 'Apparel & Fashion'],
  [/\b(foundation\w*|non-?profits?|not-?for-?profit\w*|charit\w*|churches?|ministr\w*|ministry|parish\w*|temples?|synagogues?|mosques?|congregation\w*|diocese\w*|missions?\b|missionar\w*|society|societies|association\w*|league\w*|booster\w*|scholarship\w*|pta\b|community\w*|christian\w*|baptist\w*|catholic\w*|methodist\w*|lutheran\w*|presbyterian\w*|pentecostal\w*|evangelical\w*|jewish|islamic|buddhist\w*|faith\w*|gospel|tabernacle\w*|fellowship\w*|outreach|relief\b|civic\w*|volunteer\w*|veterans?\b|raffles?|fundrais\w*|friends of|chapters?\b)\b/, 'Nonprofit & Community'],
  [/\b(restaurants?|cafes?|cafés?|coffee\w*|pizzas?|pizzerias?|baker\w*|bakery|bakeries|baking|bakes?|baked goods|foods?|foodservice|grills?|grilled|kitchens?|catering|caterers?|bars?\b|brews?\b|brewer\w*|brewing|taverns?\b|delis?\b|juices?|ice cream|donuts?|doughnuts?|tacos?|taquerias?|burgers?|diners?\b|lounges?|pubs?\b|winer\w*|wines?\b|distiller\w*|spirits?\b|liquor\w*|candy|chocolat\w*|confection\w*|bistros?|cantinas?|food trucks?|grocers?|grocery|groceries|markets?|supermarkets?|convenience|eater\w*|bbq|barbecue\w*|smokehouse|creamery|dairy|farms?\b|ranches?|ranching|cattle|livestock|horses?|orchard\w*|apiary|honey|beverag\w*|drinks?\b|smoothies?|sushi|noodles?|pho\b|hibachi|cuisine|seafood|meats?\b|butcher\w*|produce|chickens?|wings?\b|desserts?|sweets?\b|fudge|popcorn|snacks?|hospitality|hotels?|inn\b|inns\b|motels?|bed and breakfast|lodging|resorts?|teas?\b|buffet\w*|steakhouses?|trattorias?|ramen|dumplings?|teriyaki|shawarma|kebabs?|gyros?\b|curry|biryani|cupcakes?|gelato|frozen yogurt|patisserie|bagels?|sandwich\w*|boba|wok\b|pancakes?|waffles?|creams?\b|yogurt)\b/, 'Food & Beverage'],
  [/\b(salons?|spas?\b|barbers?|barbershops?|nails?\b|beaut\w*|cosmetic\w*|skincare|skin care|skin\b|massage\w*|wellness|clinics?|medical\w*|dental\w*|dentist\w*|dentistry|orthodont\w*|health\w*|healthcare|pharma\w*|pharmac\w*|therap\w*|counseling|counselling|psychiatr\w*|psycholog\w*|behavioral\w*|mental\b|rehab\w*|hospice|assisted living|senior living|senior care|home care|care\b|cares\b|caregiv\w*|nursing|nurses?|aesthetics?|lash\w*|brows?\b|hair\w*|tattoo\w*|acupunctur\w*|chiro\w*|nutrition\w*|vitamins?|supplements?|optical\w*|vision\w*|hearing\w*|physical therapy|midwif\w*|doulas?|mft\b|lmhc|lcsw|lmft|pediatric\w*|optometry|optometrist\w*|dermatolog\w*|med ?spa|medspa)\b/, 'Health & Beauty'],
  [/\b(construction\w*|builders?|build\w*|building\w*|contract(?:ing|ors?|ed)\b|contractor\w*|remodel\w*|renovat\w*|roofing|roofers?|roof\b|plumb\w*|electric(?:al|ian|ians)?\b|hvac|heating|cooling|air condition\w*|mechanical\w*|landscap\w*|paint(?:ing|ers?)?\b|flooring|concrete|masonry|excavat\w*|handyman|realty|real estate|propert(?:y|ies)|estates?\b|homes?\b|apartments?|residences?|housing|rentals?|renting|leasing|acres\b|lands?\b|develop\w*\b|carpentr\w*|carpentry|drywall|paving|pools?\b|irrigation|residential\w*|fences?\b|fencing|siding|gutters?|maintenance|repairs?\b|repairing|install(?:ation|ers?|ing)?\b|demolition|trees?\b|arborist\w*|restoration|inspections?\b)\b/, 'Construction & Real Estate'],
  [/\b(trucks?|trucking|transport\w*|logistics|freight\w*|shipping|deliver\w*|couriers?|taxis?|limos?\b|limousines?|chauffeur\w*|shuttles?|travel\w*|tours?\b|airlines?|aviation|flights?\b|marine\b|boats?\b|yachts?|charters?|automotive|autos?\b|motors?\b|dealerships?|tires?\b|collision|detail(?:ing|ers?)\b|car wash\w*|towing|movers?\b|moving\b|relocation\w*|hauling|haulers?|carting|dispatch\w*|distribution|warehous\w*|fulfillment|rides?\b|rideshare|parking|cargo\w*|mobility|fleets?\b|trans\b|garages?\b|express\b|self storage|mini storage)\b/, 'Transport & Logistics'],
  [/\b(insur\w*|financ\w*|financial\w*|capital\b|invest\w*|holdings?|holdco\w*|banks?\b|banking|credit\w*|mortgag\w*|accounting|accountants?|bookkeep\w*|payroll|tax(?:es|ation)?\b|tax services?|audit\w*|advis(?:ory|ors?|ers?|ing)\b|wealth\w*|assets?\b|equit(?:y|ies)|funds?\b|funding|trusts?\b|lending|lenders?|loans?\b|billing|debt collect\w*|collection agency|merchant\w*|payment\w*|fintech|crypto\w*|bitcoin|estate planning|ventures?\b)\b/, 'Finance & Insurance'],
  [/\b(schools?|academ(?:y|ies)|tutor\w*|educat\w*|training|learn\w*|child ?care|day ?care|montessori|preschool\w*|microschool\w*|colleges?|institutes?|universit\w*|media\b|studios?\b|production\w*|film\w*|music\w*|publish\w*|press\b|podcast\w*|radio\b|broadcast\w*|news\b|photograph\w*|creative\w*|arts?\b|galler(?:y|ies)|theat(?:er|re|ers?)\b|entertainment|cinemas?|movies?|imprints?|recording\w*|records\b)\b/, 'Education & Media'],
  [/\b(sports?\b|sporting|athletic\w*|fitness|gyms?\b|yoga\w*|recreation\w*|games?\b|toys?\b|golf\w*|danc\w*|clubs?\b|esports?|gaming|arcades?|bowling|skating|skate\w*|martial|karate|boxing|climbing|playground\w*|karaoke|night ?clubs?|casinos?|racing|motorsports?\b|adventures?|archery|billiards)\b/, 'Sports & Entertainment'],
  [/\b(manufactur\w*|industr\w*|mfg|machin\w*|metals?\b|steel\w*|aluminum|plastic\w*|chemical\w*|packaging|print(?:ing|ers?|s)?\b|labels?\b|mills?\b|foundr(?:y|ies)|works\b|fabricat\w*|weld\w*|machining|tools?\b|tooling|assembly|bottl\w*|roast\w*|woodwork\w*|cabinet\w*|upholst\w*|energy\b|solar\w*|utilit(?:y|ies)|oils?\b|gas\b|mining|quarr(?:y|ies)|lumber\w*|sawmill\w*|signage|signs?\b|glass\w*|precast)\b/, 'Manufacturing & Industrial'],
  [/\b(gardens?|gardening|nurser(?:y|ies)|lawn\w*|pest\w*|clean\w*|maid\w*|housekeep\w*|janitor\w*|home improvement|interior\w*|decor\w*|furniture|appliances?|carpet\w*|blinds|shades|lighting|(?:home|closet|office|professional|business) organiz\w*|organizing|organizers?\b|junk|removals?\b|preservation)\b/, 'Home & Garden'],
  [/\b(retail\w*|shops?\b|stores?\b|outlets?\b|marts?\b|trad(?:e|ing)\b|commerce|wholesale\w*|suppl(?:y|ies)\b|merchandise|goods\b|gifts?\b|variety\b|emporium|mercantile|collectibles?|antiques?|thrift\w*|consign\w*|dispensar(?:y|ies)|cannabis|vapes?|vaping|smoke\b|tobacco\w*|e-?commerce|online\b|auction\w*|pawn\w*|peddlers?|pets?\b|sales\b|resale|comics?|books?\b|imports?\b|exports?\b|exim\b|impex\b)\b/, 'Retail & E-commerce'],
  [/\b(laws?\b|lawyers?|law firms?|law offices?|law group|legal\w*|attorney\w*|consult\w*|marketing|advertis\w*|agenc(?:y|ies)|staffing|recruit\w*|management|services?|solutions?|security|notar\w*|translat\w*|interpret\w*|investigat\w*|detective\w*|patrol\w*|guards?\b|design\w*|coach\w*|events?\b|planning|partners?\b|associates?\b|strateg\w*|collective|engineering|research\w*|locksmith\w*)\b/, 'Professional Services'],
];

// A business named like a street address ("118 Battery Ave LLC") usually holds property.
const ADDRESS_NAME = /^\d+[a-z]?\s+.*\b(st|street|ave|avenue|rd|road|blvd|boulevard|dr|drive|ln|lane|way|pl|place|ct|court|ter|terrace|hwy|highway|pkwy|parkway|cir|circle|loop|trail|trl|sq|square)\b[\s,.]*(llc|inc|ltd|corp|limited liability company)?\.?$/i;

// Entity types that say the company is a nonprofit.
const NONPROFIT_ENTITY = /non-?profit|not-?for-?profit|charit|religious/i;

// Texas alcohol license rows carry a short code (BG, MB, P, ...) in basis, not a name keyword.
const TX_ALCOHOL_CODE = /^[A-Z]{1,2}$/;


function industryFromNaics(naics) {
  const digits = String(naics || '').replace(/\D/g, '');
  if (digits.length < 2) return '';
  if (digits.startsWith('813')) return 'Nonprofit & Community';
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

/**
 * One industry for a lead. An explicit, non-"Other" industry wins; otherwise
 * the category, NAICS code, license text and name keywords decide.
 */
export function leadIndustry(lead) {
  const explicit = String(lead?.industry || '').trim();
  if (isValidIndustry(explicit) && explicit !== 'Other') return explicit;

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

  if (NONPROFIT_ENTITY.test(String(lead?.ownerEntity || ''))) return 'Nonprofit & Community';

  // Texas alcohol license rows carry a short code (BG, MB, P, ...) in basis, not a name keyword.
  // It is a direct signal, so it wins over words in the owner name.
  if (lead?.source === 'REGISTRY' && /^REG-TX-/.test(String(lead?.serial || '')) && TX_ALCOHOL_CODE.test(String(lead?.basis || ''))) {
    return 'Food & Beverage';
  }

  const fromText = classifyIndustry(
    [lead?.mark, lead?.owner, lead?.goodsServices, lead?.basis, lead?.status].filter(Boolean).join(' '),
  );
  if (fromText) return fromText;

  if (lead?.source === 'REGISTRY' && ADDRESS_NAME.test(String(lead?.mark || '').trim())) {
    return 'Construction & Real Estate';
  }
  return 'Other';
}
