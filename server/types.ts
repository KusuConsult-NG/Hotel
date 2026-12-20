export type PropertyType = 'hotel' | 'shortlet';

export type ScreenMode = 'auto' | 'welcome' | 'occasion' | 'checkout' | 'vacant' | 'maintenance';
export type ResolvedScreenMode = 'welcome' | 'occasion' | 'checkout' | 'vacant' | 'maintenance';

/** WPA = WPA/WPA2 personal (QR `T:WPA`), WPA3 = SAE-only (QR `T:SAE`), WEP, nopass = open network. */
export type WifiSecurity = 'WPA' | 'WPA3' | 'WEP' | 'nopass';

export type UserRole = 'super_admin' | 'manager' | 'receptionist';

export interface User {
  id: string;
  email: string;
  name: string;
  role: UserRole;
  propertyId: string | null; // null = access to all properties (super_admin)
  createdAt: string;
}

export interface AmenityItem {
  id: string;
  icon: 'wifi' | 'tv' | 'gym' | 'pool' | 'kitchen' | 'spa' | 'parking' | 'concierge';
  title: string;
  subtitle: string;
}

export interface HouseRuleItem {
  id: string;
  icon: 'no-smoking' | 'no-visitors' | 'no-pets' | 'quiet' | 'moon' | 'info';
  label: string;
}

export interface GuestGuideItem {
  id: string;
  category: 'room' | 'dining' | 'local' | 'services';
  title: string;
  description: string;
  highlight?: string;
}

export interface Property {
  id: string;
  name: string;
  subtitle: string;
  locationLabel: string;
  type: PropertyType;
  logoText: string;
  logoUrl?: string;
  latitude: number;
  longitude: number;
  timezone: string;
  defaultCheckoutTime: string;
  wifiSsid: string;
  wifiPassword: string;
  /** Defaults to WPA when a password is set, nopass otherwise (AUD-020). */
  wifiSecurity?: WifiSecurity;
  wifiHidden?: boolean;
  /** Guest-guide inactivity auto-return in seconds (15–600, default 120) (AUD-025). */
  guideInactivitySeconds?: number;
  whatsappContact: string;
  accentColor: string;
  defaultWelcomeImage: string;
  defaultCheckoutImage: string;
  defaultWelcomeNote: string;
  checkoutChecklist: string[];
  farewellMessage: string;
  amenities: AmenityItem[];
  houseRules: HouseRuleItem[];
  quietHours: string;
  guestGuide: GuestGuideItem[];
  /** Set when the property is archived (REQ-023); archived properties are read-only. */
  archivedAt?: string;
  archivedBy?: string;
}

export interface OccasionConfig {
  /** special_occasions row backing this occasion (AUD-016). */
  id?: string;
  enabled: boolean;
  type: 'birthday' | 'anniversary' | 'honeymoon' | 'vip';
  headline: string;
  message: string;
  imageUrl?: string;
  activeFrom?: string; // ISO datetime
  activeUntil?: string; // ISO datetime
}

export interface DisplayTemplate {
  id: string;
  propertyId: string | null;
  name: string;
  layoutType: string;
  config: {
    accentColor: string;
    defaultWelcomeNote: string;
    farewellMessage: string;
    quietHours: string;
  };
  createdAt: string;
}

export interface ScreenOverrideRecord {
  id: string;
  roomId: string;
  mode: ResolvedScreenMode;
  reason?: string;
  expiresAt?: string;
  createdBy?: string;
  createdAt: string;
}

export interface SpecialOccasionRecord {
  id: string;
  reservationId: string;
  roomId: string;
  type: OccasionConfig['type'];
  headline: string;
  message: string;
  photoAssetId?: string;
  startAt: string;
  endAt: string;
  isActive: boolean;
  createdAt: string;
}

/** Time-boxed screen mode for one room or a whole property (AUD-016, REQ-028). */
export interface DisplaySchedule {
  id: string;
  propertyId: string;
  /** null = every room of the property */
  roomId: string | null;
  label: string;
  targetMode: ResolvedScreenMode;
  startAt: string;
  endAt: string;
  /** Higher wins when schedules overlap. */
  priority: number;
  createdAt: string;
}

export interface Stay {
  reservationId?: string;
  /** External booking identity (iCal UID or PMS booking id) used to detect guest turnover. */
  externalBookingId?: string;
  guestId?: string;
  guestName: string;
  guestToken?: string;
  checkIn: string; // ISO date YYYY-MM-DD
  checkOut: string; // ISO date YYYY-MM-DD
  checkoutTime: string; // e.g., "11:00 AM"
  customWelcomeNote?: string;
  status: 'active' | 'checked_out';
  modeOverride: ScreenMode;
  source?: 'manual' | 'ical' | 'pms';
  occasion: OccasionConfig;
}

export interface Room {
  id: string;
  propertyId: string;
  name: string;
  roomNumber: string;
  status?: 'available' | 'occupied' | 'maintenance';
  wifiSsidOverride?: string;
  wifiPasswordOverride?: string;
  wifiSecurityOverride?: WifiSecurity;
  wifiHiddenOverride?: boolean;
  icalUrl?: string;
  pmsRoomId?: string;
  lastIcalSyncAt?: string;
  lastIcalSyncStatus?: string;
  stay: Stay | null;
  /** Derived from the room's most recently seen device (AUD-030); not stored on the room. */
  deviceInfo?: {
    platform: 'smart-tv' | 'mini-pc' | 'browser';
    lastSeenAt: string;
    appVersion?: string;
    status?: 'online' | 'offline' | 'revoked' | 'maintenance';
  };
}

export interface Guest {
  id: string;
  propertyId: string;
  firstName: string;
  lastName: string;
  email?: string;
  phone?: string;
  photoAssetId?: string;
  createdAt: string;
}

export type ReservationStatus = 'created' | 'checked_in' | 'checked_out' | 'cancelled';

export interface Reservation {
  id: string;
  propertyId: string;
  roomId: string;
  guestId: string;
  guestName?: string;
  checkInDate: string;
  checkOutDate: string;
  checkoutTime: string;
  status: ReservationStatus;
  source: 'manual' | 'ical' | 'pms';
  guestToken?: string;
  customWelcomeNote?: string;
  checkedInAt?: string;
  checkedOutAt?: string;
  createdAt: string;
  /** Vendor booking id for channel-manager bookings, e.g. "guesty:6a96…" (DEC-046). */
  externalBookingId?: string;
  /** Time of the vendor event last applied to this reservation. */
  externalUpdatedAt?: string;
}

export interface DeviceRecord {
  id: string;
  propertyId: string;
  roomId: string;
  platform: 'smart-tv' | 'mini-pc' | 'browser';
  name: string;
  status: 'online' | 'offline' | 'revoked' | 'maintenance';
  appVersion?: string;
  lastHeartbeatAt?: string;
  createdAt: string;
}

export interface MediaAsset {
  id: string;
  propertyId: string | null;
  roomId: string | null;
  category: 'logo' | 'background' | 'guest_photo' | 'occasion_photo' | 'other';
  filename: string;
  mimeType: string;
  sizeBytes: number;
  isPrivate: boolean;
  createdAt: string;
  deletedAt?: string;
}

export interface WeatherDay {
  /** Local calendar date (YYYY-MM-DD) in the property timezone. */
  date?: string;
  label: string;
  condition: 'clear_day' | 'clear_night' | 'partly_cloudy' | 'cloudy' | 'rain';
  high: number;
  low: number;
}

export interface WeatherForecast {
  /** live = fresh provider data; stale = last good data after a failed refresh; unavailable = no data. */
  status: 'live' | 'stale' | 'unavailable';
  currentTemp: number | null;
  condition: 'clear_day' | 'clear_night' | 'partly_cloudy' | 'cloudy' | 'rain' | null;
  locationLabel: string;
  provider: string;
  /** When the provider data was actually fetched (null when never fetched). */
  updatedAt: string | null;
  timeZone?: string;
  days: WeatherDay[];
  error?: string;
}

export interface TvPayload {
  property: Property;
  room: Room;
  resolvedMode: ResolvedScreenMode;
  effectiveWifi: {
    ssid: string;
    password: string;
    security: WifiSecurity;
    hidden: boolean;
  };
  /**
   * Upcoming screen-mode transitions (ascending) computed by the server's priority
   * engine, so an offline TV can still switch at occasion start/end, override expiry,
   * checkout day and the checkout deadline (AUD-024/027).
   */
  modeTimeline?: Array<{ at: string; mode: ResolvedScreenMode }>;
  weather: WeatherForecast;
  serverTime: string;
  /**
   * Relative concierge path (e.g. `/guest/<room>?t=<token>`) for the in-room QR code.
   * Present only for an active stay in a guest-facing mode; the TV payload itself
   * never carries `stay.guestToken`.
   */
  conciergePath?: string | null;
  /** Checkout deadline as an absolute ISO instant (property timezone applied), if any. */
  checkoutDeadline?: string | null;
}

export interface PairingSession {
  code: string;
  createdAt: string;
  roomId?: string;
  deviceToken?: string;
}

export interface AuditLogEntry {
  id: number;
  timestamp: string;
  actor: string;
  action: string;
  roomId?: string | null;
  propertyId?: string | null;
  details?: string | null;
}

export type ServiceRequestType =
  | 'housekeeping'
  | 'towels'
  | 'dining'
  | 'late_checkout'
  | 'maintenance'
  | 'dnd'
  | 'celebration'
  | 'other';

export type ServiceRequestStatus = 'pending' | 'in_progress' | 'completed';

export interface ServiceRequest {
  id: string;
  propertyId: string;
  roomId: string;
  roomName: string;
  roomNumber: string;
  guestName: string;
  type: ServiceRequestType;
  title: string;
  notes?: string;
  status: ServiceRequestStatus;
  createdAt: string;
  updatedAt: string;
}

export interface AnalyticsSummary {
  totalWakes: number;
  guideOpens: number;
  conciergeScans: number;
  totalRequests: number;
  pendingRequests: number;
  activeOccasions: number;
}

export interface StoreData {
  properties: Property[];
  rooms: Room[];
}
