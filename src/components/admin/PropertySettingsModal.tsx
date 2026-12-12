import { useState } from 'react';
import { Plus, Save, Trash2, Upload, X } from 'lucide-react';
import type { AmenityItem, GuestGuideItem, HouseRuleItem, Property, WifiSecurity } from '../../../server/types';
import { updatePropertyApi, uploadImage } from '../../lib/api';

interface PropertySettingsModalProps {
  property: Property;
  onClose: () => void;
  onSaved: () => void;
}

const ACCENT_PRESETS = [
  { label: 'Crimson Lounge', hex: '#9f1239' },
  { label: 'Executive Navy', hex: '#1e3a5f' },
  { label: 'Emerald Suite', hex: '#065f46' },
  { label: 'Obsidian Gold', hex: '#78350f' },
  { label: 'Royal Plum', hex: '#581c87' },
];

const CITY_PRESETS = [
  { label: 'Jos, Plateau State', lat: 9.8965, lon: 8.8583 },
  { label: 'Abuja (FCT)', lat: 9.0765, lon: 7.3986 },
  { label: 'Lagos State', lat: 6.5244, lon: 3.3792 },
  { label: 'Port Harcourt', lat: 4.8156, lon: 7.0498 },
  { label: 'Kano State', lat: 12.0022, lon: 8.592 },
  { label: 'Enugu State', lat: 6.4584, lon: 7.5464 },
];

export function PropertySettingsModal({
  property,
  onClose,
  onSaved,
}: PropertySettingsModalProps) {
  const [tab, setTab] = useState<'general' | 'amenities' | 'guide'>('general');

  const [name, setName] = useState(property.name);
  const [subtitle, setSubtitle] = useState(property.subtitle);
  const [locationLabel, setLocationLabel] = useState(property.locationLabel);
  const [latitude, setLatitude] = useState(String(property.latitude));
  const [longitude, setLongitude] = useState(String(property.longitude));
  const [wifiSsid, setWifiSsid] = useState(property.wifiSsid);
  const [wifiPassword, setWifiPassword] = useState(property.wifiPassword);
  const [wifiSecurity, setWifiSecurity] = useState<WifiSecurity>(
    property.wifiSecurity || (property.wifiPassword ? 'WPA' : 'nopass')
  );
  const [wifiHidden, setWifiHidden] = useState(Boolean(property.wifiHidden));
  const [guideInactivitySeconds, setGuideInactivitySeconds] = useState(
    String(property.guideInactivitySeconds || 120)
  );
  const [whatsappContact, setWhatsappContact] = useState(property.whatsappContact);
  const [accentColor, setAccentColor] = useState(property.accentColor);
  const [defaultCheckoutTime, setDefaultCheckoutTime] = useState(property.defaultCheckoutTime);
  const [defaultWelcomeNote, setDefaultWelcomeNote] = useState(property.defaultWelcomeNote);
  const [quietHours, setQuietHours] = useState(property.quietHours);
  const [farewellMessage, setFarewellMessage] = useState(property.farewellMessage);
  const [checklistText, setChecklistText] = useState(property.checkoutChecklist.join('\n'));
  const [logoUrl, setLogoUrl] = useState(property.logoUrl || '');
  const [defaultWelcomeImage, setDefaultWelcomeImage] = useState(property.defaultWelcomeImage);
  const [defaultCheckoutImage, setDefaultCheckoutImage] = useState(property.defaultCheckoutImage);
  const [uploadingField, setUploadingField] = useState<string | null>(null);

  const [amenities, setAmenities] = useState<AmenityItem[]>(property.amenities);
  const [houseRules, setHouseRules] = useState<HouseRuleItem[]>(property.houseRules);
  const [guestGuide, setGuestGuide] = useState<GuestGuideItem[]>(property.guestGuide);

  const [saving, setSaving] = useState(false);

  async function handleAssetUpload(
    e: React.ChangeEvent<HTMLInputElement>,
    field: 'logo' | 'welcome' | 'checkout'
  ) {
    const file = e.target.files?.[0];
    if (!file) return;
    setUploadingField(field);
    try {
      const { url } = await uploadImage(file, {
        propertyId: property.id,
        category: field === 'logo' ? 'logo' : 'background',
      });
      if (field === 'logo') setLogoUrl(url);
      if (field === 'welcome') setDefaultWelcomeImage(url);
      if (field === 'checkout') setDefaultCheckoutImage(url);
    } finally {
      setUploadingField(null);
    }
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    try {
      await updatePropertyApi(property.id, {
        name: name.trim(),
        subtitle: subtitle.trim(),
        locationLabel: locationLabel.trim(),
        latitude: Number(latitude) || property.latitude,
        longitude: Number(longitude) || property.longitude,
        logoUrl: logoUrl.trim() || undefined,
        defaultWelcomeImage: defaultWelcomeImage.trim() || property.defaultWelcomeImage,
        defaultCheckoutImage: defaultCheckoutImage.trim() || property.defaultCheckoutImage,
        wifiSsid: wifiSsid.trim(),
        wifiPassword: wifiSecurity === 'nopass' ? '' : wifiPassword.trim(),
        wifiSecurity,
        wifiHidden,
        guideInactivitySeconds: Number(guideInactivitySeconds),
        whatsappContact: whatsappContact.trim(),
        accentColor,
        defaultCheckoutTime: defaultCheckoutTime.trim(),
        defaultWelcomeNote: defaultWelcomeNote.trim(),
        quietHours: quietHours.trim(),
        farewellMessage: farewellMessage.trim(),
        checkoutChecklist: checklistText
          .split('\n')
          .map((s) => s.trim())
          .filter(Boolean),
        amenities,
        houseRules,
        guestGuide,
      });
      onSaved();
      onClose();
    } finally {
      setSaving(false);
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm"
      onClick={onClose}
    >
      <div
        className="max-h-[90vh] w-full max-w-3xl overflow-y-auto rounded-2xl border border-white/15 bg-neutral-900 p-6 text-white shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between border-b border-white/10 pb-4">
          <div>
            <p className="text-xs font-semibold uppercase tracking-wider text-amber-300">
              {property.type === 'hotel' ? 'Hotel Branding' : 'Short-let Branding'}
            </p>
            <h2 className="text-xl font-bold">Property Settings & TV Content</h2>
          </div>
          <button
            onClick={onClose}
            className="rounded-lg p-2 text-white/60 hover:bg-white/10 hover:text-white"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Sub-tabs */}
        <div className="mt-4 flex gap-2 border-b border-white/10 pb-3">
          {(
            [
              ['general', 'Branding & Wi-Fi'],
              ['amenities', 'Amenities & Rules'],
              ['guide', 'TV Guest Guide'],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              onClick={() => setTab(id)}
              className={`rounded-xl px-3.5 py-1.5 text-xs font-semibold transition ${
                tab === id
                  ? 'bg-amber-400 text-neutral-950'
                  : 'bg-white/5 text-white/70 hover:bg-white/10'
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        <form onSubmit={handleSubmit} className="mt-5 space-y-4">
          {tab === 'general' && (
            <>
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div>
                  <label className="block text-xs text-white/70">Property Name</label>
                  <input
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    className="mt-1 w-full rounded-xl border border-white/15 bg-black/40 px-3 py-2 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs text-white/70">Subtitle / Wing</label>
                  <input
                    value={subtitle}
                    onChange={(e) => setSubtitle(e.target.value)}
                    className="mt-1 w-full rounded-xl border border-white/15 bg-black/40 px-3 py-2 text-sm"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
                <div>
                  <label className="block text-xs text-white/70">City / Location</label>
                  <input
                    value={locationLabel}
                    onChange={(e) => setLocationLabel(e.target.value)}
                    className="mt-1 w-full rounded-xl border border-white/15 bg-black/40 px-3 py-2 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs text-white/70">Weather Latitude</label>
                  <input
                    type="number"
                    step="0.0001"
                    value={latitude}
                    onChange={(e) => setLatitude(e.target.value)}
                    className="mt-1 w-full rounded-xl border border-white/15 bg-black/40 px-3 py-2 font-mono text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs text-white/70">Weather Longitude</label>
                  <input
                    type="number"
                    step="0.0001"
                    value={longitude}
                    onChange={(e) => setLongitude(e.target.value)}
                    className="mt-1 w-full rounded-xl border border-white/15 bg-black/40 px-3 py-2 font-mono text-sm"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs text-white/70">Quick Location Preset (Updates Live Weather)</label>
                <div className="mt-1.5 flex flex-wrap gap-1.5">
                  {CITY_PRESETS.map((city) => (
                    <button
                      type="button"
                      key={city.label}
                      onClick={() => {
                        setLocationLabel(city.label);
                        setLatitude(String(city.lat));
                        setLongitude(String(city.lon));
                      }}
                      className="rounded-full border border-white/15 bg-white/5 px-3 py-1 text-[11px] text-white/80 hover:border-amber-400/50 hover:bg-amber-400/15 hover:text-amber-200"
                    >
                      {city.label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div>
                  <label className="block text-xs text-white/70">Default Checkout</label>
                  <input
                    value={defaultCheckoutTime}
                    onChange={(e) => setDefaultCheckoutTime(e.target.value)}
                    className="mt-1 w-full rounded-xl border border-white/15 bg-black/40 px-3 py-2 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs text-white/70">Quiet Hours</label>
                  <input
                    value={quietHours}
                    onChange={(e) => setQuietHours(e.target.value)}
                    className="mt-1 w-full rounded-xl border border-white/15 bg-black/40 px-3 py-2 text-sm"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
                <div>
                  <label className="block text-xs text-white/70">Wi-Fi SSID</label>
                  <input
                    value={wifiSsid}
                    onChange={(e) => setWifiSsid(e.target.value)}
                    className="mt-1 w-full rounded-xl border border-white/15 bg-black/40 px-3 py-2 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs text-white/70">Wi-Fi Password</label>
                  <input
                    value={wifiPassword}
                    onChange={(e) => setWifiPassword(e.target.value)}
                    className="mt-1 w-full rounded-xl border border-white/15 bg-black/40 px-3 py-2 text-sm font-mono"
                  />
                </div>
                <div>
                  <label className="block text-xs text-white/70" htmlFor="wifi-security">Wi-Fi Security</label>
                  <select
                    id="wifi-security"
                    data-testid="wifi-security-select"
                    value={wifiSecurity}
                    onChange={(e) => setWifiSecurity(e.target.value as WifiSecurity)}
                    className="mt-1 w-full rounded-xl border border-white/15 bg-black/40 px-3 py-2 text-sm"
                  >
                    <option value="WPA">WPA / WPA2 Personal</option>
                    <option value="WPA3">WPA3 Personal (SAE only)</option>
                    <option value="WEP">WEP (legacy)</option>
                    <option value="nopass">Open (no password)</option>
                  </select>
                  <label className="mt-2 flex items-center gap-2 text-xs text-white/70">
                    <input
                      type="checkbox"
                      data-testid="wifi-hidden-checkbox"
                      checked={wifiHidden}
                      onChange={(e) => setWifiHidden(e.target.checked)}
                    />
                    Hidden network (SSID not broadcast)
                  </label>
                </div>
                <div>
                  <label className="block text-xs text-white/70" htmlFor="guide-inactivity">
                    Guest-guide auto-return (seconds)
                  </label>
                  <input
                    id="guide-inactivity"
                    data-testid="guide-inactivity-input"
                    type="number"
                    min={15}
                    max={600}
                    value={guideInactivitySeconds}
                    onChange={(e) => setGuideInactivitySeconds(e.target.value)}
                    className="mt-1 w-full rounded-xl border border-white/15 bg-black/40 px-3 py-2 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs text-white/70">WhatsApp Concierge</label>
                  <input
                    value={whatsappContact}
                    onChange={(e) => setWhatsappContact(e.target.value)}
                    className="mt-1 w-full rounded-xl border border-white/15 bg-black/40 px-3 py-2 text-sm"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs text-white/70">TV Theme Accent Color</label>
                <div className="mt-2 flex flex-wrap items-center gap-2">
                  {ACCENT_PRESETS.map((p) => (
                    <button
                      type="button"
                      key={p.hex}
                      onClick={() => setAccentColor(p.hex)}
                      className={`flex items-center gap-2 rounded-full border px-3 py-1.5 text-xs ${
                        accentColor === p.hex
                          ? 'border-white bg-white/15 font-semibold'
                          : 'border-white/15 bg-black/30 text-white/70'
                      }`}
                    >
                      <span
                        className="h-3.5 w-3.5 rounded-full"
                        style={{ backgroundColor: p.hex }}
                      />
                      {p.label}
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <label className="block text-xs text-white/70">Default Welcome Note</label>
                <textarea
                  rows={2}
                  value={defaultWelcomeNote}
                  onChange={(e) => setDefaultWelcomeNote(e.target.value)}
                  className="mt-1 w-full rounded-xl border border-white/15 bg-black/40 px-3 py-2 text-sm"
                />
              </div>

              <div>
                <label className="block text-xs text-white/70">
                  Checkout Checklist (one step per line)
                </label>
                <textarea
                  rows={3}
                  value={checklistText}
                  onChange={(e) => setChecklistText(e.target.value)}
                  className="mt-1 w-full rounded-xl border border-white/15 bg-black/40 px-3 py-2 text-sm"
                />
              </div>

              <div>
                <label className="block text-xs text-white/70">Checkout Farewell Banner</label>
                <input
                  value={farewellMessage}
                  onChange={(e) => setFarewellMessage(e.target.value)}
                  className="mt-1 w-full rounded-xl border border-white/15 bg-black/40 px-3 py-2 text-sm"
                />
              </div>

              <div className="grid grid-cols-1 gap-3 rounded-xl border border-white/10 bg-black/30 p-3.5 sm:grid-cols-3">
                <div>
                  <label className="block text-[11px] font-medium text-white/70">Property Logo</label>
                  <label className="mt-1.5 inline-flex w-full cursor-pointer items-center justify-center gap-1.5 rounded-lg border border-white/15 bg-white/10 px-3 py-2 text-xs hover:bg-white/20">
                    <Upload className="h-3.5 w-3.5" />
                    <span>{uploadingField === 'logo' ? 'Uploading...' : 'Upload Logo'}</span>
                    <input
                      type="file"
                      accept="image/*"
                      onChange={(e) => handleAssetUpload(e, 'logo')}
                      className="hidden"
                    />
                  </label>
                </div>
                <div>
                  <label className="block text-[11px] font-medium text-white/70">Welcome Backdrop</label>
                  <label className="mt-1.5 inline-flex w-full cursor-pointer items-center justify-center gap-1.5 rounded-lg border border-white/15 bg-white/10 px-3 py-2 text-xs hover:bg-white/20">
                    <Upload className="h-3.5 w-3.5" />
                    <span>{uploadingField === 'welcome' ? 'Uploading...' : 'Upload Welcome BG'}</span>
                    <input
                      type="file"
                      accept="image/*"
                      onChange={(e) => handleAssetUpload(e, 'welcome')}
                      className="hidden"
                    />
                  </label>
                </div>
                <div>
                  <label className="block text-[11px] font-medium text-white/70">Checkout Backdrop</label>
                  <label className="mt-1.5 inline-flex w-full cursor-pointer items-center justify-center gap-1.5 rounded-lg border border-white/15 bg-white/10 px-3 py-2 text-xs hover:bg-white/20">
                    <Upload className="h-3.5 w-3.5" />
                    <span>{uploadingField === 'checkout' ? 'Uploading...' : 'Upload Checkout BG'}</span>
                    <input
                      type="file"
                      accept="image/*"
                      onChange={(e) => handleAssetUpload(e, 'checkout')}
                      className="hidden"
                    />
                  </label>
                </div>
              </div>
            </>
          )}

          {tab === 'amenities' && (
            <div className="space-y-5">
              <div>
                <div className="mb-2 flex items-center justify-between">
                  <h3 className="text-sm font-semibold">TV Amenities Row (up to 5 shown)</h3>
                  <button
                    type="button"
                    onClick={() =>
                      setAmenities((prev) => [
                        ...prev,
                        { id: `am-${Date.now()}`, icon: 'concierge', title: 'Concierge', subtitle: '24/7 Support' },
                      ])
                    }
                    className="inline-flex items-center gap-1 rounded-lg bg-white/10 px-2.5 py-1 text-xs hover:bg-white/20"
                  >
                    <Plus className="h-3 w-3" /> Add Amenity
                  </button>
                </div>
                <div className="space-y-2">
                  {amenities.map((am, idx) => (
                    <div key={am.id} className="grid grid-cols-12 gap-2">
                      <select
                        value={am.icon}
                        onChange={(e) => {
                          const next = [...amenities];
                          next[idx] = { ...am, icon: e.target.value as AmenityItem['icon'] };
                          setAmenities(next);
                        }}
                        className="col-span-3 rounded-xl border border-white/15 bg-black/50 px-2.5 py-2 text-xs"
                      >
                        <option value="wifi">Wi-Fi</option>
                        <option value="tv">Smart TV</option>
                        <option value="gym">Gym</option>
                        <option value="pool">Pool</option>
                        <option value="kitchen">Kitchen</option>
                        <option value="spa">Spa</option>
                        <option value="parking">Parking</option>
                        <option value="concierge">Concierge</option>
                      </select>
                      <input
                        value={am.title}
                        onChange={(e) => {
                          const next = [...amenities];
                          next[idx] = { ...am, title: e.target.value };
                          setAmenities(next);
                        }}
                        placeholder="Title"
                        className="col-span-4 rounded-xl border border-white/15 bg-black/50 px-3 py-2 text-xs"
                      />
                      <input
                        value={am.subtitle}
                        onChange={(e) => {
                          const next = [...amenities];
                          next[idx] = { ...am, subtitle: e.target.value };
                          setAmenities(next);
                        }}
                        placeholder="Subtitle"
                        className="col-span-4 rounded-xl border border-white/15 bg-black/50 px-3 py-2 text-xs"
                      />
                      <button
                        type="button"
                        onClick={() => setAmenities((prev) => prev.filter((_, i) => i !== idx))}
                        className="col-span-1 flex items-center justify-center rounded-xl border border-rose-500/30 text-rose-300 hover:bg-rose-500/15"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  ))}
                </div>
              </div>

              <div>
                <div className="mb-2 flex items-center justify-between">
                  <h3 className="text-sm font-semibold">House Rules Bar</h3>
                  <button
                    type="button"
                    onClick={() =>
                      setHouseRules((prev) => [
                        ...prev,
                        { id: `hr-${Date.now()}`, icon: 'info', label: 'New house rule' },
                      ])
                    }
                    className="inline-flex items-center gap-1 rounded-lg bg-white/10 px-2.5 py-1 text-xs hover:bg-white/20"
                  >
                    <Plus className="h-3 w-3" /> Add Rule
                  </button>
                </div>
                <div className="space-y-2">
                  {houseRules.map((hr, idx) => (
                    <div key={hr.id} className="grid grid-cols-12 gap-2">
                      <select
                        value={hr.icon}
                        onChange={(e) => {
                          const next = [...houseRules];
                          next[idx] = { ...hr, icon: e.target.value as HouseRuleItem['icon'] };
                          setHouseRules(next);
                        }}
                        className="col-span-4 rounded-xl border border-white/15 bg-black/50 px-2.5 py-2 text-xs"
                      >
                        <option value="no-smoking">No Smoking</option>
                        <option value="no-visitors">No Loud Visitors</option>
                        <option value="no-pets">No Pets</option>
                        <option value="quiet">Quiet</option>
                        <option value="moon">Night</option>
                        <option value="info">Info</option>
                      </select>
                      <input
                        value={hr.label}
                        onChange={(e) => {
                          const next = [...houseRules];
                          next[idx] = { ...hr, label: e.target.value };
                          setHouseRules(next);
                        }}
                        className="col-span-7 rounded-xl border border-white/15 bg-black/50 px-3 py-2 text-xs"
                      />
                      <button
                        type="button"
                        onClick={() => setHouseRules((prev) => prev.filter((_, i) => i !== idx))}
                        className="col-span-1 flex items-center justify-center rounded-xl border border-rose-500/30 text-rose-300 hover:bg-rose-500/15"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          )}

          {tab === 'guide' && (
            <div className="space-y-3">
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-semibold">Interactive Guest Guide Cards (Press ▼)</h3>
                <button
                  type="button"
                  onClick={() =>
                    setGuestGuide((prev) => [
                      ...prev,
                      {
                        id: `gg-${Date.now()}`,
                        category: 'services',
                        title: 'New Guide Item',
                        description: 'Details shown to guests on the TV.',
                        highlight: '24/7',
                      },
                    ])
                  }
                  className="inline-flex items-center gap-1 rounded-lg bg-white/10 px-2.5 py-1 text-xs hover:bg-white/20"
                >
                  <Plus className="h-3 w-3" /> Add Guide Card
                </button>
              </div>
              {guestGuide.map((item, idx) => (
                <div
                  key={item.id}
                  className="space-y-2 rounded-xl border border-white/10 bg-black/30 p-3"
                >
                  <div className="grid grid-cols-12 gap-2">
                    <select
                      value={item.category}
                      onChange={(e) => {
                        const next = [...guestGuide];
                        next[idx] = {
                          ...item,
                          category: e.target.value as GuestGuideItem['category'],
                        };
                        setGuestGuide(next);
                      }}
                      className="col-span-3 rounded-lg border border-white/15 bg-black/60 px-2 py-1.5 text-xs"
                    >
                      <option value="room">In-Room</option>
                      <option value="dining">Dining</option>
                      <option value="services">Concierge</option>
                      <option value="local">Local / Facilities</option>
                    </select>
                    <input
                      value={item.title}
                      onChange={(e) => {
                        const next = [...guestGuide];
                        next[idx] = { ...item, title: e.target.value };
                        setGuestGuide(next);
                      }}
                      placeholder="Card Title"
                      className="col-span-5 rounded-lg border border-white/15 bg-black/60 px-2.5 py-1.5 text-xs"
                    />
                    <input
                      value={item.highlight || ''}
                      onChange={(e) => {
                        const next = [...guestGuide];
                        next[idx] = { ...item, highlight: e.target.value };
                        setGuestGuide(next);
                      }}
                      placeholder="Badge (e.g., 7 AM – 10 PM)"
                      className="col-span-3 rounded-lg border border-white/15 bg-black/60 px-2.5 py-1.5 text-xs"
                    />
                    <button
                      type="button"
                      onClick={() => setGuestGuide((prev) => prev.filter((_, i) => i !== idx))}
                      className="col-span-1 flex items-center justify-center rounded-lg border border-rose-500/30 text-rose-300"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                  <textarea
                    rows={2}
                    value={item.description}
                    onChange={(e) => {
                      const next = [...guestGuide];
                      next[idx] = { ...item, description: e.target.value };
                      setGuestGuide(next);
                    }}
                    className="w-full rounded-lg border border-white/15 bg-black/60 px-2.5 py-1.5 text-xs"
                  />
                </div>
              ))}
            </div>
          )}

          <div className="flex justify-end gap-2.5 border-t border-white/10 pt-4">
            <button
              type="button"
              onClick={onClose}
              className="rounded-xl border border-white/15 px-4 py-2 text-sm text-white/80 hover:bg-white/10"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving}
              className="inline-flex items-center gap-2 rounded-xl bg-amber-400 px-5 py-2 text-sm font-semibold text-neutral-950 hover:bg-amber-300"
            >
              <Save className="h-4 w-4" />
              {saving ? 'Updating TVs...' : 'Save & Broadcast to All Rooms'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
