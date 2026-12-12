/**
 * City → map position and country for the admin maps (no outside lookups: a built-in list of the places agencies sell).
 * Unknown cities fall back to a country (the visa country, the market's country), shown as "Other places in …".
 */
type City = [number, number, string] // lat, lng, ISO country code
const CITIES: Record<string, City> = {
  // India
  'new delhi': [28.61, 77.21, 'IN'], delhi: [28.66, 77.23, 'IN'], mumbai: [19.08, 72.88, 'IN'], bengaluru: [12.97, 77.59, 'IN'], chennai: [13.08, 80.27, 'IN'], kolkata: [22.57, 88.36, 'IN'],
  hyderabad: [17.39, 78.49, 'IN'], pune: [18.52, 73.86, 'IN'], ahmedabad: [23.02, 72.57, 'IN'], jaipur: [26.91, 75.79, 'IN'], lucknow: [26.85, 80.95, 'IN'], kanpur: [26.45, 80.33, 'IN'],
  nagpur: [21.15, 79.09, 'IN'], indore: [22.72, 75.86, 'IN'], bhopal: [23.26, 77.41, 'IN'], patna: [25.59, 85.14, 'IN'], surat: [21.17, 72.83, 'IN'], vadodara: [22.31, 73.18, 'IN'],
  goa: [15.5, 73.83, 'IN'], panaji: [15.49, 73.83, 'IN'], margao: [15.27, 73.96, 'IN'], kochi: [9.93, 76.27, 'IN'], thiruvananthapuram: [8.52, 76.94, 'IN'], kozhikode: [11.26, 75.78, 'IN'],
  thrissur: [10.53, 76.21, 'IN'], coimbatore: [11.02, 76.96, 'IN'], madurai: [9.93, 78.12, 'IN'], tiruchirappalli: [10.79, 78.7, 'IN'], mysuru: [12.3, 76.64, 'IN'], mangaluru: [12.91, 74.86, 'IN'],
  visakhapatnam: [17.69, 83.22, 'IN'], vijayawada: [16.51, 80.65, 'IN'], bhubaneswar: [20.3, 85.82, 'IN'], guwahati: [26.14, 91.74, 'IN'], chandigarh: [30.73, 76.78, 'IN'], amritsar: [31.63, 74.87, 'IN'],
  ludhiana: [30.9, 75.86, 'IN'], dehradun: [30.32, 78.03, 'IN'], shimla: [31.1, 77.17, 'IN'], manali: [32.24, 77.19, 'IN'], srinagar: [34.08, 74.8, 'IN'], jammu: [32.73, 74.86, 'IN'],
  leh: [34.15, 77.58, 'IN'], varanasi: [25.32, 82.97, 'IN'], agra: [27.18, 78.01, 'IN'], udaipur: [24.59, 73.71, 'IN'], jodhpur: [26.24, 73.02, 'IN'], raipur: [21.25, 81.63, 'IN'],
  ranchi: [23.34, 85.31, 'IN'], noida: [28.54, 77.39, 'IN'], gurugram: [28.46, 77.03, 'IN'], faridabad: [28.41, 77.32, 'IN'], ghaziabad: [28.67, 77.45, 'IN'], nashik: [19.99, 73.79, 'IN'],
  aurangabad: [19.88, 75.34, 'IN'], rajkot: [22.3, 70.8, 'IN'], siliguri: [26.73, 88.4, 'IN'], darjeeling: [27.04, 88.26, 'IN'], gangtok: [27.33, 88.61, 'IN'], port_blair: [11.62, 92.73, 'IN'],
  pondicherry: [11.94, 79.81, 'IN'], ooty: [11.41, 76.7, 'IN'], munnar: [10.09, 77.06, 'IN'], rishikesh: [30.09, 78.27, 'IN'], haridwar: [29.95, 78.16, 'IN'], tirupati: [13.63, 79.42, 'IN'],
  alleppey: [9.5, 76.34, 'IN'], kedarnath: [30.74, 79.07, 'IN'], phata: [30.58, 79.05, 'IN'], mahabalipuram: [12.62, 80.19, 'IN'], kodaikanal: [10.24, 77.49, 'IN'], coorg: [12.42, 75.74, 'IN'],
  // UAE and the Gulf
  dubai: [25.2, 55.27, 'AE'], 'abu dhabi': [24.45, 54.38, 'AE'], sharjah: [25.35, 55.42, 'AE'], ajman: [25.41, 55.51, 'AE'], 'ras al khaimah': [25.79, 55.94, 'AE'], fujairah: [25.13, 56.33, 'AE'],
  'al ain': [24.21, 55.74, 'AE'], 'umm al quwain': [25.56, 55.55, 'AE'], muscat: [23.59, 58.41, 'OM'], doha: [25.29, 51.53, 'QA'], riyadh: [24.71, 46.68, 'SA'], jeddah: [21.49, 39.19, 'SA'],
  manama: [26.23, 50.59, 'BH'], kuwait: [29.38, 47.99, 'KW'],
  // United States
  'new york': [40.71, -74.01, 'US'], 'los angeles': [34.05, -118.24, 'US'], chicago: [41.88, -87.63, 'US'], houston: [29.76, -95.37, 'US'], dallas: [32.78, -96.8, 'US'], miami: [25.76, -80.19, 'US'],
  'san francisco': [37.77, -122.42, 'US'], seattle: [47.61, -122.33, 'US'], boston: [42.36, -71.06, 'US'], washington: [38.91, -77.04, 'US'], atlanta: [33.75, -84.39, 'US'], orlando: [28.54, -81.38, 'US'],
  'las vegas': [36.17, -115.14, 'US'], phoenix: [33.45, -112.07, 'US'], denver: [39.74, -104.99, 'US'], 'san jose': [37.34, -121.89, 'US'], 'new jersey': [40.06, -74.41, 'US'], edison: [40.52, -74.41, 'US'],
  philadelphia: [39.95, -75.17, 'US'], detroit: [42.33, -83.05, 'US'], austin: [30.27, -97.74, 'US'], 'san diego': [32.72, -117.16, 'US'],
  // Elsewhere
  london: [51.51, -0.13, 'GB'], singapore: [1.35, 103.82, 'SG'], 'kuala lumpur': [3.14, 101.69, 'MY'], bangkok: [13.76, 100.5, 'TH'], phuket: [7.88, 98.39, 'TH'], colombo: [6.93, 79.86, 'LK'],
  kathmandu: [27.72, 85.32, 'NP'], dhaka: [23.81, 90.41, 'BD'], male: [4.18, 73.51, 'MV'], toronto: [43.65, -79.38, 'CA'], sydney: [-33.87, 151.21, 'AU'], paris: [48.86, 2.35, 'FR'], bali: [-8.4, 115.19, 'ID'],
}
const ALIASES: Record<string, string> = {
  bangalore: 'bengaluru', bombay: 'mumbai', calcutta: 'kolkata', madras: 'chennai', gurgaon: 'gurugram', cochin: 'kochi', ernakulam: 'kochi', trivandrum: 'thiruvananthapuram',
  calicut: 'kozhikode', mysore: 'mysuru', mangalore: 'mangaluru', vizag: 'visakhapatnam', trichy: 'tiruchirappalli', puducherry: 'pondicherry', 'port blair': 'port_blair',
  'delhi ncr': 'new delhi', ncr: 'new delhi', 'navi mumbai': 'mumbai', thane: 'mumbai', secunderabad: 'hyderabad', panjim: 'panaji', 'new york city': 'new york', nyc: 'new york',
  'washington dc': 'washington', 'washington d c': 'washington', la: 'los angeles', 'rak': 'ras al khaimah', 'deira': 'dubai', 'bur dubai': 'dubai', 'jersey city': 'new jersey',
  alappuzha: 'alleppey', 'north goa': 'goa', 'south goa': 'goa', calangute: 'goa', mapusa: 'goa', madikeri: 'coorg', mamallapuram: 'mahabalipuram',
}
/** Country centres and names. */
export const COUNTRIES: Record<string, { name: string; at: [number, number] }> = {
  IN: { name: 'India', at: [22.6, 79.0] }, AE: { name: 'United Arab Emirates', at: [24.3, 54.4] }, US: { name: 'United States', at: [39.5, -98.4] },
  OM: { name: 'Oman', at: [21.5, 57.0] }, QA: { name: 'Qatar', at: [25.3, 51.2] }, SA: { name: 'Saudi Arabia', at: [24.0, 45.0] }, BH: { name: 'Bahrain', at: [26.0, 50.55] }, KW: { name: 'Kuwait', at: [29.3, 47.6] },
  GB: { name: 'United Kingdom', at: [53.0, -1.5] }, SG: { name: 'Singapore', at: [1.35, 103.82] }, MY: { name: 'Malaysia', at: [4.2, 101.9] }, TH: { name: 'Thailand', at: [15.0, 101.0] },
  LK: { name: 'Sri Lanka', at: [7.8, 80.7] }, NP: { name: 'Nepal', at: [28.2, 84.1] }, BD: { name: 'Bangladesh', at: [23.7, 90.3] }, MV: { name: 'Maldives', at: [3.2, 73.2] },
  CA: { name: 'Canada', at: [56.1, -106.3] }, AU: { name: 'Australia', at: [-25.3, 133.8] }, FR: { name: 'France', at: [46.6, 2.2] }, ID: { name: 'Indonesia', at: [-2.5, 118.0] },
  DE: { name: 'Germany', at: [51.2, 10.4] }, IT: { name: 'Italy', at: [42.8, 12.6] }, ES: { name: 'Spain', at: [40.4, -3.7] }, CH: { name: 'Switzerland', at: [46.8, 8.2] },
  JP: { name: 'Japan', at: [36.2, 138.3] }, VN: { name: 'Vietnam', at: [14.1, 108.3] }, TR: { name: 'Turkey', at: [39.0, 35.2] }, EG: { name: 'Egypt', at: [26.8, 30.8] },
}
const COUNTRY_NAMES: Record<string, string> = Object.fromEntries(Object.entries(COUNTRIES).map(([c, v]) => [v.name.toLowerCase(), c]))
Object.assign(COUNTRY_NAMES, { uae: 'AE', 'u a e': 'AE', usa: 'US', 'united states of america': 'US', uk: 'GB', 'great britain': 'GB', england: 'GB', schengen: 'FR', 'france schengen': 'FR', dubai: 'AE' })

export interface Place { key: string; label: string; at: [number, number]; known: boolean; country: string }

const norm = (s: string | null | undefined) => (s ?? '').toLowerCase().replace(/\([^)]*\)/g, ' ').replace(/[.,]/g, ' ').replace(/\s+/g, ' ').trim()

/** A country code from a name like "United Arab Emirates" or "France (Schengen)". */
export function countryCode(name: string | null | undefined): string | null {
  const n = norm(name); if (!n) return null
  if (COUNTRY_NAMES[n]) return COUNTRY_NAMES[n]
  const hit = Object.keys(COUNTRY_NAMES).find((k) => n.startsWith(k) || n.includes(k))
  return hit ? COUNTRY_NAMES[hit] : (n.length === 2 && COUNTRIES[n.toUpperCase()] ? n.toUpperCase() : null)
}

/** Where a place sits on the map: its city if we know it, else the given country (visa country / market). */
export function placeOf(city: string | null | undefined, market: string, country?: string | null): Place {
  const k = norm(city)
  const name = CITIES[k] ? k : ALIASES[k] && CITIES[ALIASES[k]] ? ALIASES[k] : null
  if (name) { const [lat, lng, cc] = CITIES[name]; return { key: name, label: name.replace('_', ' ').replace(/\b\w/g, (c) => c.toUpperCase()), at: [lat, lng], known: true, country: cc } }
  const cc = countryCode(country) ?? countryCode(city) ?? market
  const c = COUNTRIES[cc] ?? { name: cc, at: [20, 0] as [number, number] }
  return { key: `other-${cc}`, label: `Other places in ${c.name}`, at: c.at, known: false, country: cc }
}
