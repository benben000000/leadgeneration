/**
 * Contact rules for a lead. No imports, so the store and the views can both
 * use these helpers without a circular import.
 *
 * A lead is kept only when we can contact it: it needs an email or a phone.
 * Leads with no contact are not saved, listed, exported or synced.
 * Same rule as has_contact() in scraper/scrape_registry.py.
 */

export function leadEmails(lead) {
  const list = Array.isArray(lead?.emails) && lead.emails.length ? lead.emails : [lead?.email].filter(Boolean);
  return [...new Set(list.filter((email) => String(email || '').trim()))];
}

export function leadPhones(lead) {
  const list = Array.isArray(lead?.phones) && lead.phones.length ? lead.phones : [lead?.phone].filter(Boolean);
  return [...new Set(list.filter((phone) => String(phone || '').trim()))];
}

export function leadHasEmail(lead) {
  return leadEmails(lead).length > 0;
}

export function leadHasPhone(lead) {
  return leadPhones(lead).length > 0;
}

export function leadHasContact(lead) {
  return leadHasEmail(lead) || leadHasPhone(lead);
}
