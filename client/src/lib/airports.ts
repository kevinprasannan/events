/** Airports for the flight search picker. Any 3-letter code can still be typed directly. */
export interface Airport { code: string; city: string; name: string; country: string }

const RAW: [string, string, string, string][] = [
  ['DEL', 'New Delhi', 'Indira Gandhi International', 'IN'], ['BOM', 'Mumbai', 'Chhatrapati Shivaji Maharaj International', 'IN'],
  ['BLR', 'Bengaluru', 'Kempegowda International', 'IN'], ['MAA', 'Chennai', 'Chennai International', 'IN'],
  ['HYD', 'Hyderabad', 'Rajiv Gandhi International', 'IN'], ['CCU', 'Kolkata', 'Netaji Subhas Chandra Bose International', 'IN'],
  ['COK', 'Kochi', 'Cochin International', 'IN'], ['GOI', 'Goa', 'Dabolim', 'IN'], ['GOX', 'Goa', 'Manohar International (Mopa)', 'IN'],
  ['AMD', 'Ahmedabad', 'Sardar Vallabhbhai Patel International', 'IN'], ['PNQ', 'Pune', 'Pune International', 'IN'],
  ['JAI', 'Jaipur', 'Jaipur International', 'IN'], ['LKO', 'Lucknow', 'Chaudhary Charan Singh International', 'IN'],
  ['TRV', 'Thiruvananthapuram', 'Trivandrum International', 'IN'], ['CCJ', 'Kozhikode', 'Calicut International', 'IN'],
  ['IXC', 'Chandigarh', 'Chandigarh International', 'IN'], ['ATQ', 'Amritsar', 'Sri Guru Ram Dass Jee International', 'IN'],
  ['SXR', 'Srinagar', 'Sheikh ul-Alam International', 'IN'], ['IXB', 'Bagdogra', 'Bagdogra International', 'IN'],
  ['GAU', 'Guwahati', 'Lokpriya Gopinath Bordoloi International', 'IN'], ['VNS', 'Varanasi', 'Lal Bahadur Shastri International', 'IN'],
  ['IXZ', 'Port Blair', 'Veer Savarkar International', 'IN'], ['IXL', 'Leh', 'Kushok Bakula Rimpochee', 'IN'],
  ['CJB', 'Coimbatore', 'Coimbatore International', 'IN'], ['IXM', 'Madurai', 'Madurai', 'IN'], ['TRZ', 'Tiruchirappalli', 'Tiruchirappalli International', 'IN'],
  ['IXE', 'Mangaluru', 'Mangaluru International', 'IN'], ['NAG', 'Nagpur', 'Dr. Babasaheb Ambedkar International', 'IN'],
  ['BBI', 'Bhubaneswar', 'Biju Patnaik International', 'IN'], ['PAT', 'Patna', 'Jay Prakash Narayan', 'IN'],
  ['UDR', 'Udaipur', 'Maharana Pratap', 'IN'], ['DED', 'Dehradun', 'Jolly Grant', 'IN'], ['IXR', 'Ranchi', 'Birsa Munda', 'IN'],
  ['VTZ', 'Visakhapatnam', 'Visakhapatnam International', 'IN'],
  ['DXB', 'Dubai', 'Dubai International', 'AE'], ['DWC', 'Dubai', 'Al Maktoum International', 'AE'], ['AUH', 'Abu Dhabi', 'Zayed International', 'AE'],
  ['SHJ', 'Sharjah', 'Sharjah International', 'AE'], ['DOH', 'Doha', 'Hamad International', 'QA'], ['MCT', 'Muscat', 'Muscat International', 'OM'],
  ['BAH', 'Bahrain', 'Bahrain International', 'BH'], ['KWI', 'Kuwait', 'Kuwait International', 'KW'], ['RUH', 'Riyadh', 'King Khalid International', 'SA'],
  ['JED', 'Jeddah', 'King Abdulaziz International', 'SA'], ['SIN', 'Singapore', 'Changi', 'SG'], ['BKK', 'Bangkok', 'Suvarnabhumi', 'TH'],
  ['DMK', 'Bangkok', 'Don Mueang', 'TH'], ['HKT', 'Phuket', 'Phuket International', 'TH'], ['KUL', 'Kuala Lumpur', 'Kuala Lumpur International', 'MY'],
  ['CMB', 'Colombo', 'Bandaranaike International', 'LK'], ['KTM', 'Kathmandu', 'Tribhuvan International', 'NP'], ['MLE', 'Malé', 'Velana International', 'MV'],
  ['DPS', 'Bali', 'Ngurah Rai International', 'ID'], ['HKG', 'Hong Kong', 'Hong Kong International', 'HK'], ['LHR', 'London', 'Heathrow', 'GB'],
  ['LGW', 'London', 'Gatwick', 'GB'], ['CDG', 'Paris', 'Charles de Gaulle', 'FR'], ['FRA', 'Frankfurt', 'Frankfurt', 'DE'], ['AMS', 'Amsterdam', 'Schiphol', 'NL'],
  ['ZRH', 'Zurich', 'Zurich', 'CH'], ['IST', 'Istanbul', 'Istanbul', 'TR'], ['JFK', 'New York', 'John F. Kennedy International', 'US'],
  ['EWR', 'Newark', 'Newark Liberty International', 'US'], ['LAX', 'Los Angeles', 'Los Angeles International', 'US'],
  ['SFO', 'San Francisco', 'San Francisco International', 'US'], ['ORD', 'Chicago', "O'Hare International", 'US'], ['IAD', 'Washington', 'Dulles International', 'US'],
  ['YYZ', 'Toronto', 'Pearson International', 'CA'], ['SYD', 'Sydney', 'Kingsford Smith', 'AU'], ['MEL', 'Melbourne', 'Melbourne', 'AU'],
  ['NRT', 'Tokyo', 'Narita International', 'JP'], ['HND', 'Tokyo', 'Haneda', 'JP'], ['ICN', 'Seoul', 'Incheon International', 'KR'],
  ['SGN', 'Ho Chi Minh City', 'Tan Son Nhat International', 'VN'], ['HAN', 'Hanoi', 'Noi Bai International', 'VN'],
  ['MRU', 'Mauritius', 'Sir Seewoosagur Ramgoolam International', 'MU'], ['SEZ', 'Mahé', 'Seychelles International', 'SC'],
  ['NBO', 'Nairobi', 'Jomo Kenyatta International', 'KE'], ['JNB', 'Johannesburg', 'O. R. Tambo International', 'ZA'], ['CAI', 'Cairo', 'Cairo International', 'EG'],
  ['GYD', 'Baku', 'Heydar Aliyev International', 'AZ'], ['TBS', 'Tbilisi', 'Tbilisi International', 'GE'], ['ALA', 'Almaty', 'Almaty International', 'KZ'],
]

export const AIRPORTS: Airport[] = RAW.map(([code, city, name, country]) => ({ code, city, name, country }))
const BY_CODE = new Map(AIRPORTS.map((a) => [a.code, a]))

export const airport = (code?: string | null): Airport | undefined => (code ? BY_CODE.get(code.toUpperCase()) : undefined)

export function searchAirports(q: string, limit = 8): Airport[] {
  const t = q.trim().toLowerCase()
  if (!t) return AIRPORTS.slice(0, limit)
  const score = (a: Airport) => (a.code.toLowerCase() === t ? 0 : a.code.toLowerCase().startsWith(t) ? 1 : a.city.toLowerCase().startsWith(t) ? 2 : 3)
  return AIRPORTS.filter((a) => `${a.code} ${a.city} ${a.name}`.toLowerCase().includes(t)).sort((x, y) => score(x) - score(y)).slice(0, limit)
}
