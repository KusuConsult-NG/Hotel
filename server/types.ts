export type PropertyType = 'hotel' | 'shortlet';

export type ScreenMode = 'auto' | 'welcome' | 'occasion' | 'checkout' | 'vacant' | 'maintenance';
export type ResolvedScreenMode = 'welcome' | 'occasion' | 'checkout' | 'vacant' | 'maintenance';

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
}

export interface OccasionConfig {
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

export interface Stay {
  reservationId?: string;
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
  icalUrl?: string;
  pmsRoomId?: string;
  lastIcalSyncAt?: string;
  lastIcalSyncStatus?: string;
  stay: Stay | null;
  deviceInfo?: {
    platform: 'smart-tv' | 'mini-pc' | 'browser';
    lastSeenAt: string;
    appVersion?: string;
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
  label: string;
  condition: 'clear_day' | 'clear_night' | 'partly_cloudy' | 'cloudy' | 'rain';
  high: number;
  low: number;
}

export interface WeatherForecast {
  currentTemp: number;
  condition: 'clear_day' | 'clear_night' | 'partly_cloudy' | 'cloudy' | 'rain';
  locationLabel: string;
  provider: string;
  updatedAt: string;
  days: WeatherDay[];
}

export interface TvPayload {
  property: Property;
  room: Room;
  resolvedMode: ResolvedScreenMode;
  effectiveWifi: {
    ssid: string;
    password: string;
  };
  weather: WeatherForecast;
  serverTime: string;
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
