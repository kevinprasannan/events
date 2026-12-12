import { ChoicePicker, ChoicesView, type GroupView } from '../../components/PackageChoices'
import { CharterPicker, CharterTermsCard, readCharterView, unitWord, type CharterPick } from '../../components/Charter'
import { LocationMap } from '../../components/BubbleMap'
import { useEffect, useId, useState, type FormEvent } from 'react'
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Gift, ArrowLeft, BookOpen, Building2, CalendarDays, CheckCircle2, Clock, Handshake, Lock, MapPin, MessageSquarePlus, Moon, Plus, Trash2, Zap } from 'lucide-react'
import type { GiftCardRow } from '../../components/GiftCards'
import { ListingRewards } from '../../components/Rewards'
import { api } from '../../lib/api'
import { SlaLine, TrustBadgeRow } from '../../components/TrustBadges'
import { ListingOffers } from '../../components/Offers'
import { CustomerInput, fillTravellers, type CustomerMatch } from '../../components/CustomerLookup'
import { getBookFor, noteBookedFor } from '../../lib/bookFor'
import { PackageView } from '../../components/PackageView'
import { CATEGORY_MAP, PRIVATE_ATTRIBUTES, categoryIcon } from '../../lib/categories'
import { TIER_LABELS, date, money, toDateInput, bookableRange, plural } from '../../lib/format'
import { useAccountWith } from '../../components/AgencyAccount'
import type { Booking, MarketItem, MarketRate, Quote, Traveller } from '../../lib/types'
import { Badge, Button, Card, ErrorNote, Input, Modal, Notice, Select, Spinner, Textarea, cx } from '../../components/ui'
import { FlightJourney, parseLegs, stopsSummary } from '../../components/FlightJourney'
import { AccessBadge } from './Marketplace'
import { Fx, RoeNote, flag, useCurrencySettings, useMarkets as useMarketsList } from '../../lib/fx'
import { useAuth } from '../../auth/AuthContext'
import { DealCompare } from '../../components/Deals'
import { VisaPage, VisaPicker, type VisaPick } from '../../components/Visa'
import { InsuranceAddOn, InsurancePicker, InsuranceTableView, RailPicker, RailPricesView, readRail, readTable, type InsuranceAddOnValue, type RailPick } from '../../components/InsuranceRail'
import { ScanButton, ScanOffNote, ageFrom, type OcrResult } from '../../components/Ocr'
import { IdDocPicker, idComplete, uploadTravellerDoc, type DocRule, type IdFiles } from '../../components/TravellerDocs'
import { TourBooker, TourView, isTour, tourPeople, type TourPick, type TourSlotLeft } from '../../components/TourView'
import { BusFacts, BusSeatPicker, type BusPick, type BusTaken } from '../../components/Bus'
import { CruiseBooker, CruisePage, cruiseGuests, type CruiseLeft, type CruisePick } from '../../components/Cruise'
import { EventBooker, EventPage, focusSeatPicker, pickCount, type EventPick, type EventTaken } from '../../components/Event'
import { TripMap, transferPlan } from '../../components/TripMap'
import { RateCardPicker, TransferTripForm, isTransferGroup, kmOption, selectionFromParam, vehicleCard, vehiclesFor, withTrip, type RateSelection } from '../../components/RateCard'
import { useCheckout } from '../../components/Checkout'
import type { MarkupType, Visibility as Vis } from '../../lib/types'
import { Cake, Footprints, Repeat, UserCheck } from 'lucide-react'
import { pickSeats, type PackageFares, type PackagePick } from '../../components/PackageView'
import { HotelRoomsPicker, type HotelRoomPick } from '../../components/HotelRooms'
import { StopSaleNote } from '../../components/ListingExpiry'
import { SupplierTag } from '../../components/Handshake'
import { TemplateSwitch, TripShowcase, isShowcaseCategory, isTripCategory, useTripTemplate, type TripSection } from '../../components/TripTemplate'
import { BedDouble, Coffee, Compass, Globe2, Info, Layers, ListChecks, Route, Ship, ShieldCheck, Sparkles, Stamp, Star, Ticket, Users } from 'lucide-react'

export default function MarketItemPage() {
  const { id } = useParams()
  const { data: item, isLoading, error } = useQuery({
    queryKey: ['market-item', id],
    queryFn: () => api.get<MarketItem>(`/marketplace/${id}`),
  })
  const [requestOpen, setRequestOpen] = useState(false)
  const [sp] = useSearchParams()
  const [bookOpen, setBookOpen] = useState(sp.get('book') === '1')
  const [addons, setAddons] = useState<string[]>([])
  const [pickedDate, setPickedDate] = useState<string | null>(sp.get('date'))
  const [pickedSailing, setPickedSailing] = useState<string | null>(sp.get('sailing'))
  const [pickedShow, setPickedShow] = useState<string | null>(sp.get('show'))
  const [resellOpen, setResellOpen] = useState(false)
  const { tpl, choose } = useTripTemplate()
  const rates = useQuery({
    queryKey: ['market-rates', id],
    queryFn: () => api.get<MarketRate[]>(`/marketplace/${id}/rates`),
    enabled: !!item?.useRateCalendar,
  })

  if (isLoading) return <Spinner />
  if (error || !item) return <ErrorNote error={error ?? new Error('Not found')} />

  const def = CATEGORY_MAP[item.category]
  const Icon = categoryIcon(item.category)
  const attrs = def.fields.filter((f) => item.attributes?.[f.key] && (item.isOwn || !PRIVATE_ATTRIBUTES.has(f.key)) && f.key !== 'latitude' && f.key !== 'longitude')
  const lat = Number(item.attributes?.latitude), lng = Number(item.attributes?.longitude)
  const hasMap = !!item.attributes?.latitude && !!item.attributes?.longitude && Number.isFinite(lat) && Number.isFinite(lng) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180

  const asidePanel = (
        <>
          <div className="card p-5">
            {item.price != null && item.event?.from != null ? (
              <>
                <p className="text-xs text-muted">{item.access === 'own' ? 'Your own price' : 'Your price'} from, per ticket</p>
                <p className="text-3xl font-bold text-brand">{money(item.event.from, item.currency)}</p>
                <Fx amount={item.event.from} currency={item.currency} className="block text-sm text-muted" />
                {item.event.earlyBird && <p className="text-xs font-semibold text-emerald-700">Early bird {item.event.earlyBirdPercent}% off till {date(item.event.earlyBirdUntil)}</p>}
                {item.priceTier && item.priceTier !== 'Own' && <Badge tone={item.priceTier === 'Open' ? 'gray' : 'green'} className="mt-1">{TIER_LABELS[item.priceTier]} price</Badge>}
              </>
            ) : item.price != null && item.cruise?.from != null ? (
              <>
                <p className="text-xs text-muted">{item.access === 'own' ? 'Your own fare' : 'Your fare'} from, per person (2 sharing)</p>
                <p className="text-3xl font-bold text-brand">{money(item.cruise.from, item.currency)}</p>
                <Fx amount={item.cruise.from} currency={item.currency} className="block text-sm text-muted" />
                {(item.cruise.portCharges + item.cruise.gratuities) > 0 && <p className="text-xs text-muted">+ {money(item.cruise.portCharges + item.cruise.gratuities, item.currency)} port charges &amp; gratuities per guest</p>}
                {item.priceTier && item.priceTier !== 'Own' && <Badge tone={item.priceTier === 'Open' ? 'gray' : 'green'} className="mt-1">{TIER_LABELS[item.priceTier]} price</Badge>}
              </>
            ) : item.price != null ? (
              <>
                <p className="text-xs text-muted">{item.useRateCalendar || item.rateCard ? 'From' : item.access === 'own' ? 'Your own price' : 'Your price'} per {item.category === 'Charter' && readCharterView(item.attributes?.charterView) ? unitWord(readCharterView(item.attributes?.charterView)!.basis) : item.unit}{item.rateCard ? '' : item.isPerNight ? (item.category === 'Car' ? ' / day' : ' / night') : ''}</p>
                <p className="text-3xl font-bold text-brand">{money(item.price, item.currency)}</p>
                <Fx amount={item.price} currency={item.currency} className="block text-sm text-muted" />
                {item.category === 'Helicopter' && item.attributes?.privateFlightPrice != null && (
                  <p className="mt-2 rounded-lg bg-paper px-3 py-2 text-sm">
                    <span className="text-muted">Private flight (up to {String(item.attributes.privateSeats)} persons)</span><br />
                    <b className="text-lg text-brand">{money(Number(item.attributes.privateFlightPrice), item.currency)}</b> <span className="text-xs text-muted">whole helicopter</span>
                  </p>
                )}
                {item.priceTier && item.priceTier !== 'Own' && <Badge tone={item.priceTier === 'Open' ? 'gray' : 'green'} className="mt-1">{TIER_LABELS[item.priceTier]} price</Badge>}
              </>
            ) : (
              <p className="flex items-center gap-2 text-lg font-semibold text-muted"><Lock className="size-5" /> Price on request</p>
            )}
            <p className="mt-1 text-sm text-muted">{plural(item.availableQuantity, item.unit)} available</p>
            <DealCompare item={item} />
            {item.access !== 'own' && <ListingOffers inventoryId={item.id} />}
            {['Holidays', 'Sightseeing', 'Activity'].includes(item.category) && (
              <Link to={`/app/brochures/new?listing=${item.id}`} className="mt-3 mr-4 inline-flex items-center gap-1.5 text-sm font-semibold text-brand" data-make-brochure>
                <BookOpen className="size-4" /> Make a brochure for your customers
              </Link>
            )}
            {item.access !== 'own' && (
              <Link to={`/app/product-requests?from=${item.id}`} className="mt-3 inline-flex items-center gap-1.5 text-sm font-semibold text-brand">
                <MessageSquarePlus className="size-4" /> Need it customised? Request offers from suppliers
              </Link>
            )}

            <div className="mt-5 space-y-3">
              <ListingRewards listingId={item.id} />
              {item.access === 'connected' && (
                <>
                  <Button className="w-full" size="lg" variant="accent" onClick={() => setBookOpen(true)} disabled={item.availableQuantity < 1}>Book now</Button>
                  <p className="text-center text-xs text-muted">Credit available with this seller: <b>{money(item.creditAvailable, item.currency)}</b></p>
                </>
              )}
              {item.access === 'own' && <Button className="w-full" size="lg" onClick={() => setBookOpen(true)} disabled={item.availableQuantity < 1}>Book in-house</Button>}
              {item.canRequest && item.access !== 'connected' && (
                <>
                  <Button className="w-full" size="lg" variant="accent" onClick={() => setBookOpen(true)} disabled={item.availableQuantity < 1}>
                    {item.bookingMode === 'Online' && item.sellerPays === 'gateway' ? 'Book & pay now' : item.bookingMode === 'Online' && item.sellerPays === 'link' ? 'Book now' : 'Send booking request'}
                  </Button>
                  <p className="text-xs text-muted">
                    {item.bookingMode === 'Online' && item.sellerPays === 'gateway' ? `Pay ${item.seller.agencyName} directly online. Your booking is confirmed as soon as it's paid.`
                      : item.bookingMode === 'Online' && item.sellerPays === 'link' ? `Your booking goes live at once. Pay ${item.seller.agencyName} on their own payment link.`
                      : item.bookingMode === 'RequestOnly' ? 'No payment now. The seller accepts, offers a new price, or declines.'
                      : 'The seller will contact you to confirm and agree payment (online or offline), then issue the ticket.'}
                  </p>
                  <div className="border-t border-line pt-3">
                    {item.access === 'none' && (
                      <>
                        <p className="mb-2 text-xs text-muted">Book often with this supplier? Ask for a credit account: bookings on credit, with instant confirmation on Online listings.</p>
                        <Button className="w-full" variant="outline" onClick={() => setRequestOpen(true)}><Handshake className="size-4" /> Request credit account</Button>
                      </>
                    )}
                    {item.access === 'pending' && <p className="text-xs text-muted"><Clock className="mr-1 inline size-3.5" />Your credit account request is waiting for the seller.</p>}
                    {item.access === 'rejected' && <p className="text-xs text-muted">The seller declined a credit account. You can still book on request.</p>}
                  </div>
                </>
              )}
              {item.access === 'blocked' && <Notice tone="amber">This seller is not accepting bookings from you right now.</Notice>}
            </div>
          </div>

          <div className="card p-5">
            <p className="label">Supplier</p>
            <div className="flex items-start gap-3">
              <Building2 className="size-9 rounded-lg bg-brand-light p-2 text-brand" />
              <div>
                <p className="font-semibold">{item.seller.agencyName}</p>
                <p className="text-sm text-muted">{flag(item.sellerMarket)} {item.seller.city}, {item.seller.country}</p>
                <TrustBadgeRow trust={item.trust} className="mt-1" />
                <SlaLine trust={item.trust} className="mt-1 flex" />
                {item.trust?.medianResponseMinutes != null && <p className="text-xs text-muted">Usually answers in {item.trust.medianResponseMinutes < 60 ? `${item.trust.medianResponseMinutes} min` : `${Math.round(item.trust.medianResponseMinutes / 60)} h`}</p>}
              </div>
            </div>
            <Link to={`/app/marketplace?sellerId=${item.seller.id}`} className="mt-3 inline-block text-sm font-semibold text-brand hover:underline">More from this supplier</Link>
            <SellerReviews sellerId={item.seller.id} />
          </div>

          {(item.canResell || item.myResaleId) && (
            <div className="card p-5">
              <p className="label">Resell to your buyers</p>
              {item.myResaleId ? (
                <p className="text-sm">You already resell this. <Link to={`/app/inventory/${item.myResaleId}`} className="font-semibold text-brand underline">Edit your listing</Link></p>
              ) : (
                <>
                  <p className="text-sm text-muted">List this under your own name, in your currency and at your prices. Stock stays live from this supplier, and bookings are passed up automatically on your credit.</p>
                  <Button className="mt-3 w-full" variant="outline" onClick={() => setResellOpen(true)}><Repeat className="size-4" /> Resell this</Button>
                </>
              )}
            </div>
          )}
        </>
  )
  const extras = (
    <>
      {/* Phones: price and the book button always in reach at the bottom (the details above can be long). */}
      {(() => {
        const from = item.event?.from ?? item.cruise?.from ?? item.price
        const label = item.access === 'connected' ? 'Book now' : item.access === 'own' ? 'Book in-house'
          : item.canRequest ? (item.bookingMode === 'Online' && item.sellerPays === 'gateway' ? 'Book & pay' : item.bookingMode === 'Online' && item.sellerPays === 'link' ? 'Book now' : 'Send request') : null
        if (!label) return null
        return (
          <>
            <div className="h-20 lg:hidden" />
            <div className="mobile-dock fixed inset-x-0 z-30 flex items-center gap-3 border-t border-line bg-white/95 px-4 py-2.5 backdrop-blur lg:hidden">
              <div className="min-w-0 flex-1">
                {from != null ? <>
                  <p className="text-[11px] text-muted">{item.event || item.cruise || item.useRateCalendar || item.rateCard ? 'From' : 'Your price'} per {item.cruise ? 'person' : item.event ? 'ticket' : item.unit}</p>
                  <p className="text-lg leading-tight font-bold text-brand">{money(from, item.currency)}</p>
                </> : <p className="text-sm font-semibold text-muted">Price on request</p>}
              </div>
              <Button size="lg" variant={item.access === 'own' ? 'primary' : 'accent'} onClick={() => setBookOpen(true)} disabled={item.availableQuantity < 1}>{item.availableQuantity < 1 ? 'Sold out' : label}</Button>
            </div>
          </>
        )
      })()}
      <RequestModal open={requestOpen} onClose={() => setRequestOpen(false)} item={item} />
      {resellOpen && <ResellModal item={item} onClose={() => setResellOpen(false)} />}
      {bookOpen && <BookModal item={item} initialRate={selectionFromParam(sp.get('transfer'))} initialAddons={addons} initialDate={pickedDate} initialQty={Number(sp.get('qty')) || 1} initialNights={Number(sp.get('nights')) || 1} initialSailing={pickedSailing} initialShow={pickedShow} initialGuests={Number(sp.get('guests')) || 2} rates={rates.data} onClose={() => { setBookOpen(false); setPickedDate(null); setPickedSailing(null); setPickedShow(null) }} />}
    </>
  )

  // Template 2 · Showcase when chosen (owner, 27 Nov 2026): trips, then hotels, cruise, events, MICE, charter, visa and helicopter ("build as per table").
  const trip = isShowcaseCategory(item.category)
  if (trip && tpl === '2') {
    const pk = item.package
    const tour = isTour(pk)
    const tripLike = isTripCategory(item.category)
    const pics = [...(item.event?.banner ? [item.event.banner] : []), ...item.images, ...(pk?.stops ?? []).map((x) => x.image), ...(pk?.itinerary ?? []).map((d) => d.image)].filter((x): x is string => !!x)
    const duration = tour ? pk?.durationText : pk && (pk.nights != null || pk.days != null) ? `${pk.nights ?? 0}N / ${pk.days ?? (pk.nights ?? 0) + 1}D` : null
    const places = (pk?.destinations ?? []).map((d) => d.city).join(' · ') || [item.origin, item.destination].filter(Boolean).join(' → ')
    const from = item.event?.from ?? item.cruise?.from ?? item.price
    const fromUnit = item.event ? 'ticket' : item.cruise ? 'person (2 sharing)' : item.unit
    const charterV = item.category === 'Charter' ? readCharterView(item.attributes?.charterView) : null
    const about = item.category === 'Hotel' ? <HotelAbout item={item} />
      : item.cruise ? <CruisePage c={item.cruise} currency={item.currency} onPick={item.isOwn || item.canRequest ? (sid) => { setPickedSailing(sid); setBookOpen(true) } : undefined} />
      : item.event ? <EventPage ev={item.event} currency={item.currency} onPick={item.isOwn || item.canRequest ? (sid) => { setPickedShow(sid); setBookOpen(true); focusSeatPicker(400) } : undefined} />
      : item.visa ? <VisaPage v={item.visa} currency={item.currency} />
      : charterV ? <CharterTermsCard v={charterV} rate={item.price ?? null} currency={item.currency} />
      : item.category === 'Helicopter' && item.attributes?.privateFlightPrice != null ? (
        <div className="grid gap-3 sm:grid-cols-2">
          {item.price != null && <div className="rounded-2xl bg-paper p-4"><p className="label">Per person</p><p className="text-2xl font-bold text-brand">{money(item.price, item.currency)}</p></div>}
          <div className="rounded-2xl bg-brand-light p-4"><p className="label">Private flight (up to {String(item.attributes.privateSeats)} persons)</p><p className="text-2xl font-bold text-brand">{money(Number(item.attributes.privateFlightPrice), item.currency)}</p><p className="text-xs text-muted">whole helicopter</p></div>
        </div>) : null
    const aboutTitle = item.category === 'Hotel' ? 'Rooms & amenities' : item.cruise ? 'Itinerary & cabins' : item.event ? 'Shows & tickets' : item.visa ? 'About this visa' : charterV ? 'Charter terms' : 'Flight options'
    const factIcon: Record<string, typeof Clock> = { starRating: Star, roomType: BedDouble, mealPlan: Coffee, visaType: Stamp, processingTime: Clock, shipName: Ship, venue: MapPin, charterType: Compass, miceType: Compass, entry: Ticket }
    const genericFacts = def.fields.filter((f) => f.highlight && item.attributes?.[f.key] && !PRIVATE_ATTRIBUTES.has(f.key)).slice(0, 5)
      .map((f) => ({ icon: factIcon[f.key] ?? Info, label: f.label, value: f.key === 'starRating' && /^\d$/.test(String(item.attributes[f.key])) ? `${item.attributes[f.key]}★` : String(item.attributes[f.key]) }))
    if (item.category === 'Hotel' && item.attributes?.checkInTime) genericFacts.push({ icon: Clock, label: 'Check-in', value: String(item.attributes.checkInTime) })
    const bookLabel = item.access === 'connected' ? 'Book now' : item.access === 'own' ? 'Book in-house'
      : item.canRequest ? (item.bookingMode === 'Online' && item.sellerPays === 'gateway' ? 'Book & pay now' : item.bookingMode === 'Online' && item.sellerPays === 'link' ? 'Book now' : 'Send booking request') : null
    const toggle = (x: string) => setAddons((a) => a.includes(x) ? a.filter((y) => y !== x) : [...a, x])
    const overview = [pk?.overview, item.description].filter(Boolean).join('\n\n')
    const sections: TripSection[] = [
      { id: 'overview', title: 'Overview', icon: Sparkles, content: overview ? <p className="text-[15px] leading-7 whitespace-pre-line">{overview}</p> : null },
      { id: 'about', title: aboutTitle, icon: Info, content: about },
      { id: 'plan', title: tour ? 'Tour details' : item.category === 'Mice' ? 'Programme' : 'Trip plan', icon: Route, content: pk ? (tour
        ? <TourView p={pk} currency={item.currency} instant={item.bookingMode === 'Online'} selected={addons} onToggle={toggle} showcase />
        : <PackageView p={pk} currency={item.currency} unit={item.unit} price={item.price} selected={addons} onToggle={toggle} showcase />) : null },
      { id: 'choices', title: 'Choose your package', icon: Layers, content: Array.isArray(pk?.options) && pk.options.length > 0 ? <ChoicesView groups={pk.options as GroupView[]} currency={item.currency} /> : null },
      { id: 'dates', title: 'Available dates', icon: CalendarDays, content: item.useRateCalendar ? (rates.isLoading ? <Spinner /> : !rates.data?.length ? <p className="text-sm text-muted">No open dates right now.</p> : (
        <div className="flex gap-2 overflow-x-auto pb-2">
          {rates.data.map((r) => {
            const d = new Date(r.date); const soldOut = r.available < 1; const canBook = item.access === 'connected' || item.access === 'own'
            return (
              <button key={r.date} disabled={soldOut || !canBook} onClick={() => { setPickedDate(r.date.slice(0, 10)); setBookOpen(true) }}
                className={cx('flex w-20 shrink-0 flex-col items-center rounded-xl border p-2 text-center text-xs transition', soldOut ? 'border-line bg-paper text-muted' : 'border-line hover:-translate-y-0.5 hover:border-brand hover:bg-brand-light hover:shadow-card', !canBook && 'cursor-default')}>
                <span className="font-semibold text-muted uppercase">{d.toLocaleDateString('en-IN', { weekday: 'short' })}</span>
                <span className="text-lg font-bold">{d.getDate()}</span>
                <span className="text-muted">{d.toLocaleDateString('en-IN', { month: 'short' })}</span>
                <span className={cx('mt-1 font-semibold', soldOut ? 'text-red-600' : 'text-brand')}>{soldOut ? 'Sold out' : r.price != null ? money(r.price, item.currency) : `${r.available} left`}</span>
              </button>
            )
          })}
        </div>)) : null },
      { id: 'included', title: "What's included", icon: CheckCircle2, content: item.inclusions || item.exclusions ? (
        <div className="grid gap-4 sm:grid-cols-2">
          {item.inclusions && <div className="rounded-2xl bg-emerald-50/60 p-4"><p className="mb-2 font-semibold text-emerald-800">Included</p><List text={item.inclusions} tone="green" /></div>}
          {item.exclusions && <div className="rounded-2xl bg-red-50/60 p-4"><p className="mb-2 font-semibold text-red-800">Not included</p><List text={item.exclusions} tone="red" /></div>}
        </div>) : null },
      { id: 'details', title: 'More details', icon: ListChecks, content: attrs.length > 0 && !item.cruise && !item.event ? (
        <dl className="grid grid-cols-2 gap-x-4 gap-y-3 lg:grid-cols-3">
          {attrs.map((f) => (
            <div key={f.key} className={f.type === 'textarea' || f.type === 'multiselect' || f.type === 'themes' ? 'col-span-2 lg:col-span-3' : 'min-w-0 break-words'}>
              <dt className="label">{f.label}{PRIVATE_ATTRIBUTES.has(f.key) && <span className="ml-1 font-normal normal-case">(only you see this)</span>}</dt>
              {f.type === 'multiselect' || f.type === 'themes' ? <dd className="flex flex-wrap gap-1.5">{String(item.attributes[f.key]).split(',').map((x) => x.trim()).filter(Boolean).map((x) => <Badge key={x} tone="brand">{x}</Badge>)}</dd>
                : <dd className="text-sm whitespace-pre-line">{item.attributes[f.key]}</dd>}
            </div>
          ))}
        </dl>) : null },
      { id: 'policies', title: 'Policies', icon: ShieldCheck, content: item.cancellationPolicy || item.terms ? (
        <div className="space-y-4 text-sm">
          {item.cancellationPolicy && <div><p className="label">Cancellation</p><p className="whitespace-pre-line">{item.cancellationPolicy}</p></div>}
          {item.terms && <div><p className="label">Terms</p><p className="whitespace-pre-line text-muted">{item.terms}</p></div>}
        </div>) : null },
      { id: 'map', title: 'Location', icon: MapPin, content: hasMap ? <><LocationMap lat={lat} lng={lng} title={item.title} /><a className="mt-2 inline-block text-sm font-semibold text-brand" target="_blank" rel="noreferrer" href={`https://www.google.com/maps?q=${lat},${lng}`}>Open in Google Maps</a></> : null },
    ]
    return (
      <>
        <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
          <Link to="/app/marketplace" className="inline-flex items-center gap-1 text-sm text-muted hover:text-brand"><ArrowLeft className="size-4" /> Back to Explore</Link>
          <TemplateSwitch value={tpl} onChange={choose} />
        </div>
        <TripShowcase
          title={item.title} images={pics} label={pk?.label} category={def.label} places={item.event ? [...new Set([item.attributes?.venue, item.attributes?.city ?? item.destination].filter(Boolean).map(String))].join(', ') || places : places}
          dates={item.startDate ? `${date(item.startDate)}${item.endDate && item.endDate !== item.startDate ? ` – ${date(item.endDate)}` : ''}` : null}
          badges={<SupplierTag onDark sellerId={item.seller.id} tier={item.priceTier} name={item.seller.agencyName} credit={item.access === 'connected' ? item.creditAvailable : null} currency={item.currency} price={item.price} own={item.access === 'own'} instant={item.access === 'connected' && item.bookingMode === 'Online'} label={item.bookingMode === 'RequestOnly' ? 'Request only' : null} />}
          price={from != null ? <>{item.useRateCalendar || item.event || item.cruise ? <span className="mr-1 text-sm font-medium text-white/80">from</span> : null}{money(from, item.currency)}</> : <span className="text-lg">Price on request</span>}
          priceNote={from != null ? `${item.access === 'own' ? 'Your own price' : 'Your price'} per ${fromUnit}${item.isPerNight && !item.rateCard ? ' / night' : ''}` : null}
          cta={bookLabel ? <button type="button" onClick={() => setBookOpen(true)} disabled={item.availableQuantity < 1} className="tt-cta rounded-full bg-accent-dark px-6 py-2.5 text-sm font-bold text-white shadow-cta transition hover:scale-[1.03] hover:bg-accent-ink disabled:opacity-60" data-tt-book>{item.availableQuantity < 1 ? 'Sold out' : bookLabel}</button> : null}
          facts={!tripLike && item.category !== 'Mice' ? [...genericFacts, { icon: Ticket, label: 'Available', value: plural(item.availableQuantity, item.unit) }] : [
            { icon: Clock, label: 'Duration', value: duration },
            { icon: MapPin, label: tour ? 'Where' : 'Destinations', value: places || null },
            { icon: Compass, label: 'Type', value: tour ? pk?.tourCategory : pk?.packageType },
            { icon: BedDouble, label: 'Stay', value: tour ? null : pk?.hotelCategory ?? (pk?.starRating ? `${pk.starRating}★ hotels` : null) },
            { icon: Users, label: 'Group', value: pk?.groupSize },
            { icon: tour ? Globe2 : Coffee, label: tour ? 'Languages' : 'Meals', value: tour ? pk?.languages?.join(', ') : pk?.meals },
            { icon: CheckCircle2, label: 'Departure', value: item.attributes?.departureType },
            { icon: UserCheck, label: 'Guiding', value: item.attributes?.guidingMethod },
            { icon: Footprints, label: 'Physical level', value: item.attributes?.physicalLevel ?? item.attributes?.difficulty ?? pk?.difficulty },
            { icon: Cake, label: 'Age', value: item.attributes?.ageLimit },
            { icon: Ticket, label: 'Available', value: plural(item.availableQuantity, item.unit) },
          ]}
          highlights={pk?.highlights}
          sections={sections}
          aside={asidePanel}
        />
        {extras}
      </>
    )
  }

  return (
    <>
      <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
        <Link to="/app/marketplace" className="inline-flex items-center gap-1 text-sm text-muted hover:text-brand"><ArrowLeft className="size-4" /> Back to Explore</Link>
        {trip && <TemplateSwitch value={tpl} onChange={choose} />}
      </div>

      <div className="grid grid-cols-[minmax(0,1fr)] gap-6 lg:grid-cols-[minmax(0,1fr)_340px]">
        <div className="space-y-6">
          {isTour(item.package) ? (() => {
            const pics = [...new Set([...item.images, ...(item.package!.stops ?? []).map((x) => x.image).filter((x): x is string => !!x)])]
            return pics.length > 0 && (
              <div className="relative grid gap-2 overflow-hidden rounded-2xl sm:grid-cols-4 sm:grid-rows-2">
                <img src={pics[0]} alt="" className="h-[15.3rem] w-full object-cover sm:col-span-2 sm:row-span-2 sm:h-[18.7rem]" />
                {pics.slice(1, 5).map((src) => <img key={src} src={src} alt="" className="hidden h-[9.1rem] w-full object-cover sm:block" />)}
                {item.package!.label && <span className="absolute top-3 left-3 rounded-full bg-accent px-3 py-1 text-xs font-bold text-deep shadow">{item.package!.label}</span>}
              </div>
            )
          })() : item.event?.banner ? (
            <img src={item.event.banner} alt="" className="h-[13.6rem] w-full rounded-2xl object-cover sm:h-[17rem]" />
          ) : item.images.length > 0 && (
            <div className="grid gap-2 overflow-hidden rounded-xl sm:grid-cols-3">
              <img src={item.images[0]} alt="" className="h-[13.6rem] w-full object-cover sm:col-span-2 sm:row-span-2" />
              {item.images.slice(1, 3).map((src) => <img key={src} src={src} alt="" className="hidden h-[107px] w-full object-cover sm:block" />)}
            </div>
          )}

          <div>
            <div className="flex flex-wrap items-center gap-2">
              <Badge tone="accent"><Icon className="size-3.5" /> {def.label}</Badge>
              <AccessBadge access={item.access} />
              {item.access === 'connected' && item.bookingMode === 'Online' ? <Badge tone="green"><Zap className="size-3" /> Instant on credit</Badge> : <Badge tone="gray"><Clock className="size-3" /> Seller confirms</Badge>}
            </div>
            <SupplierTag className="mt-2" sellerId={item.seller.id} tier={item.priceTier} name={item.seller.agencyName} credit={item.access === 'connected' ? item.creditAvailable : null} currency={item.currency} price={item.price} own={item.access === 'own'} />
            <h1 className="mt-3 text-2xl font-bold">{item.title}</h1>
            <div className="mt-2 flex flex-wrap gap-x-5 gap-y-1 text-sm text-muted">
              {(item.origin || item.destination) && <span className="flex items-center gap-1"><MapPin className="size-4" /> {[item.origin, item.destination].filter(Boolean).join(' → ')}</span>}
              {item.startDate && <span className="flex items-center gap-1"><CalendarDays className="size-4" /> {date(item.startDate)}{item.endDate && item.endDate !== item.startDate ? ` – ${date(item.endDate)}` : ''}</span>}
            </div>
          </div>

          {attrs.length > 0 && !item.cruise && !item.event && (
            <Card title="Details">
              <dl className="grid grid-cols-2 gap-x-4 gap-y-3 lg:grid-cols-3">
                {attrs.map((f) => (
                  <div key={f.key} className={f.type === 'textarea' || f.type === 'multiselect' || f.type === 'themes' ? 'col-span-2 lg:col-span-3' : 'min-w-0 break-words'}>
                    <dt className="label">{f.label}{PRIVATE_ATTRIBUTES.has(f.key) && <span className="ml-1 font-normal normal-case">(only you see this)</span>}</dt>
                    {f.type === 'multiselect' || f.type === 'themes' ? (
                      <dd className="flex flex-wrap gap-1.5">{String(item.attributes[f.key]).split(',').map((s) => s.trim()).filter(Boolean).map((s) => <Badge key={s} tone="brand">{s}</Badge>)}</dd>
                    ) : <dd className="text-sm whitespace-pre-line">{item.attributes[f.key]}</dd>}
                  </div>
                ))}
              </dl>
            </Card>
          )}

          {item.package && isTour(item.package) && (
            <Card title={<span className="flex items-center gap-2">About this tour{item.package.tourCategory && <span className="rounded-full bg-brand-light px-2 py-0.5 text-xs text-brand">{item.package.tourCategory}</span>}</span>}>
              <TourView p={item.package} currency={item.currency} instant={item.bookingMode === 'Online'} selected={addons} onToggle={(id) => setAddons((a) => a.includes(id) ? a.filter((x) => x !== id) : [...a, id])} />
            </Card>
          )}
          {item.package && !isTour(item.package) && (
            <Card title={<span className="flex items-center gap-2">Package details{item.package.label && <span className="rounded-full bg-accent-light px-2 py-0.5 text-xs text-accent">{item.package.label}</span>}</span>}>
              {Array.isArray(item.package.options) && item.package.options.length > 0 && <Card title="Choose your package: hotels, flights, transport, meals"><ChoicesView groups={item.package.options as GroupView[]} currency={item.currency} /></Card>}
              <PackageView p={item.package} currency={item.currency} unit={item.unit} price={item.price} selected={addons} onToggle={(id) => setAddons((a) => a.includes(id) ? a.filter((x) => x !== id) : [...a, id])} />
            </Card>
          )}

          {item.category === 'Airline' && (parseLegs(item.attributes?.legs) || parseLegs(item.attributes?.returnLegs)) && (
            <Card title={`Connecting flight · ${stopsSummary({ stops: String(item.attributes?.stops ?? ''), legs: parseLegs(item.attributes?.legs) })}`}>
              <div className="space-y-3" data-listing-journey>
                {parseLegs(item.attributes?.legs) && <FlightJourney legs={parseLegs(item.attributes?.legs)!} title={parseLegs(item.attributes?.returnLegs) ? 'Onward' : undefined} />}
                {parseLegs(item.attributes?.returnLegs) && <FlightJourney legs={parseLegs(item.attributes?.returnLegs)!} title="Return" />}
                <p className="text-xs text-muted">Times are local at each airport. Check whether your travellers need a transit visa for the via airports.</p>
              </div>
            </Card>
          )}
          {item.category === 'Insurance' && readTable(item.attributes?.insuranceTable) && <Card title="Price per traveller"><InsuranceTableView t={readTable(item.attributes?.insuranceTable)!} currency={item.currency} /></Card>}
          {item.category === 'Rail' && !!readRail(item.attributes?.railPrices)?.length && <Card title="Pass options"><RailPricesView list={readRail(item.attributes?.railPrices)!} currency={item.currency} /></Card>}
          {item.category === 'Charter' && readCharterView(item.attributes?.charterView) && <Card title="Charter terms"><CharterTermsCard v={readCharterView(item.attributes?.charterView)!} rate={item.price ?? null} currency={item.currency} /></Card>}
          {item.visa && <Card title="About this visa"><VisaPage v={item.visa} currency={item.currency} /></Card>}
          {item.bus && <Card title="Route, points and amenities"><BusFacts bus={item.bus} /></Card>}
          {item.event && <Card title="About this event"><EventPage ev={item.event} currency={item.currency} onPick={item.isOwn || item.canRequest ? (sid) => { setPickedShow(sid); setBookOpen(true); focusSeatPicker(400) } : undefined} /></Card>}
          {item.cruise && <Card title="About this cruise"><CruisePage c={item.cruise} currency={item.currency} onPick={item.isOwn || item.canRequest ? (sid) => { setPickedSailing(sid); setBookOpen(true) } : undefined} /></Card>}

          {item.rateCard && (
            <Card title="Rate card" action={<span className="text-xs text-muted">{item.access === 'own' ? 'Your own prices' : 'Your prices'} per {item.unit}</span>}>
              <RateCardPicker card={item.rateCard} currency={item.currency} />
              <TripMap plan={transferPlan(item.rateCard)} title="Transfer routes on the map" className="mt-4" />
            </Card>
          )}

          {hasMap && (
            <Card title={<span className="flex items-center gap-2"><MapPin className="size-4" /> Map</span>} action={<a className="text-sm font-semibold text-brand" target="_blank" rel="noreferrer" href={`https://www.google.com/maps?q=${lat},${lng}`}>Open in Google Maps</a>}>
              <LocationMap lat={lat} lng={lng} title={item.title} />
            </Card>
          )}

          {item.useRateCalendar && (
            <Card title={<span className="flex items-center gap-2"><CalendarDays className="size-4" /> Available dates</span>}>
              {rates.isLoading ? <Spinner /> : !rates.data?.length ? <p className="text-sm text-muted">No open dates right now.</p> : (
                <div className="flex gap-2 overflow-x-auto pb-2">
                  {rates.data.map((r) => {
                    const d = new Date(r.date)
                    const soldOut = r.available < 1
                    const canBook = item.access === 'connected' || item.access === 'own'
                    return (
                      <button
                        key={r.date}
                        disabled={soldOut || !canBook}
                        onClick={() => { setPickedDate(r.date.slice(0, 10)); setBookOpen(true) }}
                        className={cx('flex w-20 shrink-0 flex-col items-center rounded-lg border p-2 text-center text-xs transition-colors',
                          soldOut ? 'border-line bg-paper text-muted' : 'border-line hover:border-brand hover:bg-brand-light', !canBook && 'cursor-default')}
                      >
                        <span className="font-semibold text-muted uppercase">{d.toLocaleDateString('en-IN', { weekday: 'short' })}</span>
                        <span className="text-lg font-bold">{d.getDate()}</span>
                        <span className="text-muted">{d.toLocaleDateString('en-IN', { month: 'short' })}</span>
                        <span className={cx('mt-1 font-semibold', soldOut ? 'text-red-600' : 'text-brand')}>{soldOut ? 'Sold out' : r.price != null ? money(r.price, item.currency) : `${r.available} left`}</span>
                      </button>
                    )
                  })}
                </div>
              )}
              {item.access !== 'connected' && item.access !== 'own' && <p className="mt-2 text-xs text-muted">Prices per date are shown once the seller accepts your request.</p>}
            </Card>
          )}

          {item.description && <Card title="Description"><p className="text-sm leading-6 whitespace-pre-line">{item.description}</p></Card>}

          <div className="grid gap-4 sm:grid-cols-2">
            {item.inclusions && <Card title="Inclusions"><List text={item.inclusions} tone="green" /></Card>}
            {item.exclusions && <Card title="Exclusions"><List text={item.exclusions} tone="red" /></Card>}
          </div>
          {item.cancellationPolicy && <Card title="Cancellation policy"><p className="text-sm whitespace-pre-line">{item.cancellationPolicy}</p></Card>}
          {item.terms && <Card title="Terms"><p className="text-sm whitespace-pre-line text-muted">{item.terms}</p></Card>}
        </div>

        {/* Action panel */}
        <aside className="space-y-4 lg:sticky lg:top-6 lg:self-start">
          {asidePanel}
        </aside>
      </div>

      {extras}
    </>
  )
}

function List({ text, tone }: { text: string; tone: 'green' | 'red' }) {
  return (
    <ul className="space-y-1 text-sm">
      {text.split('\n').filter(Boolean).map((l) => (
        <li key={l} className="flex gap-2"><span className={tone === 'green' ? 'text-emerald-600' : 'text-red-500'}>{tone === 'green' ? '✓' : '✕'}</span>{l}</li>
      ))}
    </ul>
  )
}

function RequestModal({ open, onClose, item }: { open: boolean; onClose: () => void; item: MarketItem }) {
  const qc = useQueryClient()
  const [message, setMessage] = useState('')
  const m = useMutation({
    mutationFn: () => api.post('/connections/request', { sellerId: item.seller.id, inventoryId: item.id, message }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['market-item'] })
      void qc.invalidateQueries({ queryKey: ['marketplace'] })
      void qc.invalidateQueries({ queryKey: ['connections'] })
      onClose()
    },
  })
  return (
    <Modal open={open} onClose={onClose} title={`Request access: ${item.seller.agencyName}`} size="sm">
      <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); m.mutate() }}>
        <p className="text-sm text-muted">Once the seller accepts, you can see prices and book all inventory they share with you. The seller sets your markup and credit limit.</p>
        <Textarea label="Message to seller" rows={4} value={message} onChange={(e) => setMessage(e.target.value)} placeholder="Introduce your agency and the volume you expect." />
        <ErrorNote error={m.error} />
        <Button type="submit" className="w-full" loading={m.isPending}>Send request</Button>
      </form>
    </Modal>
  )
}

function BookModal({ item, initialDate, initialQty = 1, initialNights = 1, rates, onClose, initialAddons = [], initialRate = null, initialSailing = null, initialShow = null, initialGuests = 2 }: { item: MarketItem; initialDate?: string | null; initialQty?: number; initialNights?: number; rates?: MarketRate[]; onClose: () => void; initialAddons?: string[]; initialRate?: RateSelection | null; initialSailing?: string | null; initialShow?: string | null; initialGuests?: number }) {
  const qc = useQueryClient()
  const nav = useNavigate()
  // MICE (25 Nov 2026): per delegate with a minimum group; the booking starts at the minimum.
  const miceMin = item.category === 'Mice' ? Number(item.attributes?.minGroup) || 0 : 0
  const [quantity, setQuantity] = useState(Math.max(1, initialQty, miceMin))
  const firstOpen = rates?.find((r) => r.available > 0)?.date.slice(0, 10)
  const [travelDate, setTravelDate] = useState(initialDate ?? (item.useRateCalendar ? firstOpen ?? '' : toDateInput(item.startDate)))
  const [nights, setNights] = useState(Math.max(1, initialNights))
  const connected = item.access === 'connected'
  // Credit-aware default (27 Nov 2026, design review): no credit left = "Request & pay separately" from the start.
  const creditLeft = item.creditAvailable
  // The buyer's account with this seller (3 Dec 2026): credit, top-up balance or both; credit stops while a payment is overdue.
  const acct = useAccountWith(item.seller.id, connected).data
  const [payDirect, setPayDirect] = useState(!connected || (creditLeft != null && creditLeft <= 0))
  const [payTouched, setPayTouched] = useState(false)
  const formId = useId()
  // "Book for this customer" from a CRM lead fills the customer and offers the travellers (27 Nov 2026).
  const [bookFor] = useState(getBookFor)
  const [customerName, setCustomerName] = useState(bookFor?.name ?? '')
  const [customerPhone, setCustomerPhone] = useState(bookFor?.phone ?? '')
  const [customerEmail, setCustomerEmail] = useState(bookFor?.email ?? '')
  const [lastTravellers, setLastTravellers] = useState<CustomerMatch['travellers']>(bookFor?.travellers ?? [])
  const [notes, setNotes] = useState('')
  const [travellers, setTravellers] = useState<Traveller[]>([{ name: '', age: null, gender: '', documentNumber: '' }])
  const [done, setDone] = useState<Booking | null>(null)
  const checkout = useCheckout(() => { if (done) void api.get<Booking>(`/bookings/${done.id}`).then(setDone) })
  const [cardRate, setRate] = useState<RateSelection | null>(initialRate && item.rateCard ? withTrip(item.rateCard, initialRate) : null)
  const [pkgAddons, setPkgAddons] = useState<string[]>(initialAddons)
  // Holiday choices (hotel category, flights, transport, meals): one per group; a group not picked = its included first choice.
  const choiceGroups: GroupView[] = Array.isArray(item.package?.options) ? item.package!.options as GroupView[] : []
  const [choices, setChoices] = useState<Record<string, string>>({})
  // Helicopter: per person, or the whole helicopter privately (all its seats, one price at this buyer's level).
  const privateSeats = item.category === 'Helicopter' ? Number(item.attributes?.privateSeats) || 0 : 0
  const privatePrice = item.attributes?.privateFlightPrice != null ? Number(item.attributes.privateFlightPrice) : null
  const [heliPrivate, setHeliPrivate] = useState(false)
  const heli = privateSeats > 0
  // Holidays priced by occupancy: travellers by room type (twin, single, triple, child with / without bed, infant).
  const fares = item.package?.fares && !isTour(item.package) && !item.useRateCalendar ? item.package.fares : null
  const [occ, setOcc] = useState<PackagePick>({ twin: Math.max(2, initialQty - (initialQty % 2)), single: 0, triple: 0, childBed: 0, childNoBed: 0, infant: 0 })
  const occSeats = pickSeats(occ)
  // Hotels priced by occupancy: one entry per room (adults, children with / without extra bed).
  const hotelInfo = item.hotel ?? null
  const [rooms, setRooms] = useState<HotelRoomPick[]>(() => Array.from({ length: Math.max(1, initialQty) }, () => ({ adults: 2, childBed: 0, childNoBed: 0 })))
  useEffect(() => { if (fares) setTravellers((ts) => Array.from({ length: Math.max(1, occSeats + occ.infant) }, (_, k) => ts[k] ?? { name: '', age: null, gender: '', documentNumber: '' })) }, [occSeats, occ.infant]) // eslint-disable-line react-hooks/exhaustive-deps
  // Bus: exact seats, boarding and dropping point; one traveller per seat.
  const [pick, setPick] = useState<BusPick>({ seats: [], boardingId: null, droppingId: null })
  const isBus = !!item.bus
  // Tours: a time slot and ticket types; one traveller per ticket.
  const tourInfo = isTour(item.package) ? item.package! : null
  const [tour, setTour] = useState<TourPick>({ slotId: null, tickets: tourInfo?.tickets?.length ? { [tourInfo.tickets[0].id]: Math.max(1, initialQty) } : {} })
  const tourPax = tourInfo?.tickets?.length ? tourPeople(tour) : quantity
  // Visa: adults, children and express; one traveller per applicant.
  const visaInfo = item.visa ?? null
  const [visa, setVisa] = useState<VisaPick>({ adults: Math.max(1, initialQty), children: 0, express: false })
  const visaPax = visa.adults + visa.children
  useEffect(() => { if (visaInfo) setTravellers((ts) => Array.from({ length: Math.max(1, visaPax) }, (_, k) => ts[k] ?? { name: '', age: null, gender: '', documentNumber: '' })) }, [visaPax]) // eslint-disable-line react-hooks/exhaustive-deps
  // Cruise: a sail date and one entry per cabin (category, adults, children); one traveller per guest.
  const cruiseInfo = item.cruise ?? null
  const cruiseLeft = useQuery({ queryKey: ['cruise-left', item.id], queryFn: () => api.get<CruiseLeft[]>(`/marketplace/${item.id}/cruise-cabins`), enabled: !!cruiseInfo })
  const [cruise, setCruise] = useState<CruisePick>(() => {
    const s = cruiseInfo?.sailings.find((x) => x.id === initialSailing) ?? cruiseInfo?.sailings.find((x) => initialDate && x.date.slice(0, 10) === initialDate) ?? cruiseInfo?.sailings[0]
    if (!cruiseInfo || !s) return { sailingId: null, rooms: [] }
    const best = [...s.fares].filter((f) => f.cabins > 0).sort((a, b) => (a.perPerson ?? 0) - (b.perPerson ?? 0))[0]
    const max = cruiseInfo.cabins.find((x) => x.id === best?.cabinId)?.maxGuests ?? 4
    return { sailingId: s.id, rooms: best ? [{ cabinId: best.cabinId, adults: Math.max(1, Math.min(initialGuests, max)), children: 0 }] : [] }
  })
  const cruiseSailing = cruiseInfo?.sailings.find((s) => s.id === cruise.sailingId) ?? null
  // Event: a show, exact seats and standing tickets.
  const eventInfo = item.event ?? null
  const [evPick, setEvPick] = useState<EventPick>(() => ({ showId: eventInfo?.shows.find((s) => s.id === initialShow)?.id ?? eventInfo?.shows.find((s) => initialDate && s.start.slice(0, 10) === initialDate)?.id ?? eventInfo?.shows[0]?.id ?? null, seats: [], standing: {} }))
  const eventShow = eventInfo?.shows.find((s) => s.id === evPick.showId) ?? null
  const evCount = pickCount(evPick)
  const cruisePax = cruiseGuests(cruise)
  useEffect(() => { if (cruiseInfo) setTravellers((ts) => Array.from({ length: Math.max(1, cruisePax) }, (_, k) => ts[k] ?? { name: '', age: null, gender: '', documentNumber: '' })) }, [cruisePax]) // eslint-disable-line react-hooks/exhaustive-deps
  // Insurance (25 Nov 2026): trip length + each traveller's age; rail: a pass option + travellers by type. Priced per traveller on the server.
  const insTable = item.category === 'Insurance' ? readTable(item.attributes?.insuranceTable) : null
  const railList = item.category === 'Rail' ? readRail(item.attributes?.railPrices) : null
  const rails = railList?.length ? railList : null
  const [insDays, setInsDays] = useState(7)
  const [insCount, setInsCount] = useState(Math.max(1, initialQty))
  const [railPick, setRailPick] = useState<RailPick>({ optionId: rails?.[0]?.id ?? '', adults: Math.max(1, initialQty), youths: 0, seniors: 0, children: 0 })
  const railCount = railPick.adults + railPick.youths + railPick.seniors + railPick.children
  useEffect(() => { if (insTable || rails) setTravellers((ts) => Array.from({ length: Math.max(1, insTable ? insCount : railCount) }, (_, k) => ts[k] ?? { name: '', age: null, gender: '', documentNumber: '' })) }, [insCount, railCount]) // eslint-disable-line react-hooks/exhaustive-deps
  // Charter (25 Nov 2026): hours / days, guests, start time, route and extras; priced per charter on the server.
  const charterV = item.category === 'Charter' ? readCharterView(item.attributes?.charterView) : null
  const [charter, setCharter] = useState<CharterPick>({ units: charterV?.minUnits ?? 1, guests: 1, time: null, route: null, extras: [] })
  const insAges = travellers.slice(0, insCount).map((t) => (t.age == null || String(t.age) === '' ? null : Number(t.age)))
  const insReady = !!insTable && insAges.length === insCount && insAges.every((a) => a != null && a >= 0)
  // "Add travel insurance" on holidays, flights, visas and cruises: a separate booking with the chosen plan, made right after this one.
  const canAddIns = ['Holidays', 'Airline', 'Visa', 'Cruise'].includes(item.category)
  const [insAdd, setInsAdd] = useState<InsuranceAddOnValue>(null)
  const [insBooking, setInsBooking] = useState<Booking | null>(null)
  const [insError, setInsError] = useState<string | null>(null)
  // Package add-ons travel as "extras" of the selection (priced per person on the server).
  const rate: RateSelection | null = insTable ? (insReady ? { optionId: 'ins', guided: false, extras: [], insurance: { days: insDays, ages: insAges as number[] } } : null)
    : rails ? (railCount > 0 ? { optionId: 'rail', guided: false, extras: [], rail: railPick } : null)
    : charterV ? { optionId: 'charter', guided: false, extras: [], charter }
    : heli && heliPrivate ? { optionId: 'private', guided: false, extras: [] } : eventInfo ? (evCount ? { optionId: 'event', guided: false, extras: [], event: evPick } : null) : cruiseInfo ? (cruise.rooms.length ? { optionId: 'cruise', guided: false, extras: [], cruise } : null) : visaInfo ? { optionId: 'visa', guided: false, extras: [], visa } : tourInfo ? { optionId: 'tour', guided: false, extras: pkgAddons, tour }
    : isBus ? (pick.seats.length ? { optionId: 'bus', guided: false, extras: [], bus: pick } : null)
    : item.rateCard ? cardRate : hotelInfo ? { optionId: 'hotel', guided: false, extras: pkgAddons, hotel: { rooms } } : fares ? { optionId: 'package', guided: false, extras: pkgAddons, package: occ, choices } : pkgAddons.length || choiceGroups.length ? { optionId: 'package', guided: false, extras: pkgAddons, choices } : null
  const perNight = item.isPerNight && !item.rateCard
  // Transfers: the journey (date and time, passengers, bags) sets the date; seats and bags decide how many vehicles.
  const tOption = (item.rateCard ? vehicleCard(item.rateCard, cardRate?.vehicleId) : null)?.options.find((o) => o.id === cardRate?.optionId) ?? (cardRate?.optionId === 'km' ? kmOption(item.rateCard, cardRate.trip) : undefined)
  const isTransfer = isTransferGroup(tOption?.group) && !!cardRate?.trip
  const chosenVehicle = item.rateCard?.vehicles?.find((v) => v.id === cardRate?.vehicleId)
  const seats = chosenVehicle?.seats ?? (Number(item.attributes?.seats) || null)
  const bags = chosenVehicle?.bags ?? (Number(item.attributes?.bags) || null)
  const baseVehicle = { name: [item.attributes?.vehicleType, item.attributes?.model].filter(Boolean).join(' · ') || 'Standard vehicle', seats: Number(item.attributes?.seats) || null, bags: Number(item.attributes?.bags) || null }
  const trip = cardRate?.trip ?? null
  const qtyUsed = insTable ? insCount : rails ? railCount : heli && heliPrivate ? privateSeats : eventInfo ? evCount : cruiseInfo ? cruise.rooms.length : visaInfo ? visaPax : tourInfo ? tourPax : hotelInfo ? rooms.length : fares ? occSeats : isBus ? pick.seats.length : isTransfer && tOption?.shared ? 1 : quantity
  const dateUsed = eventShow ? eventShow.start.slice(0, 10) : cruiseSailing ? cruiseSailing.date.slice(0, 10) : isTransfer && trip?.pickupAt ? trip.pickupAt.slice(0, 10) : travelDate

  // Offers & vouchers: a code the buyer applies (else the best automatic offer is in the quote).
  const [voucher, setVoucher] = useState('')
  const [promoCode, setPromoCode] = useState<string | null>(null)
  // Gift cards (2 Dec 2026): this buyer's cards from this seller can pay the booking (paid separately).
  const [giftCardId, setGiftCardId] = useState<number | null>(null)
  const giftCards = useQuery({ queryKey: ['gift', 'usable', item.seller.id, item.currency], queryFn: () => api.get<GiftCardRow[]>(`/gift-cards/usable?sellerId=${item.seller.id}&currency=${item.currency}`), enabled: item.access !== 'own', staleTime: 60_000 })
  const quote = useQuery({
    queryKey: ['quote', item.id, qtyUsed, dateUsed, nights, rate, promoCode],
    queryFn: () => api.post<Quote>('/marketplace/quote', { inventoryId: item.id, quantity: qtyUsed, travelDate: dateUsed || null, nights, rate, promoCode }),
    enabled: qtyUsed > 0 && (!insTable || insReady) && (!eventInfo || (!!eventShow && evCount > 0)) && (!cruiseInfo || (!!cruiseSailing && cruise.rooms.every((r) => !!r.cabinId))) && (!item.useRateCalendar || !!travelDate) && (!item.rateCard || (!!rate && !!rate.optionId && (rate.optionId !== 'km' || (!!rate.trip?.from && !!rate.trip?.to)))) && (!isBus || pick.seats.length > 0) && (!tourInfo || (tourPax > 0 && (!tourInfo.slots?.length || !!tour.slotId))),
    retry: false,
  })
  const total = quote.data?.total ?? 0
  const fromTopup = connected && !payDirect && !!acct?.connected && acct.payMode !== 'Credit' && !!quote.data && acct.advance >= total
  const heldOverdue = connected && !payDirect && !fromTopup && !!acct?.held
  const overCredit = connected && !payDirect && ((item.creditAvailable != null && total > item.creditAvailable) || heldOverdue)
  // The total is more than the credit left (or none is left): request & pay separately by default, the credit option greyed.
  const creditShort = connected && creditLeft != null && (creditLeft <= 0 || (!!quote.data && total > creditLeft))
  useEffect(() => { if (creditShort && !payTouched && !payDirect) setPayDirect(true) }, [creditShort, payTouched, payDirect])
  const creditText = acct?.connected && acct.payMode === 'Topup' ? `Balance ${money(acct.advance, item.currency)}`
    : acct?.connected && acct.payMode === 'Both' ? `Balance ${money(acct.advance, item.currency)} · credit ${money(Math.max(0, acct.creditLeft), item.currency)}`
    : creditLeft == null ? '' : creditLeft < 0 ? `${money(0, item.currency)} left (${money(-creditLeft, item.currency)} over)` : `Available ${money(creditLeft, item.currency)}`
  const isRequest = item.access !== 'own' && (payDirect || overCredit || item.bookingMode !== 'Online')

  // Travellers' documents by product (26 Nov 2026, server DocRules): none / any ID (type by the buyer's market) / passport; required before booking,
  // optional, or upload later. Visas: passport front + back required (into the visa tracker).
  const docRule: DocRule = item.docs ?? { need: 'passport', mode: visaInfo ? 'required' : 'optional', daysBefore: 7, required: !!visaInfo, international: false, source: 'default',
    reason: visaInfo ? 'Visa: passport front and back needed' : 'Passport (optional)', types: [{ code: 'Passport', label: 'Passport', back: true, backRequired: true }], defaultNeed: 'passport', defaultMode: 'optional' }
  const docsAsked = docRule.need !== 'none'
  const [idDocs, setIdDocs] = useState<Record<number, IdFiles>>({})
  const [uploadNote, setUploadNote] = useState<string | null>(null)
  const missingPassport = docRule.required && travellers.some((t, i) => t.name.trim() && !idComplete(docRule, idDocs[i]))
  const sendPassports = async (b: Booking) => {
    const list = Object.entries(idDocs).flatMap(([i, f]) => {
      const type = f.type ?? docRule.types[0]?.code ?? 'Passport'
      if (type === 'Aadhaar' && !f.masked) return []
      return ([['Front', f.front], ['Back', f.back]] as const).filter(([, file]) => file).map(([part, file]) => ({ i: Number(i), part, file: file!, type, masked: !!f.masked }))
    })
    if (!list.length) return
    let failed = 0
    if (visaInfo) {
      // Visa: into each applicant's tracker (Passport front / back).
      const tracker = await api.get<{ applications: { id: number; travellerIndex: number }[]; checklist: { name: string; frontBack?: boolean }[] }>(`/bookings/${b.id}/visa`)
      const doc = tracker.checklist.find((d) => d.name.toLowerCase().startsWith('passport'))
      for (const x of list) {
        const app = tracker.applications.find((a) => a.travellerIndex === x.i)
        if (!app || !doc) { failed++; continue }
        const fd = new FormData(); fd.append('docName', doc.name); if (doc.frontBack) fd.append('part', x.part); fd.append('file', x.file)
        try { await api.post(`/visa/applications/${app.id}/documents`, fd) } catch { failed++ }
      }
    } else {
      for (const x of list) { try { await uploadTravellerDoc(b.id, x.i, x.type, x.part, x.file, x.masked) } catch { failed++ } }
    }
    setUploadNote(failed ? `${failed} document file(s) could not be uploaded. Add them on the booking.` : `${list.length} document file(s) uploaded.`)
  }
  const m = useMutation({
    mutationFn: async () => { const b = await api.post<Booking>('/bookings', {
      inventoryId: item.id,
      quantity: qtyUsed,
      travelDate: dateUsed || null,
      promoCode,
      giftCardId: payDirect && item.access !== 'own' ? giftCardId : null,
      customerName: customerName || null,
      customerPhone: customerPhone || null,
      customerEmail: customerEmail || null,
      notes: notes || null,
      nights: perNight ? nights : null,
      rate,
      payDirect: item.access === 'own' ? false : payDirect,
      travellers: travellers.filter((t) => t.name.trim()).map((t) => ({ ...t, age: t.age ? Number(t.age) : null })),
    }); await sendPassports(b).catch(() => setUploadNote('Documents could not be uploaded. Add them on the booking.'))
      if (insAdd) {
        try {
          const ib = await api.post<Booking>('/bookings', {
            inventoryId: insAdd.plan.inventoryId, quantity: insAdd.ages.length, travelDate: dateUsed || null, customerName: customerName || null, customerPhone: customerPhone || null,
            customerEmail: customerEmail || null, notes: `Travel insurance for booking ${b.reference}`, nights: null, payDirect: insAdd.plan.access !== 'Connected',
            rate: { optionId: 'ins', guided: false, extras: [], insurance: { days: insAdd.days, ages: insAdd.ages } },
            travellers: travellers.slice(0, insAdd.ages.length).filter((t) => t.name.trim()).map((t) => ({ ...t, age: t.age ? Number(t.age) : null })),
          })
          setInsBooking(ib)
        } catch (e) { setInsError((e as Error).message) }
      }
      return b },
    onSuccess: (b) => {
      setDone(b)
      void noteBookedFor(b.reference, `${b.quantity} × ${item.title}`)
      void qc.invalidateQueries()
      if (b.payOnline) void checkout.start('/payments/booking-checkout', { bookingId: b.id })
    },
  })

  const [scanWarn, setScanWarn] = useState<Record<number, string[]>>({})
  // Customer look-up: picking a customer fills the contact and offers the travellers of their last booking.
  const pickCustomer = (c: CustomerMatch) => { setCustomerName(c.name || customerName); setCustomerPhone(c.phone ?? customerPhone); setCustomerEmail(c.email ?? customerEmail); setLastTravellers(c.travellers) }
  const setT = (i: number, patch: Partial<Traveller>) => setTravellers((ts) => ts.map((t, j) => (j === i ? { ...t, ...patch } : t)))

  if (done) {
    return (
      <Modal open side onClose={onClose} title="Booking placed" size="sm">
        <div className="text-center">
          <CheckCircle2 className="mx-auto size-12 text-emerald-600" />
          <p className="mt-3 font-mono text-lg font-bold text-brand">{done.reference}</p>
          {done.payOnline && done.status === 'Pending' && done.paymentStatus !== 'Paid' && (
            <div className="mt-3 space-y-2">
              <Notice tone="amber">Pay now to confirm instantly. Unpaid bookings are cancelled after 30 minutes.</Notice>
              <Button variant="accent" loading={checkout.busy} onClick={() => void checkout.start('/payments/booking-checkout', { bookingId: done.id })}>Pay {money(done.totalAmount, done.currency)} now</Button>
            </div>
          )}
          {done.paymentLink && done.paymentStatus !== 'Paid' && (
            <a href={done.paymentLink} target="_blank" rel="noreferrer" className="mt-3 inline-flex items-center gap-1 rounded-lg bg-emerald-600 px-4 py-2 text-sm font-semibold text-white">Pay {done.seller.agencyName} on their link</a>
          )}
          <p className="mt-2 text-sm text-muted">
            {done.payOnline && done.status !== 'Confirmed' ? `Complete the payment to ${done.seller.agencyName} to confirm your booking.` : done.status === 'Confirmed' ? (done.paymentLink ? 'Your booking is live. Pay the seller on their link.' : 'Your booking is confirmed.')
              : done.paymentMethod === 'Direct' ? `Request sent to ${done.seller.agencyName}. They will contact you to agree payment and issue the ticket. You can also call them on ${done.counterparty?.phone ?? ''}.`
              : 'Your booking request has been sent. The seller will confirm it shortly.'}
          </p>
          <p className="mt-1 text-sm">Total: <b>{money(done.totalAmount, done.currency)}</b></p>
          {uploadNote && <p className="mt-1 text-xs text-muted">{uploadNote}</p>}
          {insBooking && <p className="mt-2 text-sm" data-ins-booked>Travel insurance: <b className="font-mono">{insBooking.reference}</b> · {money(insBooking.totalAmount, insBooking.currency)} with {insBooking.seller.agencyName}{insBooking.status === 'Confirmed' ? ' (confirmed)' : ' (the agency confirms and sends the policy)'}</p>}
          {insError && <p className="mt-2 text-xs text-red-700">Travel insurance was not booked: {insError}</p>}
          <div className="mt-5 flex justify-center gap-2">
            <Button variant="outline" onClick={onClose}>Close</Button>
            <Button onClick={() => nav('/app/trips')}>View my trips</Button>
          </div>
        </div>
        {checkout.element}
      </Modal>
    )
  }

  const submit = (e: FormEvent) => { e.preventDefault(); if (!missingPassport) m.mutate() }

  return (
    <Modal open side onClose={onClose} title={item.access === 'own' ? 'In-house booking' : 'Book'} size="lg" footer={(
      // Sticky footer (27 Nov 2026): the total and the main button stay visible while the long form scrolls.
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2" data-book-footer>
        <div className="mr-auto min-w-0 leading-tight">
          <span className="block text-[11px] font-semibold tracking-wide text-muted uppercase">Total</span>
          <span className="text-lg font-bold text-brand tabular-nums" data-footer-total>{quote.isFetching ? '…' : quote.data ? money(total, item.currency) : '—'}</span>
          {(overCredit || (connected && payDirect && creditShort)) && <span className="block text-[11px] font-semibold text-amber-800">{heldOverdue ? 'Payment overdue: goes as a request' : acct?.payMode === 'Topup' ? 'Over your top-up balance: goes as a request' : 'Over your credit: goes as a request'}</span>}
          {fromTopup && <span className="block text-[11px] font-semibold text-emerald-700">Paid from your top-up balance</span>}
        </div>
        <Button type="button" variant="outline" onClick={onClose} className="max-sm:hidden">Cancel</Button>
        {missingPassport && <span className="w-full text-xs font-semibold text-amber-800 sm:order-first sm:w-auto" data-docs-missing-form>{visaInfo ? "Visa: add each traveller's passport front and back." : `Add each traveller's ${docRule.need === 'passport' ? 'passport' : 'ID'}${docRule.types.some((x) => x.code === 'Aadhaar') ? ' (Aadhaar: tick masked)' : ''}.`}</span>}
        <Button type="submit" form={formId} variant="accent" loading={m.isPending} disabled={!quote.data || missingPassport}>
          {isRequest ? 'Send booking request' : 'Confirm booking'}
        </Button>
      </div>
    )}>
      <form id={formId} className="tg-book space-y-5" onSubmit={submit}>
        <div className="relative -mx-5 -mt-5 overflow-hidden bg-deep px-5 py-4 text-white" data-book-summary>
          <svg aria-hidden viewBox="0 0 200 120" className="pointer-events-none absolute -right-4 -bottom-10 h-32 text-accent/15"><path d="M10 110 C 60 20, 140 20, 190 110" fill="none" stroke="currentColor" strokeWidth="14" /><path d="M40 110 C 75 50, 125 50, 160 110" fill="none" stroke="currentColor" strokeWidth="10" /></svg>
          <p className="relative text-[11px] font-bold tracking-[.16em] text-accent uppercase">{CATEGORY_MAP[item.category]?.label ?? item.category}</p>
          <p className="relative mt-0.5 text-lg leading-snug font-extrabold">{item.title}</p>
          <p className="relative mt-1 flex flex-wrap items-center gap-2 text-sm text-white/70">{item.seller.agencyName}
            <span className={cx('rounded-full px-2 py-0.5 text-[11px] font-bold', isRequest ? 'bg-white/10 text-white' : 'bg-emerald-400/20 text-emerald-200')}>{isRequest ? 'Seller will confirm' : 'Instant confirmation'}</span></p>
        </div>

        {connected && <BookStep title="How you pay" />}
        {connected && (
          <div className="grid grid-cols-2 gap-2">
            {([[false, acct?.payMode === 'Topup' ? 'Pay from top-up balance' : acct?.payMode === 'Both' ? 'Top-up balance / credit' : 'Pay on credit', creditText], [true, 'Request & pay separately', 'Agree payment with the seller']] as const).map(([v, l, t]) => (
              <button type="button" key={String(v)} onClick={() => { setPayTouched(true); setPayDirect(v) }} data-pay-option={v ? 'request' : 'credit'} data-short={!v && creditShort ? '1' : undefined}
                className={cx('rounded-xl border-2 p-3 text-left text-sm transition', payDirect === v ? 'border-accent bg-accent/10 shadow-[0_6px_16px_-12px_rgb(242_159_5)]' : 'border-line-soft hover:border-brand/40', !v && creditShort && payDirect !== v && 'bg-paper text-muted')}>
                <p className="font-semibold">{l}</p><p className="text-xs text-muted">{t}</p>
                {!v && creditShort && <p className="mt-0.5 text-xs font-semibold text-amber-800">{acct?.payMode === 'Topup' ? 'Not enough balance' : 'Over your credit'}</p>}
              </button>
            ))}
          </div>
        )}

        <BookStep title="Your booking" />
        {heli && (
          <div><p className="label">Fare</p>
            <div className="grid grid-cols-2 gap-2">
              {([[false, 'Per person', item.price != null ? `${money(item.price, item.currency)} per person` : 'Price per person'],
                [true, `Private flight (up to ${privateSeats} persons)`, privatePrice != null ? `${money(privatePrice, item.currency)} for the whole helicopter` : 'The whole helicopter']] as const).map(([v, l, t]) => (
                <button type="button" key={String(v)} onClick={() => setHeliPrivate(v)} className={cx('rounded-lg border p-3 text-left text-sm', heliPrivate === v ? 'border-brand bg-brand-light' : 'border-line')}>
                  <p className="font-semibold">{l}</p><p className="text-xs text-muted">{t}</p>
                </button>
              ))}
            </div>
          </div>
        )}
        {insTable && <InsurancePicker days={insDays} onDays={setInsDays} count={insCount} onCount={setInsCount} />}
        {rails && <RailPicker list={rails} value={railPick} onChange={setRailPick} currency={item.currency} />}
        {charterV && <CharterPicker v={charterV} value={charter} onChange={setCharter} count={quantity} currency={item.currency} />}
        {miceMin > 0 && <p className="rounded-lg bg-paper px-3 py-2 text-sm" data-mice-min>MICE package: per delegate, <b>minimum {miceMin} delegates</b>. For a different group or a custom programme, use "Need it customised? Request offers from suppliers".</p>}
        {item.rateCard && <div><p className="label">Choose a service</p><RateCardPicker card={item.rateCard} currency={item.currency} value={cardRate} onChange={setRate} baseVehicle={baseVehicle} /></div>}
        {isTransfer && tOption && trip && (
          <div><p className="label">Your journey</p>
            <TransferTripForm option={tOption} value={trip} seats={seats} bags={bags} onChange={(t) => { setRate({ ...cardRate!, trip: t }); if (!tOption.shared) setQuantity((q) => Math.max(q, vehiclesFor(t, seats, bags))) }} />
          </div>
        )}

        <div className={cx('grid gap-4', perNight ? 'sm:grid-cols-[110px_1.6fr_90px_1fr]' : isTransfer ? 'sm:grid-cols-[160px_1fr]' : 'sm:grid-cols-[120px_1.6fr_1fr]')}>
          {insTable ? <div><span className="label">Travellers</span><p className="py-2 text-sm">{insCount} · {plural(insDays, 'day')}</p></div> : rails ? <div><span className="label">Travellers</span><p className="py-2 text-sm">{plural(railCount, 'traveller')}</p></div> : eventInfo ? <div><span className="label">Tickets</span><p className="py-2 text-sm">{plural(evCount, 'ticket')}</p></div> : cruiseInfo ? <div><span className="label">Cabins</span><p className="py-2 text-sm">{plural(cruise.rooms.length, 'cabin')}, {plural(cruisePax, 'guest')}</p></div> : visaInfo ? <div><span className="label">Applicants</span><p className="py-2 text-sm">{plural(visaPax, 'applicant')}</p></div> : tourInfo?.tickets?.length ? <div><span className="label">Travellers</span><p className="py-2 text-sm">{plural(tourPax, 'ticket')}</p></div> : hotelInfo ? <div><span className="label">Rooms</span><p className="py-2 text-sm">{plural(rooms.length, 'room')}, {plural(rooms.reduce((n, r) => n + r.adults + r.childBed + r.childNoBed, 0), 'guest')}</p></div> : fares ? <div><span className="label">Travellers</span><p className="py-2 text-sm">{plural(occSeats, item.unit)}{occ.infant ? ` + ${plural(occ.infant, 'infant')}` : ''}</p></div> : isBus ? <div><span className="label">Seats</span><p className="py-2 text-sm">{pick.seats.length ? `${plural(pick.seats.length, 'seat')}: ${pick.seats.join(', ')}` : 'Pick on the map'}</p></div> : isTransfer && tOption?.shared ? <div><span className="label">Booking</span><p className="py-2 text-sm">1 shared transfer for {plural((trip?.adults ?? 1) + (trip?.children ?? 0), 'passenger')}</p></div> : heli && heliPrivate ? <div><span className="label">Booking</span><p className="py-2 text-sm">Whole helicopter · up to {privateSeats} persons</p></div> : (
            <Input label={isTransfer ? 'Vehicles' : `Quantity (${item.unit}s)`} type="number" min={1} max={item.useRateCalendar ? undefined : item.availableQuantity} value={quantity} onChange={(e) => setQuantity(Math.max(1, Number(e.target.value)))} required />
          )}
          {eventInfo ? <div><span className="label">Show</span><p className="py-2 text-sm">{eventShow ? new Date(eventShow.start).toLocaleString('en-IN', { weekday: 'short', day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' }) : 'Pick below'}</p></div> : cruiseInfo ? <div><span className="label">Sail date</span><p className="py-2 text-sm">{cruiseSailing ? date(cruiseSailing.date) : 'Pick below'}</p></div> : isTransfer ? null : item.useRateCalendar && rates?.length ? (
            <Select label={item.category === 'Hotel' ? 'Check-in' : 'Travel date'} value={travelDate} onChange={(e) => setTravelDate(e.target.value)} required>
              <option value="">Select date</option>
              {rates.filter((r) => r.available > 0).map((r) => (
                <option key={r.date} value={r.date.slice(0, 10)}>{new Date(r.date).toLocaleDateString('en-IN', { weekday: 'short', day: '2-digit', month: 'short' })}{r.price != null ? ` · ${money(r.price, item.currency)}` : ''} · {r.available} left</option>
              ))}
            </Select>
          ) : (
            <Input label={item.category === 'Hotel' ? 'Check-in' : item.rateCard ? 'Pickup date' : 'Travel date'} type="date" value={travelDate} onChange={(e) => setTravelDate(e.target.value)}
              min={bookableRange(item.startDate, item.endDate).min} max={bookableRange(item.startDate, item.endDate).max} hint={item.endDate ? `Bookable ${date(bookableRange(item.startDate, item.endDate).min)} – ${date(item.endDate)}` : undefined} />
          )}
          <StopSaleNote inventoryId={item.id} />
          {perNight && (
            <Input label={item.category === 'Car' ? 'Days' : 'Nights'} type="number" min={1} max={60} value={nights} onChange={(e) => setNights(Math.max(1, Number(e.target.value)))} required />
          )}
          <div>
            <span className="label">Total</span>
            <p className="py-2 text-xl font-bold text-brand">{quote.isFetching ? '…' : quote.data ? money(total, item.currency) : '—'}</p>
            {quote.data && <Fx amount={total} currency={item.currency} className="-mt-2 block text-xs text-muted" />}
            {quote.data && <RoeNote currency={item.currency} className="-mt-1 block text-[11px] leading-4 text-muted" />}
            {!!quote.data?.platformFee && <p className="-mt-1 text-xs text-muted">incl. MP4 platform fee {money(quote.data.platformFee, item.currency)} (the supplier collects it with the booking)</p>}
            {!!quote.data?.discount && <p className="-mt-1 text-xs font-semibold text-emerald-700">− {money(quote.data.discount, item.currency)} {quote.data.offer}</p>}
            {item.access !== 'own' && (
              <div className="mt-1 flex gap-1">
                <input className="input h-8 py-1 text-xs uppercase" placeholder="Voucher code" value={voucher} onChange={(e) => setVoucher(e.target.value)} aria-label="Voucher code" />
                {promoCode ? <button type="button" className="text-xs font-semibold text-muted" onClick={() => { setPromoCode(null); setVoucher('') }}>Remove</button>
                  : <button type="button" className="text-xs font-semibold text-brand" disabled={!voucher.trim()} onClick={() => setPromoCode(voucher.trim().toUpperCase())}>Apply</button>}
              </div>
            )}
            {promoCode && quote.error && <p className="text-xs text-red-700">{(quote.error as Error).message}</p>}
            {!!giftCards.data?.length && (
              <div className="mt-2 rounded-lg border border-line p-2" data-gift-pay>
                <label className="flex items-center gap-1.5 text-xs font-semibold"><Gift className="size-3.5 text-brand" /> Pay with your coupon / voucher from {item.seller.agencyName}</label>
                <select className="input mt-1 h-9 py-1 text-sm" value={giftCardId ?? ''} onChange={(e) => { const v = e.target.value ? Number(e.target.value) : null; setGiftCardId(v); if (v) { setPayTouched(true); setPayDirect(true) } }} aria-label="Gift card">
                  <option value="">Don't use a card</option>
                  {giftCards.data.map((c) => <option key={c.id} value={c.id}>{c.title} · {c.code} · {money(c.balance, c.currency)} left</option>)}
                </select>
                {giftCardId && (() => { const c = giftCards.data!.find((x) => x.id === giftCardId); const use = c && quote.data ? Math.min(c.balance, total) : 0
                  return c && quote.data ? <p className="mt-1 text-xs text-emerald-700">{money(use, item.currency)} from the card{total > use ? `; ${money(total - use, item.currency)} left to pay` : ': nothing left to pay'}. The booking is paid separately.</p> : null })()}
              </div>
            )}
            {quote.data && !(heli && heliPrivate) && (quantity > 1 || quote.data.nights > 1) && (
              <p className="-mt-1 flex items-center gap-1 text-xs text-muted"><Moon className="size-3" />{money(quote.data.unitPrice, item.currency)} per {item.unit}{quote.data.nights > 1 ? ` for ${quote.data.nights} ${item.category === 'Car' ? 'days' : 'nights'}` : ''}</p>
            )}
          </div>
        </div>
        {quote.error && <ErrorNote error={quote.error} />}
        {(cruiseInfo || eventInfo) && quote.data?.details && <p className="-mt-3 text-xs text-muted">{quote.data.details}</p>}
        {eventInfo && <EventBooker ev={eventInfo} currency={item.currency} value={evPick} onChange={setEvPick} loadTaken={(s) => api.get<EventTaken>(`/marketplace/${item.id}/event-seats?show=${s}`)} />}
        {cruiseInfo && <CruiseBooker c={cruiseInfo} currency={item.currency} left={cruiseLeft.data} value={cruise} onChange={setCruise} />}
        {isBus && item.bus && (
          <div><p className="label">Choose your seats</p>
            <BusSeatPicker bus={item.bus} date={travelDate} currency={item.currency} value={pick}
              loadTaken={(d) => api.get<BusTaken>(`/marketplace/${item.id}/bus-seats?date=${d}`)}
              onChange={(p) => { setPick(p); setTravellers((ts) => p.seats.map((_, k) => ts[k] ?? { name: '', age: null, gender: '', documentNumber: '' })) }} />
          </div>
        )}
        {visaInfo && <VisaPicker v={visaInfo} value={visa} currency={item.currency} onChange={(v) => { setVisa(v); setTravellers((ts) => Array.from({ length: Math.max(1, v.adults + v.children) }, (_, k) => ts[k] ?? { name: '', age: null, gender: '', documentNumber: '' })) }} />}
        {fares && <OccupancyPicker f={fares} value={occ} onChange={setOcc} currency={item.currency} />}
        {hotelInfo && <HotelRoomsPicker h={hotelInfo} rooms={rooms} onChange={setRooms} base={item.useRateCalendar ? null : item.price} currency={item.currency} />}
        {tourInfo && (
          <TourBooker p={tourInfo} date={travelDate} currency={item.currency} value={tour}
            loadSlots={(d) => api.get<TourSlotLeft[]>(`/marketplace/${item.id}/tour-slots?date=${d}`)}
            onChange={(v) => { setTour(v); const n = tourInfo.tickets?.length ? tourPeople(v) : quantity; setTravellers((ts) => Array.from({ length: Math.max(1, n) }, (_, k) => ts[k] ?? { name: '', age: null, gender: '', documentNumber: '' })) }} />
        )}
        {choiceGroups.length > 0 && <ChoicePicker groups={choiceGroups} value={choices} onChange={setChoices} currency={item.currency} />}
        {!!item.package?.addons?.length && (
          <div><p className="label">Add-ons (per {item.unit})</p>
            <div className="space-y-1">{item.package.addons.map((a) => (
              <label key={a.id} className="flex items-center gap-2 text-sm"><input type="checkbox" className="accent-brand" checked={pkgAddons.includes(a.id)} onChange={() => setPkgAddons((x) => x.includes(a.id) ? x.filter((y) => y !== a.id) : [...x, a.id])} />
                <span className="flex-1">{a.name}</span>{a.price != null && <span className="tabular-nums">+ {money(a.price, item.currency)}</span>}</label>
            ))}</div>
          </div>
        )}

        <BookStep title="Customer" />
        <div className="grid gap-4 sm:grid-cols-2">
          <Input label="Lead customer name" value={customerName} onChange={(e) => setCustomerName(e.target.value)} />
          <CustomerInput label="Customer mobile" phone value={customerPhone} onChange={setCustomerPhone} placeholder="Type to find your customer" onPick={pickCustomer} />
          <CustomerInput label="Customer email" type="email" value={customerEmail} onChange={setCustomerEmail} onPick={pickCustomer} />
          {lastTravellers.length > 0 && (
            <p className="text-xs sm:col-span-2">
              <button type="button" className="font-semibold text-brand underline" onClick={() => { setTravellers((ts) => fillTravellers(ts, lastTravellers)); setLastTravellers([]) }}>Use the travellers from their last booking</button>
              <span className="text-muted"> ({lastTravellers.map((t) => t.name).join(', ')})</span>
            </p>
          )}
        </div>

        <div>
          <div className="mb-2 flex items-center justify-between">
            <BookStep title="Travellers" bare />
            <button type="button" className="flex items-center gap-1 text-xs font-semibold text-brand" onClick={() => setTravellers((t) => [...t, { name: '', age: null, gender: '', documentNumber: '' }])}><Plus className="size-3.5" /> Add traveller</button>
          </div>
          {docsAsked && (
            <p className={cx('mb-2 rounded-lg px-3 py-1.5 text-xs', docRule.required ? 'bg-amber-50 font-semibold text-amber-900' : 'bg-paper text-muted')} data-doc-rule={docRule.need} data-doc-mode={docRule.mode}>
              {docRule.reason}{docRule.mode === 'later' ? '. You can add them on the booking after it is placed.' : ''}
            </p>
          )}
          {docsAsked && <ScanOffNote className="mb-1" />}
          <div className="space-y-2">
            {travellers.map((t, i) => (
              <div key={i} className={cx('grid gap-2 max-sm:grid-cols-2', docsAsked ? 'grid-cols-[1fr_70px_100px_1fr_auto]' : 'grid-cols-[1fr_70px_100px_auto]')}>
                <input className="input max-sm:col-span-2" autoComplete="off" placeholder={isBus && pick.seats[i] ? `Full name (seat ${pick.seats[i]})` : cruiseInfo ? `Guest ${i + 1}: full name` : 'Full name'} value={t.name} onChange={(e) => setT(i, { name: e.target.value })} />
                <input className="input" placeholder="Age" inputMode="numeric" value={t.age ?? ''} onChange={(e) => setT(i, { age: e.target.value ? Number(e.target.value.replace(/\D/g, '')) : null })} />
                <Select value={t.gender ?? ''} onChange={(e) => setT(i, { gender: e.target.value })} aria-label="Gender">
                  <option value="">Gender</option><option>Male</option><option>Female</option><option>Other</option>
                </Select>
                {docsAsked && <input className="input" placeholder={docRule.need === 'passport' ? 'Passport no.' : 'ID no.'} value={t.documentNumber ?? ''} onChange={(e) => setT(i, { documentNumber: e.target.value })} />}
                <button type="button" className="rounded p-2 text-muted hover:text-red-600 disabled:opacity-30" disabled={travellers.length === 1} onClick={() => setTravellers((ts) => ts.filter((_, j) => j !== i))} aria-label="Remove traveller"><Trash2 className="size-4" /></button>
                {docsAsked && <div className="col-span-full -mt-1 flex flex-wrap items-center gap-2">
                  <IdDocPicker rule={docRule} value={idDocs[i]} onChange={(v) => setIdDocs((p) => ({ ...p, [i]: v }))} />
                  {['Passport', 'PanCard'].includes(idDocs[i]?.type ?? docRule.types[0]?.code ?? 'Passport') &&
                    <ScanButton context="booking" onResult={(r: OcrResult) => { setT(i, { name: r.fullName ?? t.name, documentNumber: r.documentNumber ?? t.documentNumber, gender: r.sex === 'F' ? 'Female' : r.sex === 'M' ? 'Male' : t.gender, age: ageFrom(r.dateOfBirth) ?? t.age }); setScanWarn((w) => ({ ...w, [i]: r.warnings })) }} />}
                  {scanWarn[i]?.map((w) => <span key={w} className="text-[11px] font-semibold text-amber-800">{w}</span>)}
                </div>}
              </div>
            ))}
          </div>
        </div>

        <BookStep title="Notes & extras" />
        <Textarea label="Notes for the seller" rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} />

        {canAddIns && <InsuranceAddOn ages={travellers.filter((t) => t.name.trim() || travellers.length === 1).map((t) => (t.age == null || String(t.age) === '' ? null : Number(t.age)))}
          defaultDays={perNight ? nights + 1 : Number(item.attributes?.nights) > 0 ? Number(item.attributes?.nights) + 1 : 7} value={insAdd} onChange={setInsAdd} />}

        {/* Owner, 24 Nov 2026: not enough credit = a request (even on Online), paid separately once the seller accepts. */}
        {fromTopup && <Notice tone="green"><span data-from-topup>Paid from your top-up balance with this seller ({money(acct!.advance, item.currency)}){item.bookingMode === 'Online' ? ': confirmed at once.' : '; the seller confirms it. If they decline, the money goes back to your balance.'}</span></Notice>}
        {heldOverdue && <Notice tone="amber"><span data-held-overdue>{acct!.held}. It will be sent as a <b>request</b>: the seller accepts it first, then you pay it separately. Pay the overdue amount on Handshakes → Account to book on your account again.</span></Notice>}
        {overCredit && !heldOverdue && <Notice tone="amber"><span data-over-credit>{acct?.payMode === 'Topup' ? <>This is more than your top-up balance with this seller ({money(acct.advance, item.currency)}). It will be sent as a <b>request</b>: the seller accepts it first, then you pay it separately. Or top up first on Handshakes → Account.</>
          : <>This is more than your available credit with this seller ({money(item.creditAvailable, item.currency)}). It will be sent as a <b>request</b>: the seller accepts it first, then you pay it separately. Or ask them to raise your limit.</>}</span></Notice>}
        <ErrorNote error={m.error} />
      </form>
    </Modal>
  )
}

/** A numbered step heading inside the booking window (TripGaruda, 10 Dec 2026); the numbers come from a CSS counter on `.tg-book`. */
function BookStep({ title, bare }: { title: string; bare?: boolean }) {
  return <h3 className={cx('tg-step-h flex items-center gap-2.5 text-[15px] font-extrabold text-deep', !bare && 'border-t border-line-soft pt-5')}>{title}</h3>
}

function ResellModal({ item, onClose }: { item: MarketItem; onClose: () => void }) {
  const { user } = useAuth()
  const nav = useNavigate()
  const qc = useQueryClient()
  const cs = useCurrencySettings()
  const trade = user?.tradeCurrencies?.length ? user.tradeCurrencies : [item.currency]
  const [title, setTitle] = useState(item.title)
  const [currency, setCurrency] = useState(trade.includes(item.currency) ? item.currency : trade[0])
  const myRoe = (cs.data?.effectiveDisplay ?? cs.data?.displayCurrency) === currency ? cs.data?.rates.find((r) => r.currency === item.currency)?.rate : undefined
  const [fx, setFx] = useState(myRoe ? String(myRoe) : '1')
  const [visibility, setVisibility] = useState<Vis>('Marketplace')
  const [markets, setMarkets] = useState<string[]>([user?.marketCode ?? 'IN'])
  const [allowResale, setAllowResale] = useState(false)
  const [bookingMode, setBookingMode] = useState<'Online' | 'Offline'>('Online')
  const [rules, setRules] = useState({ agent: { type: 'Fixed' as MarkupType, value: '0' }, handshake: { type: 'Fixed' as MarkupType, value: '0' }, open: { type: 'Fixed' as MarkupType, value: '0' } })
  const rate = currency === item.currency ? 1 : Number(fx || 0)
  const cost = (item.price ?? 0) * rate
  const tierPrice = (r: { type: MarkupType; value: string }) => (r.type === 'Percent' ? cost * (1 + Number(r.value || 0) / 100) : cost + Number(r.value || 0))

  const m = useMutation({
    mutationFn: () => api.post<{ id: number }>(`/inventory/${item.id}/resell`, {
      title, currency, fxRate: rate, visibility, allMarkets: false, markets, selectedAgentIds: [], bookingMode, allowResale,
      agentMarkupType: rules.agent.type, agentMarkup: Number(rules.agent.value || 0),
      handshakeMarkupType: rules.handshake.type, handshakeMarkup: Number(rules.handshake.value || 0),
      openMarkupType: rules.open.type, openMarkup: Number(rules.open.value || 0),
    }),
    onSuccess: (r) => { void qc.invalidateQueries({ queryKey: ['inventory'] }); nav(`/app/inventory/${r.id}`) },
  })

  return (
    <Modal open onClose={onClose} title="Resell to your buyers" size="lg">
      <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); m.mutate() }}>
        <Notice>Your buyers see <b>you</b> as the supplier. When they book, your purchase from {item.seller.agencyName} is placed automatically on your credit, and their ticket comes through you.</Notice>
        <Input label="Title shown to your buyers" value={title} onChange={(e) => setTitle(e.target.value)} required />
        <div className="grid gap-4 sm:grid-cols-3">
          <Select label="Sell in" value={currency} onChange={(e) => setCurrency(e.target.value)}>{trade.map((c) => <option key={c}>{c}</option>)}</Select>
          {currency !== item.currency && <Input label={`1 ${item.currency} = ? ${currency}`} type="number" min={0} step="0.000001" value={fx} onChange={(e) => setFx(e.target.value)} required />}
          <div><span className="label">Your cost</span><p className="py-2 font-bold">{money(cost, currency)} <span className="text-xs font-normal text-muted">/ {item.unit}{item.useRateCalendar ? ' (from)' : ''}</span></p></div>
        </div>
        <div>
          <span className="label">Your prices (on top of your cost)</span>
          <div className="space-y-2">
            {([['agent', 'My agent'], ['handshake', 'Handshake'], ['open', 'Open network']] as const).map(([k, l]) => (
              <div key={k} className="grid items-center gap-2 sm:grid-cols-[1fr_110px_120px_120px]">
                <span className="text-sm font-semibold">{l}</span>
                <select className="input" value={rules[k].type} onChange={(e) => setRules({ ...rules, [k]: { ...rules[k], type: e.target.value as MarkupType } })} aria-label={`${l} type`}>
                  <option value="Fixed">+ {currency}</option><option value="Percent">+ %</option>
                </select>
                <input className="input" type="number" step="0.01" value={rules[k].value} onChange={(e) => setRules({ ...rules, [k]: { ...rules[k], value: e.target.value } })} aria-label={`${l} amount`} />
                <span className="text-right text-sm font-semibold text-brand">{money(tierPrice(rules[k]), currency)}</span>
              </div>
            ))}
          </div>
        </div>
        <div className="grid gap-4 sm:grid-cols-2">
          <div>
            <span className="label">Show to</span>
            <div className="flex gap-2">
              {(['Marketplace', 'SelectedAgents'] as const).map((v) => (
                <button type="button" key={v} onClick={() => setVisibility(v)} className={cx('flex-1 rounded-lg border p-2 text-sm', visibility === v ? 'border-brand bg-brand-light font-semibold' : 'border-line')}>{v === 'Marketplace' ? 'All agents' : 'Selected agents'}</button>
              ))}
            </div>
            {visibility === 'SelectedAgents' && <p className="mt-1 text-xs text-muted">Pick the agents on the edit screen after saving.</p>}
          </div>
          {visibility === 'Marketplace' && <MarketPicker value={markets} onChange={setMarkets} />}
        </div>
        <div className="grid gap-4 sm:grid-cols-2">
          <Select label="Confirmation for your buyers" value={bookingMode} onChange={(e) => setBookingMode(e.target.value as 'Online' | 'Offline')}>
            <option value="Online">Instant (on credit, once the supplier confirms)</option>
            <option value="Offline">I confirm each booking</option>
          </Select>
          <label className="flex items-start gap-2 self-end rounded-lg border border-line p-3 text-sm">
            <input type="checkbox" className="mt-0.5 accent-brand" checked={allowResale} onChange={(e) => setAllowResale(e.target.checked)} />
            <span>Allow my buyers to resell this further</span>
          </label>
        </div>
        <ErrorNote error={m.error} />
        <Button type="submit" className="w-full" variant="accent" loading={m.isPending}>Create resale listing</Button>
      </form>
    </Modal>
  )
}

export function MarketPicker({ value, onChange }: { value: string[]; onChange: (v: string[]) => void }) {
  const { data } = useMarketsList()
  return (
    <div>
      <span className="label">Markets</span>
      <div className="flex flex-wrap gap-1">
        {data?.map((mk) => (
          <button type="button" key={mk.code} onClick={() => onChange(value.includes(mk.code) ? value.filter((x) => x !== mk.code) : [...value, mk.code])}
            className={cx('rounded-md border px-2 py-1 text-xs font-semibold', value.includes(mk.code) ? 'border-brand bg-brand text-on-brand' : 'border-line')}>
            {flag(mk.code)} {mk.name}
          </button>
        ))}
      </div>
    </div>
  )
}

/** The supplier's latest buyer reviews (names hidden). */
function SellerReviews({ sellerId }: { sellerId: number }) {
  const q = useQuery({ queryKey: ['seller-reviews', sellerId], queryFn: () => api.get<{ reviews: { stars: number; comment?: string | null; product: string; createdAt: string }[] }>(`/trust/sellers/${sellerId}/reviews`) })
  if (!q.data?.reviews.length) return null
  return (
    <div className="mt-4 border-t border-line pt-3">
      <p className="label">Reviews from agents</p>
      <ul className="space-y-2">{q.data.reviews.slice(0, 5).map((r, i) => (
        <li key={i} className="text-sm"><span className="text-amber-500">{'★'.repeat(r.stars)}{'☆'.repeat(5 - r.stars)}</span> <span className="text-xs text-muted">Verified buyer · {new Date(r.createdAt).toLocaleDateString('en-IN')}</span>
          {r.comment && <p className="text-sm">{r.comment}</p>}</li>
      ))}</ul>
    </div>
  )
}


/** Holidays priced by occupancy: how many travellers of each room type (only the types the seller offers). */
function OccupancyPicker({ f, value, onChange, currency }: { f: PackageFares; value: PackagePick; onChange: (v: PackagePick) => void; currency: string }) {
  const rows: [keyof PackagePick, string, number | null | undefined, boolean, number][] = [
    ['twin', 'Adults, twin / double share', f.twin, true, 2], ['single', 'Adults, single room', f.singleSupplement != null && f.twin != null ? f.twin + f.singleSupplement : null, !!f.hasSingle, 1],
    ['triple', 'Adults, triple share', f.triple, !!f.hasTriple, 3], ['childBed', 'Children with bed', f.childWithBed, !!f.hasChildBed, 1],
    ['childNoBed', 'Children without bed', f.childNoBed, !!f.hasChildNoBed, 1], ['infant', 'Infants (under 2)', f.infant, !!f.hasInfant, 1],
  ]
  return (
    <div className="rounded-lg border border-line p-3">
      <p className="label">Travellers by room type</p>
      <div className="space-y-2">
        {rows.filter(([, , , offered]) => offered).map(([k, label, price, , step]) => (
          <div key={k} className="flex items-center justify-between gap-3 text-sm">
            <span>{label}{price != null && <span className="ml-1 text-muted">· {money(price, currency)} each</span>}{step > 1 && <span className="block text-xs text-muted">{step} per room</span>}</span>
            <span className="flex items-center gap-2">
              <button type="button" className="size-8 rounded-full border border-line font-bold disabled:opacity-40" disabled={value[k] < step} onClick={() => onChange({ ...value, [k]: value[k] - step })} aria-label={`Fewer: ${label}`}>−</button>
              <span className="w-6 text-center font-semibold tabular-nums">{value[k]}</span>
              <button type="button" className="size-8 rounded-full border border-line font-bold" onClick={() => onChange({ ...value, [k]: value[k] + step })} aria-label={`More: ${label}`}>+</button>
            </span>
          </div>
        ))}
      </div>
      {(f.gst || f.tcs) && <p className="mt-2 text-xs text-muted">{[f.gst && 'GST applies', f.tcs && 'TCS applies'].filter(Boolean).join(' · ')}</p>}
    </div>
  )
}

/** Showcase · hotel: room prices by occupancy (at the buyer's level) and the amenities. */
function HotelAbout({ item }: { item: MarketItem }) {
  const h = item.hotel
  const base = item.useRateCalendar ? null : item.price
  const amen = String(item.attributes?.amenities ?? '').split(',').map((x) => x.trim()).filter(Boolean)
  const rows: [string, number | null | undefined, boolean][] = h ? [
    ['Double / twin room', base, base != null], ['Single occupancy', h.single, h.hasSingle], ['Extra adult', h.extraAdult, h.hasExtraAdult],
    [`Child with extra bed (up to ${h.childMaxAge})`, h.childWithBed, h.hasChildBed], [`Child without bed (up to ${h.childMaxAge})`, h.childNoBed, h.hasChildNoBed],
  ] : []
  const shown = rows.filter(([, , on]) => on)
  return (
    <div className="space-y-5">
      {shown.length > 0 && (
        <div>
          <p className="label">Room prices per night</p>
          <div className="grid gap-2 sm:grid-cols-2">
            {shown.map(([label, v]) => (
              <div key={label} className="flex items-center justify-between rounded-2xl bg-paper px-4 py-3 text-sm"><span>{label}</span><b className="text-brand">{v != null ? money(v, item.currency) : 'Included'}</b></div>
            ))}
          </div>
          {h && <p className="mt-2 text-xs text-muted">Up to {plural(h.maxAdults, 'adult')} and {plural(h.maxChildren, 'child')} per room.{item.useRateCalendar ? ' Room prices follow the date you choose.' : ''}</p>}
        </div>
      )}
      {amen.length > 0 && (
        <div>
          <p className="label">Amenities</p>
          <div className="flex flex-wrap gap-2">{amen.map((a) => <span key={a} className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-3 py-1 text-sm text-emerald-800"><CheckCircle2 className="size-3.5" />{a}</span>)}</div>
        </div>
      )}
      {!shown.length && !amen.length && <p className="text-sm text-muted">Choose rooms and guests when you book.</p>}
    </div>
  )
}
