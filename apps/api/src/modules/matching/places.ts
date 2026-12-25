/**
 * Which countries a job's location text means. Boards write "Bengaluru", "Remote - US" or "BLR", so a plain text
 * comparison with the user's "India" misses most local jobs. Covers the markets we serve; anything else is unknown.
 */
const COUNTRIES: Record<string, RegExp> = {
  india: /\b(?:india|ind|bharat|bengaluru|bangalore|blr|hyderabad|pune|mumbai|navi mumbai|delhi|new delhi|ncr|gurgaon|gurugram|noida|chennai|kolkata|ahmedabad|jaipur|kochi|coimbatore|indore|chandigarh|trivandrum|thiruvananthapuram|lucknow|nagpur|bhopal|surat|vadodara|gandhinagar|gift city|mysore|mysuru|bhubaneswar|visakhapatnam|mohali|patna|bihar)\b/i,
  'united arab emirates': /\b(?:united arab emirates|uae|u\.a\.e|dubai|abu dhabi|sharjah)\b/i,
  'saudi arabia': /\b(?:saudi arabia|saudi|ksa|riyadh|jeddah|dammam)\b/i,
  qatar: /\b(?:qatar|doha)\b/i,
  kuwait: /\bkuwait\b/i,
  bahrain: /\b(?:bahrain|manama)\b/i,
  oman: /\b(?:oman|muscat)\b/i,
  singapore: /\b(?:singapore|sgp)\b/i,
  'united kingdom': /\b(?:united kingdom|uk|u\.k|great britain|gbr|england|scotland|wales|london(?!,? (?:on|ontario))|manchester|edinburgh|cambridge, (?:uk|england)|bristol)\b/i,
  ireland: /\b(?:ireland|irl|dublin|cork)\b/i,
  germany: /\b(?:germany|deutschland|deu|berlin|munich|münchen|hamburg|frankfurt|cologne|köln|stuttgart)\b/i,
  netherlands: /\b(?:netherlands|nld|amsterdam|rotterdam|utrecht|eindhoven|the hague)\b/i,
  france: /\b(?:france|fra|paris|lyon|toulouse)\b/i,
  spain: /\b(?:spain|esp|madrid|barcelona|valencia)\b/i,
  portugal: /\b(?:portugal|lisbon|lisboa|porto)\b/i,
  italy: /\b(?:italy|milan|milano|rome)\b/i,
  switzerland: /\b(?:switzerland|zurich|zürich|geneva|lausanne)\b/i,
  austria: /\b(?:austria|vienna)\b/i,
  belgium: /\b(?:belgium|brussels)\b/i,
  sweden: /\b(?:sweden|stockholm|gothenburg)\b/i,
  denmark: /\b(?:denmark|copenhagen|aarhus)\b/i,
  norway: /\b(?:norway|oslo)\b/i,
  finland: /\b(?:finland|helsinki)\b/i,
  poland: /\b(?:poland|warsaw|krakow|kraków|wroclaw|wrocław|gdansk)\b/i,
  'czech republic': /\b(?:czech republic|czechia|prague|brno)\b/i,
  romania: /\b(?:romania|bucharest|cluj)\b/i,
  greece: /\b(?:greece|athens)\b/i,
  hungary: /\b(?:hungary|budapest)\b/i,
  bulgaria: /\b(?:bulgaria|sofia)\b/i,
  croatia: /\b(?:croatia|zagreb)\b/i,
  slovenia: /\b(?:slovenia|ljubljana)\b/i,
  slovakia: /\b(?:slovakia|bratislava)\b/i,
  estonia: /\b(?:estonia|tallinn)\b/i,
  latvia: /\b(?:latvia|riga)\b/i,
  lithuania: /\b(?:lithuania|vilnius|kaunas)\b/i,
  luxembourg: /\bluxembourg\b/i,
  malta: /\bmalta\b/i,
  cyprus: /\b(?:cyprus|limassol|nicosia)\b/i,
  iceland: /\b(?:iceland|reykjav[ií]k)\b/i,
  ukraine: /\b(?:ukraine|kyiv|lviv)\b/i,
  serbia: /\b(?:serbia|belgrade)\b/i,
  'united states': /\b(?:United States(?: of America)?|USA|U\.S\.?A?|New York(?: City)?|NYC|San Francisco|SF|Bay Area|Silicon Valley|Seattle|Austin|Boston|Chicago|Los Angeles|Denver|Atlanta|Miami|Dallas|Houston|Philadelphia|Detroit|Columbus|Washington,? D\.?C|San Jose|Palo Alto|Mountain View|Menlo Park|Sunnyvale|Santa Clara|San Mateo|Redwood City|California|Texas|Colorado|Massachusetts|Illinois|Oregon|Florida|Virginia|North Carolina|Ohio|Pennsylvania|Arizona|Wisconsin|New Jersey|Missouri|Indiana|Michigan|Minnesota|Utah|Tennessee)\b|,\s*Washington\b|\bUS\b|\bRemote - (?:A[KLZ]|DC|FL|GA|M[AEINO]|N[CHJMVY]|O[HKR]|PA|RI|T[NX]|UT|V[AT]|W[AIVY])\b|,\s*(?:A[KLRZ]|C[AOT]|D[CE]|FL|GA|HI|I[ADLN]|K[SY]|LA|M[ADEINOST]|N[CDEHJMVY]|O[HKR]|PA|RI|S[CD]|T[NX]|UT|V[AT]|W[AIVY])\b/,
  canada: /\b(?:Canada|Toronto|Vancouver|Montreal|Montréal|Ottawa|Calgary|Waterloo|Ontario|Quebec|British Columbia|Alberta|TOR)\b|,\s*(?:ON|BC|QC|AB)\b/,
  mexico: /\b(?:(?<!new )mexico|guadalajara|monterrey)\b/i,
  brazil: /\b(?:brazil|brasil|são paulo|sao paulo)\b/i,
  argentina: /\b(?:argentina|buenos aires)\b/i,
  colombia: /\b(?:colombia|bogot[aá])\b/i,
  australia: /\b(?:australia|sydney|melbourne|brisbane)\b/i,
  'new zealand': /\b(?:new zealand|auckland)\b/i,
  japan: /\b(?:japan|tokyo|osaka)\b/i,
  'south korea': /\b(?:south korea|korea|seoul)\b/i,
  china: /\b(?:china|beijing|shanghai|shenzhen|hong kong)\b/i,
  taiwan: /\b(?:taiwan|taipei|hsinchu)\b/i,
  indonesia: /\b(?:indonesia|jakarta)\b/i,
  malaysia: /\b(?:malaysia|kuala lumpur)\b/i,
  thailand: /\b(?:thailand|bangkok)\b/i,
  vietnam: /\b(?:vietnam|hanoi|ho chi minh)\b/i,
  philippines: /\b(?:philippines|manila)\b/i,
  israel: /\b(?:israel|tel aviv)\b/i,
  turkey: /\b(?:turkey|türkiye|istanbul)\b/i,
  egypt: /\b(?:egypt|cairo)\b/i,
  jordan: /\b(?:jordan|amman)\b/i,
  pakistan: /\b(?:pakistan|karachi|lahore|islamabad)\b/i,
  bangladesh: /\b(?:bangladesh|dhaka)\b/i,
  'sri lanka': /\b(?:sri lanka|colombo)\b/i,
  nigeria: /\b(?:nigeria|lagos)\b/i,
  kenya: /\b(?:kenya|nairobi)\b/i,
  chile: /\b(?:chile|santiago)\b/i,
  peru: /\b(?:peru|lima)\b/i,
  'costa rica': /\bcosta rica\b/i,
  'south africa': /\b(?:south africa|cape town|johannesburg)\b/i,
};

const GULF = ['united arab emirates', 'saudi arabia', 'qatar', 'kuwait', 'bahrain', 'oman'];
const EUROPE = [
  'united kingdom', 'ireland', 'germany', 'netherlands', 'france', 'spain', 'portugal', 'italy', 'switzerland', 'austria', 'belgium', 'sweden',
  'denmark', 'norway', 'finland', 'poland', 'czech republic', 'romania', 'greece', 'serbia', 'hungary', 'bulgaria', 'croatia', 'slovenia', 'slovakia',
  'estonia', 'latvia', 'lithuania', 'luxembourg', 'malta', 'cyprus', 'iceland',
];
const ASIA_PACIFIC = [
  'india', 'singapore', 'australia', 'new zealand', 'japan', 'south korea', 'china', 'taiwan', 'indonesia', 'malaysia', 'thailand', 'vietnam', 'philippines',
  'pakistan', 'bangladesh', 'sri lanka',
];
const REGIONS: [RegExp, string[]][] = [
  [/\b(?:gulf|gcc)\b/i, GULF],
  [/\b(?:middle east|mena)\b/i, [...GULF, 'egypt', 'israel', 'turkey']],
  [/\b(?:europe|european union|eu)\b/i, EUROPE],
  [/\bemea\b/i, [...EUROPE, ...GULF, 'egypt', 'israel', 'turkey', 'south africa']],
  [/\b(?:apac|asia|asia[- ]pacific)\b/i, ASIA_PACIFIC],
  [/\b(?:north america|americas|amer|namer)\b/i, ['united states', 'canada', 'mexico']],
  [/\b(?:latam|latin america)\b/i, ['mexico', 'brazil', 'argentina', 'colombia', 'chile', 'peru', 'costa rica']],
];

/** The user types "usa" or "canada" in any case, but state codes only count in capitals: "in" and "or" are words. */
const LOOSE: Record<string, RegExp> = {
  'united states': /\b(?:united states|usa|u\.s\.a|new york|san francisco|seattle|austin|boston|california|texas)\b|^us$/i,
  canada: /\b(?:canada|toronto|vancouver|montreal)\b/i,
};

/** Countries a location text names, directly, by city, or by region. Empty when it names none we know. */
export function countriesIn(text: string): Set<string> {
  const out = new Set<string>();
  for (const [name, re] of Object.entries(COUNTRIES)) if (re.test(text) || LOOSE[name]?.test(text.trim())) out.add(name);
  for (const [re, names] of REGIONS) if (re.test(text)) names.forEach((n) => out.add(n));
  return out;
}

const COUNTRY_SHORT = /^(?:uae|u\.a\.e\.?|ksa|saudi|uk|u\.k\.?|england|us|usa|u\.s\.?|u\.s\.a\.?|america|korea|czechia|türkiye)$/i;

/** True for "India", "UAE" or "Europe" (also as the last part of "Pune, India"); false for a city on its own. */
export function namesCountryOrRegion(place: string): boolean {
  const last = place.split(',').pop()!.trim().toLowerCase();
  return last in COUNTRIES || COUNTRY_SHORT.test(last) || REGIONS.some(([re]) => re.test(last));
}
