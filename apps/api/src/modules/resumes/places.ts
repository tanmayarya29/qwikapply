/** Telling a place apart from other short text, and the country a city or state is in. Only unambiguous names are listed. */

const COUNTRIES = [
  'India', 'United States', 'United States of America', 'USA', 'US', 'UK', 'United Kingdom', 'England', 'Scotland', 'Ireland', 'Germany', 'France', 'Netherlands', 'Spain', 'Portugal', 'Italy',
  'Switzerland', 'Austria', 'Belgium', 'Sweden', 'Norway', 'Denmark', 'Finland', 'Poland', 'Czech Republic', 'Romania', 'Hungary', 'Greece', 'Ukraine', 'Estonia', 'Luxembourg', 'Canada', 'Mexico', 'Brazil',
  'Argentina', 'Australia', 'New Zealand', 'Singapore', 'Malaysia', 'Indonesia', 'Philippines', 'Vietnam', 'Thailand', 'Japan', 'China', 'Hong Kong', 'South Korea', 'Taiwan', 'Pakistan', 'Bangladesh',
  'Sri Lanka', 'Nepal', 'UAE', 'United Arab Emirates', 'Saudi Arabia', 'Qatar', 'Kuwait', 'Bahrain', 'Oman', 'Egypt', 'Jordan', 'Lebanon', 'Israel', 'Turkey', 'Nigeria', 'Kenya', 'South Africa', 'Ghana', 'Morocco',
];

const REGIONS: Record<string, string[]> = {
  India: [
    'Andhra Pradesh', 'Arunachal Pradesh', 'Assam', 'Bihar', 'Chhattisgarh', 'Goa', 'Gujarat', 'Haryana', 'Himachal Pradesh', 'Jharkhand', 'Karnataka', 'Kerala', 'Madhya Pradesh', 'Maharashtra', 'Manipur',
    'Meghalaya', 'Mizoram', 'Nagaland', 'Odisha', 'Rajasthan', 'Sikkim', 'Tamil Nadu', 'Telangana', 'Tripura', 'Uttar Pradesh', 'Uttarakhand', 'West Bengal', 'Jammu and Kashmir', 'Delhi NCR', 'UP',
  ],
  'United States': [
    'Alabama', 'Alaska', 'Arizona', 'Arkansas', 'California', 'Colorado', 'Connecticut', 'Delaware', 'Florida', 'Hawaii', 'Idaho', 'Illinois', 'Indiana', 'Iowa', 'Kansas', 'Kentucky', 'Louisiana', 'Maine',
    'Maryland', 'Massachusetts', 'Michigan', 'Minnesota', 'Mississippi', 'Missouri', 'Montana', 'Nebraska', 'Nevada', 'New Hampshire', 'New Jersey', 'New Mexico', 'North Carolina', 'North Dakota', 'Ohio',
    'Oklahoma', 'Oregon', 'Pennsylvania', 'Rhode Island', 'South Carolina', 'South Dakota', 'Tennessee', 'Texas', 'Utah', 'Vermont', 'Virginia', 'Wisconsin', 'Wyoming',
  ],
  Canada: ['Ontario', 'Quebec', 'British Columbia', 'Alberta', 'Manitoba', 'Saskatchewan', 'Nova Scotia'],
  Germany: ['Bavaria', 'Bayern', 'Hesse', 'Hessen', 'Baden-Württemberg', 'North Rhine-Westphalia', 'Saxony'],
};

const CITIES: Record<string, string[]> = {
  India: [
    'Bengaluru', 'Bangalore', 'Mumbai', 'Navi Mumbai', 'Delhi', 'New Delhi', 'Gurgaon', 'Gurugram', 'Noida', 'Greater Noida', 'Ghaziabad', 'Faridabad', 'Pune', 'Chennai', 'Kolkata', 'Ahmedabad', 'Gandhinagar',
    'Jaipur', 'Lucknow', 'Kanpur', 'Prayagraj', 'Varanasi', 'Agra', 'Meerut', 'Dehradun', 'Chandigarh', 'Mohali', 'Panchkula', 'Ludhiana', 'Amritsar', 'Jalandhar', 'Indore', 'Bhopal', 'Gwalior', 'Jabalpur', 'Nagpur',
    'Nashik', 'Thane', 'Surat', 'Vadodara', 'Rajkot', 'Udaipur', 'Jodhpur', 'Kota', 'Patna', 'Ranchi', 'Jamshedpur', 'Bhubaneswar', 'Cuttack', 'Rourkela', 'Raipur', 'Guwahati', 'Visakhapatnam', 'Vijayawada',
    'Coimbatore', 'Madurai', 'Tiruchirappalli', 'Vellore', 'Kochi', 'Thiruvananthapuram', 'Trivandrum', 'Kozhikode', 'Mysuru', 'Mysore', 'Mangaluru', 'Mangalore', 'Hubli', 'Secunderabad', 'Warangal', 'Bareilly',
    'Aligarh', 'Mathura', 'Gorakhpur', 'Moradabad', 'Jhansi', 'Haridwar', 'Roorkee', 'Shimla', 'Jammu', 'Srinagar', 'Ambala', 'Karnal', 'Panipat', 'Sonipat', 'Rohtak', 'Hisar', 'Siliguri', 'Durgapur', 'Kharagpur',
  ],
  'United Arab Emirates': ['Dubai', 'Abu Dhabi', 'Sharjah'],
  'Saudi Arabia': ['Riyadh', 'Jeddah', 'Dammam'],
  Qatar: ['Doha'],
  Germany: ['Berlin', 'Munich', 'München', 'Hamburg', 'Frankfurt', 'Cologne', 'Stuttgart', 'Düsseldorf'],
  France: ['Paris', 'Lyon', 'Toulouse'],
  Netherlands: ['Amsterdam', 'Rotterdam', 'Eindhoven', 'Utrecht'],
  'United Kingdom': ['London', 'Edinburgh', 'Glasgow', 'Bristol', 'Leeds'],
  Ireland: ['Dublin'], Spain: ['Madrid', 'Barcelona'], Portugal: ['Lisbon', 'Porto'], Poland: ['Warsaw', 'Krakow', 'Kraków', 'Wroclaw'], Sweden: ['Stockholm'], Denmark: ['Copenhagen'], Switzerland: ['Zurich', 'Zürich', 'Geneva'],
  'United States': ['New York City', 'San Francisco', 'Los Angeles', 'Seattle', 'Chicago', 'Boston', 'Austin', 'Dallas', 'Houston', 'Atlanta', 'Denver', 'San Diego', 'San Jose', 'Sunnyvale', 'Mountain View', 'Palo Alto', 'New York'],
  Canada: ['Toronto', 'Vancouver', 'Montreal', 'Ottawa', 'Calgary', 'Waterloo'], Australia: ['Sydney', 'Melbourne', 'Brisbane'],
  Singapore: ['Singapore'], Japan: ['Tokyo'], Pakistan: ['Karachi', 'Lahore', 'Islamabad'], Bangladesh: ['Dhaka'], Nepal: ['Kathmandu'], 'Sri Lanka': ['Colombo'],
};

const key = (s: string) => s.toLowerCase().replace(/[^\p{L}]+/gu, ' ').trim();
const index = (m: Record<string, string[]>) => new Map(Object.entries(m).flatMap(([c, names]) => names.map((n) => [key(n), c] as const)));
const countries = new Set(COUNTRIES.map(key));
const regions = index(REGIONS);
const cities = index(CITIES);

export const isCountry = (s: string) => countries.has(key(s));
/** The country of a well-known city or state; null for anything unlisted. */
export const countryOf = (s: string): string | null => regions.get(key(s)) ?? cities.get(key(s)) ?? null;
export const isRegion = (s: string) => regions.has(key(s));
/** Cities whose name alone does not settle the country. */
const SHARED_CITIES = new Set(['hyderabad', 'cambridge', 'birmingham', 'manchester', 'perth', 'aurangabad', 'salem', 'portland']);
const known = (s: string) => SHARED_CITIES.has(key(s)) || isCountry(s) || countryOf(s) !== null;

const US_STATE = /^(?:AL|AK|AZ|AR|CA|CO|CT|DE|FL|GA|HI|IA|ID|IL|KS|KY|LA|MA|MD|ME|MI|MN|MO|MS|MT|NC|ND|NE|NH|NJ|NM|NV|NY|OH|OK|OR|PA|RI|SC|SD|TN|TX|UT|VA|VT|WA|WI|WV|WY|DC)$/;

/** "Pune", "Pune, India", "Austin, TX", "Koramangala, Bengaluru 560034". At least one part must be a place we know. */
export function isPlace(text: string): boolean {
  const parts = text.replace(/[\s-]*\b\d{5,6}\b/g, '').replace(/\((?:remote|hybrid|on-?site)\)/i, '').split(',').map((p) => p.trim()).filter(Boolean);
  if (!parts.length || parts.length > 4 || !parts.every((p) => /^\p{Lu}[\p{L}. '-]{0,30}$/u.test(p))) return false;
  return parts.some(known) || (parts.length === 2 && US_STATE.test(parts[1]));
}

/** Every part is a known place, so "Sample Retail, Pune" (a company and its city) is not. */
export const isPlainPlace = (text: string): boolean => {
  const parts = text.split(',').map((p) => p.trim()).filter(Boolean);
  return isPlace(text) && parts.every((p) => known(p) || US_STATE.test(p) || (parts.length === 2 && US_STATE.test(parts[1])));
};

/** "Example Nagar, Kothrud, Pune" is the city Pune; "Smallville, Kerala" stays whole. */
function fromCity(place: string): string {
  const parts = place.split(/,\s*/);
  const at = parts.findIndex((p) => known(p) && !isRegion(p) && !isCountry(p));
  if (at >= 0) return parts.slice(at).join(', ');
  const area = parts.findIndex((p) => known(p));
  return area > 1 ? parts.slice(area - 1).join(', ') : place;
}

/** The place in a resume's contact lines, as written there. */
export function findPlace(lines: string[]): string {
  const bits = lines.flatMap((l) => l.split(/\s*(?:\||•|·|–|—|\t|\s-\s|;)\s*/)).map((b) => b.replace(/^(?:address|location|city|based in)\s*[:–-]?\s*/i, '').replace(/[\s-]*\b\d{5,6}\b\.?/g, '').replace(/^[^\p{L}]+|[\s,.]+$/gu, ''));
  const whole = bits.find((b) => isPlace(b));
  if (whole) return fromCity(whole);
  // A street address, or a place next to a phone number: keep from the known city or state on.
  for (const b of bits) {
    const parts = b.split(/,\s*/).map((p) => p.trim());
    const at = parts.findIndex((p) => countryOf(p) !== null);
    if (at >= 0) return parts.slice(at).filter(known).join(', ');
  }
  // "City, Region" we do not know by name, in a piece of its own.
  return bits.find((b) => /^\p{Lu}[\p{L}. ]+,\s*\p{Lu}[\p{L}. ]+(?:,\s*\p{Lu}[\p{L}. ]+)?$/u.test(b) && !/\b(?:engineer|developer|manager|analyst|designer|and|architect|scientist|lead|consultant|intern)\b/i.test(b)) ?? '';
}
