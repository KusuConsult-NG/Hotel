/**
 * Explicit Development-Only Seed Script (`npm run seed:dev`)
 * NEVER executed automatically in NODE_ENV=production.
 */
import {
  checkInReservation,
  createGuest,
  createReservation,
  createUser,
  findUserByEmail,
  getDb,
  getPropertyById,
  insertPropertyRecord,
  insertRoomRecord,
  updateRoomStay,
} from './db.js';
import type { Property, Room } from './types.js';

if (process.env.NODE_ENV === 'production') {
  console.error('Refusing to run development seed script in NODE_ENV=production');
  process.exit(1);
}

function isoOffset(days: number): string {
  const d = new Date();
  d.setDate(d.getDate() + days);
  return d.toISOString().slice(0, 10);
}

getDb();

// Development-only super admin (the production bootstrap admin never has a known password).
if (!findUserByEmail('dev-admin@demo.local')) {
  createUser({
    email: 'dev-admin@demo.local',
    name: 'Dev Super Admin',
    password: 'dev-admin-pass-123',
    role: 'super_admin',
    propertyId: null,
  });
}

const today = isoOffset(0);
const inTwoDays = isoOffset(2);
const twoDaysAgo = isoOffset(-2);

if (!getPropertyById('prop-dev-apartments')) {
  const devShortlet: Property = {
    id: 'prop-dev-apartments',
    name: 'Demo Serviced Apartments',
    subtitle: 'MINI DUPLEX',
    locationLabel: 'Plateau State',
    type: 'shortlet',
    logoText: 'DA',
    latitude: 9.8965,
    longitude: 8.8583,
    timezone: 'Africa/Lagos',
    defaultCheckoutTime: '11:00 AM',
    wifiSsid: 'DemoApartments_5G',
    wifiPassword: 'dev-wifi-password',
    whatsappContact: '+234 800 100 2000',
    accentColor: '#9f1239',
    defaultWelcomeImage:
      'https://images.unsplash.com/photo-1618773928121-c32242e63f39?auto=format&fit=crop&w=1400&q=85',
    defaultCheckoutImage:
      'https://images.unsplash.com/photo-1590490360182-c33d57733427?auto=format&fit=crop&w=1400&q=85',
    defaultWelcomeNote:
      'Your comfort is all that matters to us. If you do not want to be bothered, please tap the DO NOT DISTURB switch by the door.',
    checkoutChecklist: [
      'Please check the wardrobe and bedside drawers for personal belongings',
      'Kindly drop the room key card at the reception desk upon departure',
      'Switch off AC units and ensure balcony doors are latched',
    ],
    farewellMessage:
      'We are sad to see you leave, but above all we truly appreciate your stay with us.',
    quietHours: '22:00–07:00',
    amenities: [
      { id: 'am-1', icon: 'wifi', title: 'Wi-Fi', subtitle: 'Fast & free' },
      { id: 'am-2', icon: 'tv', title: 'Smart TV', subtitle: 'Apps & streaming' },
      { id: 'am-3', icon: 'gym', title: 'Gym', subtitle: '24/7 Fitness' },
      { id: 'am-4', icon: 'pool', title: 'Pool', subtitle: 'Rooftop Deck' },
      { id: 'am-5', icon: 'kitchen', title: 'Kitchen', subtitle: 'Free Breakfast' },
    ],
    houseRules: [
      { id: 'hr-1', icon: 'no-smoking', label: 'No smoking' },
      { id: 'hr-2', icon: 'no-visitors', label: 'No loud visitors' },
      { id: 'hr-3', icon: 'no-pets', label: 'No pets' },
      { id: 'hr-4', icon: 'quiet', label: 'Keep it quiet at night' },
    ],
    guestGuide: [
      {
        id: 'gg-1',
        category: 'room',
        title: 'Do Not Disturb & Housekeeping',
        description:
          'Press the DND switch beside the entrance door for uninterrupted privacy. Housekeeping runs daily between 10:00 AM and 3:00 PM.',
        highlight: 'Switch by main door',
      },
      {
        id: 'gg-2',
        category: 'dining',
        title: 'Complimentary Breakfast',
        description: 'Served fresh daily from 7:30 AM to 10:30 AM or via mobile concierge.',
        highlight: '7:30 AM – 10:30 AM',
      },
    ],
  };

  insertPropertyRecord(devShortlet);

  const room1: Room = {
    id: 'mini-duplex-1',
    propertyId: devShortlet.id,
    name: 'Mini Duplex 101',
    roomNumber: '101',
    status: 'available',
    pmsRoomId: 'DA-101',
    stay: null,
  };
  const room2: Room = {
    id: 'mini-duplex-2',
    propertyId: devShortlet.id,
    name: 'Mini Duplex 102',
    roomNumber: '102',
    status: 'available',
    pmsRoomId: 'DA-102',
    stay: null,
  };
  const room3: Room = {
    id: 'mini-duplex-3',
    propertyId: devShortlet.id,
    name: 'Mini Duplex 103',
    roomNumber: '103',
    status: 'available',
    pmsRoomId: 'DA-103',
    stay: null,
  };
  insertRoomRecord(room1);
  insertRoomRecord(room2);
  insertRoomRecord(room3);

  const g1 = createGuest({ propertyId: devShortlet.id, firstName: 'Tunde', lastName: 'Adeyemi' });
  const r1 = createReservation({
    propertyId: devShortlet.id,
    roomId: room1.id,
    guestId: g1.id,
    checkInDate: today,
    checkOutDate: inTwoDays,
  });
  checkInReservation(r1.id, 'seed:dev');

  const g2 = createGuest({ propertyId: devShortlet.id, firstName: 'Amaka', lastName: 'Okafor' });
  const r2 = createReservation({
    propertyId: devShortlet.id,
    roomId: room2.id,
    guestId: g2.id,
    checkInDate: today,
    checkOutDate: inTwoDays,
  });
  const checkedIn2 = checkInReservation(r2.id, 'seed:dev');
  if (checkedIn2.room.stay) {
    checkedIn2.room.stay.modeOverride = 'occasion';
    checkedIn2.room.stay.occasion = {
      enabled: true,
      type: 'birthday',
      headline: 'Happy Birthday, Amaka',
      message: 'Plans have been made to make today a memorable one. More surprises are coming.',
      imageUrl:
        'https://images.unsplash.com/photo-1531123897727-8f129e1688ce?auto=format&fit=crop&w=1000&q=85',
    };
    updateRoomStay(room2.id, checkedIn2.room.stay);
  }

  const g3 = createGuest({ propertyId: devShortlet.id, firstName: 'Chidi', lastName: 'Nwosu' });
  const r3 = createReservation({
    propertyId: devShortlet.id,
    roomId: room3.id,
    guestId: g3.id,
    checkInDate: twoDaysAgo,
    checkOutDate: today,
  });
  checkInReservation(r3.id, 'seed:dev');

  if (!findUserByEmail('frontdesk@demoapartments.local')) {
    createUser({
      email: 'frontdesk@demoapartments.local',
      name: 'Demo Front Desk',
      password: 'desk123',
      role: 'receptionist',
      propertyId: devShortlet.id,
    });
  }
}

if (!getPropertyById('prop-dev-hotel')) {
  const devHotel: Property = {
    id: 'prop-dev-hotel',
    name: 'Grand Horizon Hotel (Dev)',
    subtitle: 'EXECUTIVE WING',
    locationLabel: 'Jos, Plateau State',
    type: 'hotel',
    logoText: 'GH',
    latitude: 9.8965,
    longitude: 8.8583,
    timezone: 'Africa/Lagos',
    defaultCheckoutTime: '12:00 PM',
    wifiSsid: 'GrandHorizon_Guest_5G',
    wifiPassword: 'dev-hotel-password',
    whatsappContact: '+234 809 555 0140',
    accentColor: '#1e3a5f',
    defaultWelcomeImage:
      'https://images.unsplash.com/photo-1582719478250-c89cae4dc85b?auto=format&fit=crop&w=1400&q=85',
    defaultCheckoutImage:
      'https://images.unsplash.com/photo-1566073771259-6a8506099945?auto=format&fit=crop&w=1400&q=85',
    defaultWelcomeNote:
      'Welcome to Grand Horizon Hotel. Dial 0 or scan the concierge QR for 24-hour room service and spa bookings.',
    checkoutChecklist: [
      'Review your express folio via reception or concierge',
      'Check the in-room safe for passports and valuables',
      'Leave key cards at the Lobby Concierge desk',
    ],
    farewellMessage: 'Thank you for choosing Grand Horizon Hotel. Safe travels.',
    quietHours: '23:00–07:00',
    amenities: [
      { id: 'gh-1', icon: 'wifi', title: 'Fiber Wi-Fi', subtitle: '1 Gbps free' },
      { id: 'gh-2', icon: 'tv', title: '4K Smart TV', subtitle: 'Netflix & Cast' },
      { id: 'gh-3', icon: 'spa', title: 'Wellness Spa', subtitle: 'Level 4' },
      { id: 'gh-4', icon: 'pool', title: 'Infinity Pool', subtitle: 'Rooftop' },
      { id: 'gh-5', icon: 'concierge', title: 'Room Service', subtitle: '24/7 Dining' },
    ],
    houseRules: [
      { id: 'ghr-1', icon: 'no-smoking', label: 'Non-smoking suite' },
      { id: 'ghr-2', icon: 'no-pets', label: 'No pets' },
      { id: 'ghr-3', icon: 'quiet', label: 'Quiet hours after 23:00' },
    ],
    guestGuide: [
      {
        id: 'ghg-1',
        category: 'dining',
        title: 'In-Room Dining (24/7)',
        description: 'Continental and West African specialties delivered in 30 minutes.',
        highlight: 'Ext. 201',
      },
    ],
  };

  insertPropertyRecord(devHotel);

  const suite: Room = {
    id: 'exec-suite-402',
    propertyId: devHotel.id,
    name: 'Executive Suite 402',
    roomNumber: '402',
    status: 'available',
    pmsRoomId: 'GH-402',
    stay: null,
  };
  insertRoomRecord(suite);

  const g4 = createGuest({ propertyId: devHotel.id, firstName: 'Dr. Bello', lastName: 'Musa' });
  const r4 = createReservation({
    propertyId: devHotel.id,
    roomId: suite.id,
    guestId: g4.id,
    checkInDate: today,
    checkOutDate: inTwoDays,
    checkoutTime: '12:00 PM',
    source: 'pms',
  });
  checkInReservation(r4.id, 'seed:dev');

  if (!findUserByEmail('manager@grandhorizon.local')) {
    createUser({
      email: 'manager@grandhorizon.local',
      name: 'Grand Horizon Manager',
      password: 'manager123',
      role: 'manager',
      propertyId: devHotel.id,
    });
  }
}

console.log('Development seed completed successfully.');
