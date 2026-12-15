// Spoken kitchen announcements (English + Hindi). Pure functions so they can be tested without a browser.

const EN = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve', 'thirteen', 'fourteen', 'fifteen', 'sixteen', 'seventeen', 'eighteen', 'nineteen', 'twenty'];
const HI = ['शून्य', 'एक', 'दो', 'तीन', 'चार', 'पाँच', 'छह', 'सात', 'आठ', 'नौ', 'दस', 'ग्यारह', 'बारह', 'तेरह', 'चौदह', 'पंद्रह', 'सोलह', 'सत्रह', 'अठारह', 'उन्नीस', 'बीस'];

/** 0-20 as words; anything larger is read as digits (both voices handle those). */
export function numberWord(n, lang = 'en') {
  const i = Number(n);
  if (Number.isInteger(i) && i >= 0 && i <= 20) return (lang === 'hi' ? HI : EN)[i];
  return String(n);
}

const SIZE_HI = { small: 'स्मॉल', medium: 'मीडियम', large: 'लार्ज', regular: 'रेगुलर', half: 'हाफ', full: 'फुल' };

const list = (parts, lang) => {
  const p = parts.filter(Boolean);
  if (p.length <= 1) return p[0] || '';
  const and = lang === 'hi' ? 'और' : 'and';
  return `${p.slice(0, -1).join(', ')} ${and} ${p[p.length - 1]}`;
};

function itemPhrase(item, lang) {
  const qty = numberWord(item.quantity, lang);
  const size = item.size ? (lang === 'hi' ? SIZE_HI[String(item.size).toLowerCase()] || item.size : String(item.size).toLowerCase()) : '';
  const name = lang === 'hi' && item.nameHi ? item.nameHi : item.name;
  const extras = (item.addOns || []).filter(Boolean);
  let phrase = [qty, size, name].filter(Boolean).join(' ');
  if (extras.length) phrase += lang === 'hi' ? ` ${list(extras, lang)} के साथ` : ` with ${list(extras, lang)}`;
  if (item.notes) phrase += lang === 'hi' ? `, ध्यान दें ${item.notes}` : `, note: ${item.notes}`;
  return phrase;
}

const KIND = { takeaway: ['a takeaway order', 'टेकअवे ऑर्डर'], counter: ['a counter order', 'काउंटर ऑर्डर'], delivery: ['a delivery order', 'डिलीवरी ऑर्डर'] };
/** Orders without a table (takeaway, counter, delivery) are announced by kind, never by a table number. */
const noTable = (orderType, tableNumber) => orderType && orderType !== 'dine_in' && (tableNumber === undefined || tableNumber === null) && KIND[orderType];

/** `items` are ticket items from one or several stations of the same order. */
export function newOrderText({ tableNumber, orderType, items, specialInstructions }, lang = 'en') {
  const kind = noTable(orderType, tableNumber);
  const table = numberWord(tableNumber, lang);
  const listed = list(items.map((i) => itemPhrase(i, lang)), lang);
  const what = lang === 'en' ? listed.charAt(0).toUpperCase() + listed.slice(1) : listed;
  if (lang === 'hi') {
    const extra = specialInstructions ? ` विशेष निर्देश: ${specialInstructions}।` : '';
    if (kind) return `किचन स्टाफ ध्यान दें। नया ${kind[1]} आया है। ${what} तैयार करें।${extra}`;
    return `किचन स्टाफ ध्यान दें। टेबल नंबर ${table} से नया ऑर्डर आया है। ${what} तैयार करें।${extra}`;
  }
  const extra = specialInstructions ? ` Special instruction: ${specialInstructions}.` : '';
  if (kind) return `Attention kitchen staff. New ${kind[0].replace(/^a /, '')} received. ${what}. Please prepare the order.${extra}`;
  return `Attention kitchen staff. New order received from table number ${table}. ${what}. Please prepare the order.${extra}`;
}

export function cancelledText({ tableNumber, orderType }, lang = 'en') {
  const kind = noTable(orderType, tableNumber);
  if (kind) return lang === 'hi' ? `किचन स्टाफ ध्यान दें। ${kind[1]} रद्द कर दिया गया है।` : `Attention kitchen staff. The ${kind[0].replace(/^a /, '')} has been cancelled.`;
  const table = numberWord(tableNumber, lang);
  return lang === 'hi'
    ? `किचन स्टाफ ध्यान दें। टेबल नंबर ${table} का ऑर्डर रद्द कर दिया गया है।`
    : `Attention kitchen staff. The order for table number ${table} has been cancelled.`;
}

export function delayedText({ tableNumber, orderType }, lang = 'en') {
  const kind = noTable(orderType, tableNumber);
  if (kind) return lang === 'hi' ? `ध्यान दें। ${kind[1]} देरी से चल रहा है।` : `Attention. The ${kind[0].replace(/^a /, '')} is delayed.`;
  const table = numberWord(tableNumber, lang);
  return lang === 'hi'
    ? `ध्यान दें। टेबल नंबर ${table} का ऑर्डर देरी से चल रहा है।`
    : `Attention. The order for table number ${table} is delayed.`;
}

export const testText = (lang = 'en') => (lang === 'hi'
  ? 'यह एक परीक्षण घोषणा है। किचन वॉयस अलर्ट काम कर रहे हैं।'
  : 'This is a test announcement. Kitchen voice alerts are working.');
