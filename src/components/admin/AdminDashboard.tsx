import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  Activity,
  Ban,
  BellRing,
  Building2,
  Cake,
  CalendarCheck,
  CalendarSync,
  CheckCircle2,
  ExternalLink,
  Eye,
  Home,
  KeyRound,
  Layers,
  Link2,
  LogOut,
  Monitor,
  Plus,
  RefreshCw,
  RotateCw,
  Settings,
  ShieldCheck,
  Smartphone,
  Sparkles,
  Tv,
  Users,
  Wifi,
  WifiOff,
  Wrench,
  Archive,
  ArchiveRestore,
  Trash2,
} from 'lucide-react';
import type {
  AuditLogEntry,
  DeviceRecord,
  DisplayTemplate,
  Guest,
  Property,
  Reservation,
  ScreenOverrideRecord,
  ServiceRequest,
  User,
} from '../../../server/types';
import {
  claimPairingApi,
  clearAuthSession,
  archivePropertyApi,
  createPropertyApi,
  deletePropertyApi,
  restorePropertyApi,
  createRoomApi,
  fetchAdminState,
  fetchAuditLogsApi,
  fetchDevicesApi,
  fetchDisplayTemplatesApi,
  fetchGuestsApi,
  fetchReservationsApi,
  fetchScreenOverridesApi,
  fetchServiceRequestsApi,
  fetchUsersApi,
  getAuthToken,
  openTicketedStream,
  getStoredUser,
  remoteReloadRoomApi,
  revokeDeviceApi,
  runMaintenanceApi,
  setRoomMaintenanceApi,
  triggerKeycardWake,
  type AdminRoom,
  type AdminState,
} from '../../lib/api';
import { ConciergeRequestsPanel } from './ConciergeRequestsPanel';
import { IntegrationsModal } from './IntegrationsModal';
import { LoginScreen } from './LoginScreen';
import { PropertySettingsModal } from './PropertySettingsModal';
import { ReservationsPanel } from './ReservationsPanel';
import { RoomEditorModal } from './RoomEditorModal';
import { StaffManagementPanel } from './StaffManagementPanel';
import { SchedulesPanel } from './SchedulesPanel';
import { TemplatesPanel } from './TemplatesPanel';
import { TvPreviewModal } from './TvPreviewModal';

function ModeBadge({ mode }: { mode: AdminRoom['resolvedMode'] }) {
  switch (mode) {
    case 'maintenance':
      return (
        <span className="inline-flex items-center gap-1 rounded-full bg-rose-500/20 px-2.5 py-0.5 text-xs font-semibold text-rose-200">
          <Wrench className="h-3 w-3" /> Maintenance
        </span>
      );
    case 'occasion':
      return (
        <span className="inline-flex items-center gap-1 rounded-full bg-amber-400/20 px-2.5 py-0.5 text-xs font-semibold text-amber-200">
          <Cake className="h-3 w-3" /> Occasion Mode
        </span>
      );
    case 'checkout':
      return (
        <span className="inline-flex items-center gap-1 rounded-full bg-sky-400/20 px-2.5 py-0.5 text-xs font-semibold text-sky-200">
          <CheckCircle2 className="h-3 w-3" /> Checkout Day
        </span>
      );
    case 'welcome':
      return (
        <span className="inline-flex items-center gap-1 rounded-full bg-emerald-400/20 px-2.5 py-0.5 text-xs font-semibold text-emerald-200">
          <Sparkles className="h-3 w-3" /> Welcome Active
        </span>
      );
    default:
      return (
        <span className="inline-flex items-center gap-1 rounded-full bg-white/10 px-2.5 py-0.5 text-xs font-medium text-white/60">
          Vacant
        </span>
      );
  }
}

export function AdminDashboard() {
  const [user, setUser] = useState<User | null>(() => getStoredUser());
  const [state, setState] = useState<AdminState | null>(null);
  const [auditLogs, setAuditLogs] = useState<AuditLogEntry[]>([]);
  const [requests, setRequests] = useState<ServiceRequest[]>([]);
  const [staffUsers, setStaffUsers] = useState<User[]>([]);
  const [guests, setGuests] = useState<Guest[]>([]);
  const [reservations, setReservations] = useState<Reservation[]>([]);
  const [devices, setDevices] = useState<DeviceRecord[]>([]);
  const [templates, setTemplates] = useState<DisplayTemplate[]>([]);
  const [overrides, setOverrides] = useState<ScreenOverrideRecord[]>([]);
  const [activeTab, setActiveTab] = useState<
    'rooms' | 'reservations' | 'templates' | 'requests' | 'fleet' | 'staff'
  >('rooms');

  const [selectedPropertyId, setSelectedPropertyId] = useState<string>('');
  const [editingRoom, setEditingRoom] = useState<AdminRoom | null>(null);
  const [integratingRoom, setIntegratingRoom] = useState<AdminRoom | null>(null);
  const [previewingRoom, setPreviewingRoom] = useState<AdminRoom | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);

  const [pairCode, setPairCode] = useState('');
  const [pairRoomId, setPairRoomId] = useState('');
  const [pairStatus, setPairStatus] = useState<string | null>(null);

  const [addingRoom, setAddingRoom] = useState(false);
  const [newRoomName, setNewRoomName] = useState('');
  const [newRoomNumber, setNewRoomNumber] = useState('');

  const [addingProp, setAddingProp] = useState(false);
  const [deletingProp, setDeletingProp] = useState(false);
  const [deleteConfirmName, setDeleteConfirmName] = useState('');
  const [newPropName, setNewPropName] = useState('');
  const [newPropType, setNewPropType] = useState<'hotel' | 'shortlet'>('hotel');
  const [newPropCity, setNewPropCity] = useState('Plateau State');

  const [runningMaint, setRunningMaint] = useState(false);
  const [toast, setToast] = useState<string | null>(null);

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    setTimeout(() => setToast(null), 4000);
  }, []);

  const load = useCallback(async () => {
    if (!user) return;
    try {
      const data = await fetchAdminState();
      setState(data);
      setSelectedPropertyId((prev) =>
        prev && data.properties.some((p) => p.id === prev) ? prev : data.properties[0]?.id || ''
      );
      const archived = new Set(data.properties.filter((p) => p.archivedAt).map((p) => p.id));
      const pairable = data.rooms.filter((r) => !archived.has(r.propertyId));
      // Keep the selection only while it is still a room of an active property.
      setPairRoomId((prev) => (prev && pairable.some((r) => r.id === prev) ? prev : pairable[0]?.id || ''));

      if (activeTab === 'fleet') {
        const [logs, devs] = await Promise.all([fetchAuditLogsApi(), fetchDevicesApi()]);
        setAuditLogs(logs);
        setDevices(devs);
      } else if (activeTab === 'reservations') {
        const [gList, rList] = await Promise.all([fetchGuestsApi(), fetchReservationsApi()]);
        setGuests(gList);
        setReservations(rList);
      } else if (activeTab === 'templates') {
        const [tpls, ovrs] = await Promise.all([
          fetchDisplayTemplatesApi(),
          fetchScreenOverridesApi(),
        ]);
        setTemplates(tpls);
        setOverrides(ovrs);
      } else if (activeTab === 'requests') {
        const reqs = await fetchServiceRequestsApi();
        setRequests(reqs);
      } else if (activeTab === 'staff' && (user.role === 'super_admin' || user.role === 'manager')) {
        const users = await fetchUsersApi();
        setStaffUsers(users);
      }
    } catch (err) {
      if (err instanceof Error && err.message === 'UNAUTHORIZED') {
        setUser(null);
      }
    }
  }, [user, activeTab]);

  useEffect(() => {
    if (!user) return;
    load();
    const timer = setInterval(load, 8000);

    // Real-time Admin SSE stream for instant guest request notifications
    // One-time ticket instead of the JWT in the stream URL (AUD-033).
    const stream = openTicketedStream({
      ticketUrl: '/api/admin/stream-ticket',
      ticketHeaders: (): Record<string, string> => {
        const token = getAuthToken();
        return token ? { Authorization: `Bearer ${token}` } : {};
      },
      streamUrl: (ticket) => `/api/admin/stream?ticket=${encodeURIComponent(ticket)}`,
      setup: (es) => {
        es.addEventListener('request_created', (event) => {
          try {
            const reqItem = JSON.parse((event as MessageEvent).data) as ServiceRequest;
            showToast(`New Guest Request · Room ${reqItem.roomNumber}: ${reqItem.title}`);
            load();
          } catch {
            // ignore
          }
        });
      },
    });

    return () => {
      clearInterval(timer);
      stream.close();
    };
  }, [user, load, showToast]);

  if (!user) {
    return <LoginScreen onSuccess={(u) => setUser(u)} />;
  }

  const canManageProperty = user.role === 'super_admin' || user.role === 'manager';
  const isSuperAdmin = user.role === 'super_admin';

  function handleLogout() {
    clearAuthSession();
    setUser(null);
    setState(null);
  }

  async function handleWake(room: AdminRoom) {
    const res = await triggerKeycardWake(room.id);
    showToast(
      res.notifiedDisplays > 0
        ? `Sent Key-Card Wake to ${res.notifiedDisplays} live display(s) in ${room.name}`
        : `Wake queued — open the Live TV tab for ${room.name} to see it in action`
    );
  }

  async function handleRemoteReload(room: AdminRoom) {
    const res = await remoteReloadRoomApi(room.id);
    showToast(`Sent remote reload to ${res.notifiedDisplays} display(s) in ${room.name}`);
  }

  async function handleToggleMaintenance(room: AdminRoom) {
    const next = room.status !== 'maintenance';
    await setRoomMaintenanceApi(room.id, next);
    await load();
    showToast(
      next
        ? `${room.name} placed in Maintenance Mode`
        : `${room.name} returned to normal display`
    );
  }

  async function handleRevokeDevice(dev: DeviceRecord) {
    await revokeDeviceApi(dev.id);
    await load();
    showToast(`Revoked device "${dev.name}" — TV returned to pairing screen`);
  }

  async function handleMaintenance() {
    setRunningMaint(true);
    try {
      const summary = await runMaintenanceApi();
      await load();
      showToast(
        `Maintenance complete — Purged: ${summary.purgedRooms.length}, Checkout refreshes: ${summary.refreshedCheckoutRooms.length}, iCal synced: ${summary.syncedIcalRooms.length}`
      );
    } finally {
      setRunningMaint(false);
    }
  }

  async function handlePair(e: React.FormEvent) {
    e.preventDefault();
    if (!pairCode.trim() || !pairRoomId) return;
    try {
      await claimPairingApi(pairCode.trim(), pairRoomId);
      setPairCode('');
      setPairStatus('Device paired with signed room token! TV is switching to room display...');
      setTimeout(() => setPairStatus(null), 4000);
    } catch (err) {
      setPairStatus(err instanceof Error ? err.message : 'Pairing failed');
    }
  }

  async function handleCreateRoom(e: React.FormEvent) {
    e.preventDefault();
    if (!selectedPropertyId || !newRoomName.trim() || !newRoomNumber.trim()) return;
    await createRoomApi({
      propertyId: selectedPropertyId,
      name: newRoomName.trim(),
      roomNumber: newRoomNumber.trim(),
    });
    setNewRoomName('');
    setNewRoomNumber('');
    setAddingRoom(false);
    await load();
    showToast('Room added');
  }

  async function handleCreateProperty(e: React.FormEvent) {
    e.preventDefault();
    if (!newPropName.trim()) return;
    const created = await createPropertyApi({
      name: newPropName.trim(),
      subtitle: newPropType === 'hotel' ? 'BOUTIQUE HOTEL' : 'SERVICED APARTMENTS',
      locationLabel: newPropCity.trim() || 'Lagos State',
      type: newPropType,
      wifiSsid: `${newPropName.trim().replace(/\s+/g, '_')}_Guest`,
      wifiPassword: 'welcome2026',
      whatsappContact: '+234 800 000 0000',
    });
    setNewPropName('');
    setAddingProp(false);
    await load();
    setSelectedPropertyId(created.id);
    showToast(`Created property "${created.name}"`);
  }

  async function handleArchiveProperty(prop: Property) {
    if (!window.confirm(`Archive "${prop.name}"? All of its TVs will be unpaired and the property becomes read-only.`)) return;
    try {
      await archivePropertyApi(prop.id);
      await load();
      showToast(`Archived "${prop.name}" — its displays were unpaired`);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Archive failed');
    }
  }

  async function handleRestoreProperty(prop: Property) {
    try {
      await restorePropertyApi(prop.id);
      await load();
      showToast(`Restored "${prop.name}" — pair its displays again`);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Restore failed');
    }
  }

  async function handleDeleteProperty(e: React.FormEvent, prop: Property) {
    e.preventDefault();
    try {
      const res = await deletePropertyApi(prop.id, deleteConfirmName);
      setDeletingProp(false);
      setDeleteConfirmName('');
      setSelectedPropertyId('');
      await load();
      showToast(`Permanently deleted "${prop.name}" (${res.deletedRooms} room(s))`);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Delete failed');
    }
  }

  if (!state) {
    return (
      <div className="flex h-screen items-center justify-center bg-neutral-950 text-white">
        <RefreshCw className="h-6 w-6 animate-spin text-amber-400" />
      </div>
    );
  }

  const activeProperty = state.properties.find((p) => p.id === selectedPropertyId);
  const propertyRooms = state.rooms.filter((r) => r.propertyId === selectedPropertyId);
  // REQ-023: archived properties are read-only for everyone.
  const canEditActiveProperty = canManageProperty && !activeProperty?.archivedAt;
  const archivedPropertyIds = new Set(state.properties.filter((p) => p.archivedAt).map((p) => p.id));
  // TVs can only be paired into rooms of active properties.
  const pairableRooms = state.rooms.filter((r) => !archivedPropertyIds.has(r.propertyId));
  const onlineTotal = state.rooms.filter((r) => r.online).length;
  const analytics = state.analytics;
  const pendingReqs = analytics?.pendingRequests ?? 0;

  return (
    <div className="min-h-screen bg-neutral-950 text-white">
      {/* Top Navbar */}
      <header className="sticky top-0 z-30 border-b border-white/10 bg-neutral-950/90 backdrop-blur-xl">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-4 px-6 py-4">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-gradient-to-br from-amber-400 to-rose-500 text-neutral-950 shadow-lg">
              <Tv className="h-5 w-5" />
            </div>
            <div>
              <h1 className="text-lg font-bold tracking-tight">Smart Hotel TV Cloud</h1>
              <p className="text-xs text-white/55">
                Hotels & Short-lets · Smart TVs & Mini PCs · Concierge + PMS/iCal
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <span className="inline-flex items-center gap-2 rounded-full border border-white/10 bg-white/[0.04] px-3 py-1.5 text-xs text-white/80">
              <span className="h-2 w-2 rounded-full bg-emerald-400" />
              {onlineTotal} / {state.rooms.length} TVs Live
            </span>
            <Link
              to="/pair"
              target="_blank"
              className="inline-flex items-center gap-1.5 rounded-xl border border-white/15 bg-white/[0.05] px-3 py-2 text-xs font-medium text-white hover:bg-white/10"
            >
              <Monitor className="h-3.5 w-3.5 text-amber-300" />
              TV Pairing Screen
            </Link>
            <div className="flex items-center gap-2 rounded-xl border border-white/10 bg-white/[0.04] px-3 py-1.5 text-xs">
              <ShieldCheck className="h-3.5 w-3.5 text-amber-300" />
              <span className="font-medium text-white/90">{user.name}</span>
              <span className="rounded bg-white/10 px-1.5 py-0.5 text-[10px] uppercase text-white/60">
                {user.role.replace('_', ' ')}
              </span>
            </div>
            <button
              onClick={handleLogout}
              title="Sign Out"
              className="rounded-xl border border-white/15 p-2 text-white/70 hover:bg-white/10 hover:text-white"
            >
              <LogOut className="h-4 w-4" />
            </button>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-7xl px-6 py-7">
        {toast && (
          <div className="mb-6 rounded-xl border border-emerald-400/30 bg-emerald-500/15 px-4 py-3 text-sm text-emerald-200">
            {toast}
          </div>
        )}

        {/* Live Analytics KPI Strip */}
        {analytics && (
          <div className="mb-6 grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
            <div className="rounded-2xl border border-white/10 bg-white/[0.03] px-4 py-3">
              <p className="text-[11px] uppercase tracking-wider text-white/50">Active TVs</p>
              <p className="mt-1 text-2xl font-bold text-white">
                {onlineTotal}{' '}
                <span className="text-sm font-normal text-white/45">/ {state.rooms.length}</span>
              </p>
            </div>
            <div className="rounded-2xl border border-white/10 bg-white/[0.03] px-4 py-3">
              <p className="text-[11px] uppercase tracking-wider text-white/50">Pending Requests</p>
              <p className="mt-1 text-2xl font-bold text-amber-300">{analytics.pendingRequests}</p>
            </div>
            <div className="rounded-2xl border border-white/10 bg-white/[0.03] px-4 py-3">
              <p className="text-[11px] uppercase tracking-wider text-white/50">Active Occasions</p>
              <p className="mt-1 text-2xl font-bold text-rose-300">{analytics.activeOccasions}</p>
            </div>
            <div className="rounded-2xl border border-white/10 bg-white/[0.03] px-4 py-3">
              <p className="text-[11px] uppercase tracking-wider text-white/50">TV Wakes / Guides</p>
              <p className="mt-1 text-2xl font-bold text-sky-300">
                {analytics.totalWakes + analytics.guideOpens}
              </p>
            </div>
            <div className="rounded-2xl border border-white/10 bg-white/[0.03] px-4 py-3">
              <p className="text-[11px] uppercase tracking-wider text-white/50">Mobile QR Scans</p>
              <p className="mt-1 text-2xl font-bold text-emerald-300">{analytics.conciergeScans}</p>
            </div>
          </div>
        )}

        {/* Primary View Tabs */}
        <div className="mb-6 flex flex-wrap items-center gap-2 border-b border-white/10 pb-3">
          <button
            onClick={() => setActiveTab('rooms')}
            className={`inline-flex items-center gap-2 rounded-xl px-4 py-2 text-sm font-semibold transition ${
              activeTab === 'rooms'
                ? 'bg-white text-neutral-950'
                : 'text-white/65 hover:bg-white/10 hover:text-white'
            }`}
          >
            <Tv className="h-4 w-4" />
            Rooms & Stays
          </button>
          <button
            onClick={() => setActiveTab('reservations')}
            className={`inline-flex items-center gap-2 rounded-xl px-4 py-2 text-sm font-semibold transition ${
              activeTab === 'reservations'
                ? 'bg-white text-neutral-950'
                : 'text-white/65 hover:bg-white/10 hover:text-white'
            }`}
          >
            <CalendarCheck className="h-4 w-4" />
            Guests & Reservations
          </button>
          <button
            onClick={() => setActiveTab('templates')}
            className={`inline-flex items-center gap-2 rounded-xl px-4 py-2 text-sm font-semibold transition ${
              activeTab === 'templates'
                ? 'bg-white text-neutral-950'
                : 'text-white/65 hover:bg-white/10 hover:text-white'
            }`}
          >
            <Layers className="h-4 w-4" />
            Templates & Overrides
          </button>
          <button
            onClick={() => setActiveTab('requests')}
            className={`inline-flex items-center gap-2 rounded-xl px-4 py-2 text-sm font-semibold transition ${
              activeTab === 'requests'
                ? 'bg-white text-neutral-950'
                : 'text-white/65 hover:bg-white/10 hover:text-white'
            }`}
          >
            <BellRing className="h-4 w-4" />
            Guest Requests
            {pendingReqs > 0 && (
              <span className="rounded-full bg-amber-400 px-2 py-0.5 text-[11px] font-bold text-neutral-950">
                {pendingReqs}
              </span>
            )}
          </button>
          <button
            onClick={() => setActiveTab('fleet')}
            className={`inline-flex items-center gap-2 rounded-xl px-4 py-2 text-sm font-semibold transition ${
              activeTab === 'fleet'
                ? 'bg-white text-neutral-950'
                : 'text-white/65 hover:bg-white/10 hover:text-white'
            }`}
          >
            <Activity className="h-4 w-4" />
            Fleet & Activity Log
          </button>
          {canManageProperty && (
            <button
              onClick={() => setActiveTab('staff')}
              className={`inline-flex items-center gap-2 rounded-xl px-4 py-2 text-sm font-semibold transition ${
                activeTab === 'staff'
                  ? 'bg-white text-neutral-950'
                  : 'text-white/65 hover:bg-white/10 hover:text-white'
              }`}
            >
              <Users className="h-4 w-4" />
              Team & Staff
            </button>
          )}
        </div>

        {activeTab === 'reservations' && activeProperty ? (
          <ReservationsPanel
            property={activeProperty}
            rooms={propertyRooms}
            guests={guests}
            reservations={reservations}
            onUpdated={(msg) => {
              load();
              showToast(msg);
            }}
          />
        ) : activeTab === 'templates' && activeProperty ? (
          <div className="space-y-6">
            <TemplatesPanel
              property={activeProperty}
              rooms={propertyRooms}
              templates={templates}
              overrides={overrides}
              canEdit={canEditActiveProperty}
              onUpdated={(msg) => {
                load();
                showToast(msg);
              }}
            />
            <SchedulesPanel
              key={activeProperty.id}
              property={activeProperty}
              rooms={propertyRooms}
              canEdit={canEditActiveProperty}
              onUpdated={(msg) => {
                load();
                showToast(msg);
              }}
            />
          </div>
        ) : activeTab === 'requests' ? (
          <ConciergeRequestsPanel
            requests={requests}
            rooms={state.rooms}
            onUpdated={(msg) => {
              load();
              showToast(msg);
            }}
          />
        ) : activeTab === 'staff' && canManageProperty ? (
          <StaffManagementPanel
            currentUser={user}
            users={staffUsers}
            properties={state.properties}
            onUpdated={(msg) => {
              load();
              showToast(msg);
            }}
          />
        ) : activeTab === 'fleet' ? (
          <div className="space-y-6">
            <div className="flex flex-wrap items-center justify-between gap-4">
              <div>
                <h2 className="text-xl font-bold">Smart TV & Mini PC Fleet</h2>
                <p className="text-xs text-white/60">
                  Real-time device heartbeats, remote reload, and scheduled guest PII purge
                </p>
              </div>
              {canManageProperty && (
                <button
                  onClick={handleMaintenance}
                  disabled={runningMaint}
                  className="inline-flex items-center gap-2 rounded-xl bg-amber-400 px-4 py-2.5 text-xs font-semibold text-neutral-950 hover:bg-amber-300 disabled:opacity-50"
                >
                  <RefreshCw className={`h-3.5 w-3.5 ${runningMaint ? 'animate-spin' : ''}`} />
                  {runningMaint ? 'Running...' : 'Run Auto-Purge & iCal Sync Now'}
                </button>
              )}
            </div>

            <div className="overflow-hidden rounded-2xl border border-white/12 bg-white/[0.03]">
              <table className="w-full text-left text-sm">
                <thead className="border-b border-white/10 bg-white/[0.03] text-xs uppercase text-white/55">
                  <tr>
                    <th className="px-4 py-3">Room</th>
                    <th className="px-4 py-3">Status</th>
                    <th className="px-4 py-3">Platform</th>
                    <th className="px-4 py-3">Last Seen</th>
                    <th className="px-4 py-3 text-right">Remote Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/8">
                  {state.rooms.map((r) => (
                    <tr key={r.id} className="hover:bg-white/[0.02]">
                      <td className="px-4 py-3 font-medium">
                        {r.name}{' '}
                        <span className="text-xs text-white/45">(Room {r.roomNumber})</span>
                      </td>
                      <td className="px-4 py-3">
                        {r.online ? (
                          <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-emerald-400">
                            <Wifi className="h-3.5 w-3.5" /> Online ({r.connectedDisplays})
                          </span>
                        ) : r.deviceInfo?.status === 'offline' ? (
                          <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-amber-300">
                            <WifiOff className="h-3.5 w-3.5" /> Offline
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1.5 text-xs text-white/45">
                            <WifiOff className="h-3.5 w-3.5" /> Standby
                          </span>
                        )}
                      </td>
                      <td className="px-4 py-3 text-xs uppercase text-white/70">
                        {r.deviceInfo?.platform || 'unpaired'}
                      </td>
                      <td className="px-4 py-3 text-xs text-white/55">
                        {r.deviceInfo?.lastSeenAt
                          ? new Date(r.deviceInfo.lastSeenAt).toLocaleString()
                          : 'Never'}
                      </td>
                      <td className="px-4 py-3 text-right">
                        <div className="inline-flex gap-2">
                          <button
                            onClick={() => handleWake(r)}
                            className="inline-flex items-center gap-1 rounded-lg border border-white/15 bg-white/5 px-2.5 py-1.5 text-xs hover:bg-white/15"
                          >
                            <KeyRound className="h-3 w-3 text-amber-300" /> Wake
                          </button>
                          <button
                            onClick={() => handleRemoteReload(r)}
                            className="inline-flex items-center gap-1 rounded-lg border border-white/15 bg-white/5 px-2.5 py-1.5 text-xs hover:bg-white/15"
                          >
                            <RotateCw className="h-3 w-3 text-sky-300" /> Reload
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {/* Paired Devices & Session Revocation */}
            <div>
              <h3 className="mb-3 text-base font-bold">Paired Device Sessions</h3>
              <div className="overflow-hidden rounded-2xl border border-white/12 bg-white/[0.03]">
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-white/10 bg-white/[0.03] uppercase text-white/50">
                    <tr>
                      <th className="px-4 py-2.5">Device</th>
                      <th className="px-4 py-2.5">Platform</th>
                      <th className="px-4 py-2.5">Status</th>
                      <th className="px-4 py-2.5">Last Heartbeat</th>
                      <th className="px-4 py-2.5 text-right">Session Security</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-white/8">
                    {devices.length === 0 ? (
                      <tr>
                        <td colSpan={5} className="px-4 py-5 text-center text-white/45">
                          No paired device sessions yet. Use /pair to register a Smart TV or Mini PC.
                        </td>
                      </tr>
                    ) : (
                      devices.map((dev) => (
                        <tr key={dev.id}>
                          <td className="px-4 py-2.5 font-medium text-white">{dev.name}</td>
                          <td className="px-4 py-2.5 uppercase text-white/65">{dev.platform}</td>
                          <td className="px-4 py-2.5">
                            <span
                              data-testid={`device-status-${dev.id}`}
                              className={`rounded-full px-2 py-0.5 text-[10px] font-bold uppercase ${
                                dev.status === 'revoked'
                                  ? 'bg-rose-500/20 text-rose-200'
                                  : dev.status === 'offline'
                                    ? 'bg-amber-500/20 text-amber-200'
                                    : dev.status === 'maintenance'
                                      ? 'bg-sky-500/20 text-sky-200'
                                      : 'bg-emerald-500/20 text-emerald-200'
                              }`}
                            >
                              {dev.status}
                            </span>
                          </td>
                          <td className="px-4 py-2.5 text-white/55">
                            {dev.lastHeartbeatAt ? new Date(dev.lastHeartbeatAt).toLocaleString() : 'Never'}
                          </td>
                          <td className="px-4 py-2.5 text-right">
                            {canManageProperty && dev.status !== 'revoked' ? (
                              <button
                                onClick={() => handleRevokeDevice(dev)}
                                className="inline-flex items-center gap-1 rounded-lg border border-rose-500/40 bg-rose-500/15 px-2.5 py-1 text-xs font-semibold text-rose-200 hover:bg-rose-500/25"
                              >
                                <Ban className="h-3 w-3" /> Revoke Token
                              </button>
                            ) : (
                              <span className="text-white/40">—</span>
                            )}
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </div>

            <div>
              <h3 className="mb-3 text-base font-bold">Recent Audit & Sync Log</h3>
              <div className="overflow-hidden rounded-2xl border border-white/12 bg-white/[0.03]">
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-white/10 bg-white/[0.03] uppercase text-white/50">
                    <tr>
                      <th className="px-4 py-2.5">Time</th>
                      <th className="px-4 py-2.5">Actor</th>
                      <th className="px-4 py-2.5">Action</th>
                      <th className="px-4 py-2.5">Details</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-white/8">
                    {auditLogs.length === 0 ? (
                      <tr>
                        <td colSpan={4} className="px-4 py-6 text-center text-white/45">
                          No activity recorded yet.
                        </td>
                      </tr>
                    ) : (
                      auditLogs.map((log) => (
                        <tr key={log.id} data-testid="audit-row" data-action={log.action} data-property={log.propertyId ?? ''}>
                          <td className="px-4 py-2.5 text-white/55" title={log.timestamp}>
                            {new Date(log.timestamp).toLocaleString([], { dateStyle: 'short', timeStyle: 'short' })}
                          </td>
                          <td className="px-4 py-2.5 font-mono text-white/80">{log.actor}</td>
                          <td className="px-4 py-2.5 font-semibold text-amber-300">{log.action}</td>
                          <td className="px-4 py-2.5 text-white/75">{log.details || '—'}</td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        ) : (
          <>
            {/* Property Tabs */}
            <div className="flex flex-wrap items-center justify-between gap-4">
              <div className="flex flex-wrap items-center gap-2">
                {state.properties.map((prop) => {
                  const selected = prop.id === selectedPropertyId;
                  return (
                    <button
                      key={prop.id}
                      onClick={() => setSelectedPropertyId(prop.id)}
                      className={`inline-flex items-center gap-2 rounded-xl border px-4 py-2.5 text-sm font-medium transition ${
                        selected
                          ? 'border-amber-400/60 bg-amber-400/15 text-white'
                          : 'border-white/10 bg-white/[0.03] text-white/70 hover:bg-white/[0.08]'
                      }`}
                    >
                      {prop.type === 'hotel' ? (
                        <Building2 className="h-4 w-4 text-sky-300" />
                      ) : (
                        <Home className="h-4 w-4 text-rose-300" />
                      )}
                      <span>{prop.name}</span>
                      <span className="rounded-md bg-white/10 px-1.5 py-0.5 text-[10px] uppercase tracking-wider text-white/70">
                        {prop.type}
                      </span>
                      {prop.archivedAt && (
                        <span
                          data-testid={`property-archived-badge-${prop.id}`}
                          className="rounded-md bg-neutral-500/30 px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wider text-neutral-200"
                        >
                          Archived
                        </span>
                      )}
                    </button>
                  );
                })}

                {isSuperAdmin && (
                  <button
                    onClick={() => setAddingProp((v) => !v)}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-dashed border-white/20 px-3.5 py-2.5 text-xs font-medium text-white/70 hover:border-white/40 hover:text-white"
                  >
                    <Plus className="h-3.5 w-3.5" /> Add Property
                  </button>
                )}
              </div>

              {activeProperty && canEditActiveProperty && (
                <div className="flex items-center gap-2">
                  <button
                    onClick={() => setAddingRoom((v) => !v)}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-white/15 bg-white/[0.05] px-3.5 py-2 text-xs font-semibold text-white hover:bg-white/10"
                  >
                    <Plus className="h-3.5 w-3.5" /> Add Room
                  </button>
                  <button
                    onClick={() => setSettingsOpen(true)}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-white/15 bg-white/[0.05] px-3.5 py-2 text-xs font-semibold text-white hover:bg-white/10"
                  >
                    <Settings className="h-3.5 w-3.5 text-amber-300" /> Property Settings
                  </button>
                  {isSuperAdmin && (
                    <button
                      data-testid="property-archive"
                      onClick={() => handleArchiveProperty(activeProperty)}
                      className="inline-flex items-center gap-1.5 rounded-xl border border-white/15 bg-white/[0.05] px-3.5 py-2 text-xs font-semibold text-white/80 hover:bg-white/10"
                    >
                      <Archive className="h-3.5 w-3.5 text-neutral-300" /> Archive
                    </button>
                  )}
                </div>
              )}
            </div>

            {activeProperty?.archivedAt && (
              <div
                data-testid="property-archived-banner"
                className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-neutral-400/30 bg-neutral-500/10 p-4"
              >
                <div className="text-sm text-white/80">
                  <p className="font-semibold text-white">This property is archived and read-only.</p>
                  <p className="mt-0.5 text-xs text-white/60">
                    Archived {new Date(activeProperty.archivedAt).toLocaleString()}
                    {activeProperty.archivedBy ? ` by ${activeProperty.archivedBy}` : ''}. Its displays were unpaired.
                  </p>
                </div>
                {isSuperAdmin && (
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      data-testid="property-restore"
                      onClick={() => handleRestoreProperty(activeProperty)}
                      className="inline-flex items-center gap-1.5 rounded-xl border border-emerald-400/40 bg-emerald-500/15 px-3.5 py-2 text-xs font-semibold text-emerald-100 hover:bg-emerald-500/25"
                    >
                      <ArchiveRestore className="h-3.5 w-3.5" /> Restore
                    </button>
                    <button
                      data-testid="property-delete-open"
                      onClick={() => {
                        setDeletingProp((v) => !v);
                        setDeleteConfirmName('');
                      }}
                      className="inline-flex items-center gap-1.5 rounded-xl border border-rose-400/40 bg-rose-500/15 px-3.5 py-2 text-xs font-semibold text-rose-100 hover:bg-rose-500/25"
                    >
                      <Trash2 className="h-3.5 w-3.5" /> Delete permanently
                    </button>
                  </div>
                )}
                {isSuperAdmin && deletingProp && (
                  <form
                    data-testid="property-delete-form"
                    onSubmit={(e) => handleDeleteProperty(e, activeProperty)}
                    className="flex w-full flex-wrap items-end gap-3 border-t border-white/10 pt-3"
                  >
                    <div className="min-w-[260px] flex-1">
                      <label className="block text-xs text-rose-200/90">
                        Deletes all rooms, guests, reservations, photos and devices of this property. Type{' '}
                        <strong>{activeProperty.name}</strong> to confirm.
                      </label>
                      <input
                        data-testid="property-delete-confirm"
                        value={deleteConfirmName}
                        onChange={(e) => setDeleteConfirmName(e.target.value)}
                        className="mt-1 w-full rounded-xl border border-white/15 bg-black/50 px-3 py-2 text-sm"
                      />
                    </div>
                    <button
                      type="submit"
                      data-testid="property-delete-submit"
                      disabled={deleteConfirmName.trim() !== activeProperty.name.trim()}
                      className="rounded-xl bg-rose-600 px-4 py-2 text-xs font-semibold text-white disabled:opacity-40"
                    >
                      Delete permanently
                    </button>
                  </form>
                )}
              </div>
            )}

            {addingProp && (
              <form
                onSubmit={handleCreateProperty}
                className="mt-4 flex flex-wrap items-end gap-3 rounded-2xl border border-white/15 bg-white/[0.04] p-4"
              >
                <div>
                  <label className="block text-xs text-white/60">Property Name</label>
                  <input
                    value={newPropName}
                    onChange={(e) => setNewPropName(e.target.value)}
                    placeholder="e.g., Eko Luxury Suites"
                    className="mt-1 rounded-xl border border-white/15 bg-black/50 px-3 py-2 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs text-white/60">Type</label>
                  <select
                    value={newPropType}
                    onChange={(e) => setNewPropType(e.target.value as 'hotel' | 'shortlet')}
                    className="mt-1 rounded-xl border border-white/15 bg-black/50 px-3 py-2 text-sm"
                  >
                    <option value="hotel">Hotel</option>
                    <option value="shortlet">Short-let Apartment</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs text-white/60">Location</label>
                  <input
                    value={newPropCity}
                    onChange={(e) => setNewPropCity(e.target.value)}
                    className="mt-1 rounded-xl border border-white/15 bg-black/50 px-3 py-2 text-sm"
                  />
                </div>
                <button
                  type="submit"
                  className="rounded-xl bg-amber-400 px-4 py-2 text-sm font-semibold text-neutral-950"
                >
                  Create
                </button>
              </form>
            )}

            {addingRoom && (
              <form
                onSubmit={handleCreateRoom}
                className="mt-4 flex flex-wrap items-end gap-3 rounded-2xl border border-white/15 bg-white/[0.04] p-4"
              >
                <div>
                  <label className="block text-xs text-white/60">Room / Unit Name</label>
                  <input
                    value={newRoomName}
                    onChange={(e) => setNewRoomName(e.target.value)}
                    placeholder="e.g., Presidential Suite 501"
                    className="mt-1 rounded-xl border border-white/15 bg-black/50 px-3 py-2 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs text-white/60">Room Number</label>
                  <input
                    value={newRoomNumber}
                    onChange={(e) => setNewRoomNumber(e.target.value)}
                    placeholder="501"
                    className="mt-1 w-28 rounded-xl border border-white/15 bg-black/50 px-3 py-2 text-sm"
                  />
                </div>
                <button
                  type="submit"
                  className="rounded-xl bg-amber-400 px-4 py-2 text-sm font-semibold text-neutral-950"
                >
                  Add Room
                </button>
              </form>
            )}

            {/* Rooms Grid or First-Run Onboarding Empty State */}
            {state.properties.length === 0 ? (
              <div className="mt-6 rounded-2xl border border-amber-400/25 bg-amber-500/[0.05] p-8 text-center">
                <Building2 className="mx-auto h-9 w-9 text-amber-300" />
                <h3 className="mt-3 text-lg font-bold text-white">
                  Welcome! Create your first Hotel or Short-let Property
                </h3>
                <p className="mx-auto mt-1 max-w-md text-xs text-white/65">
                  Production starts clean with zero demo fixtures. Add your property, then add a
                  room to start pairing Smart TVs or Mini PCs.
                </p>
                {isSuperAdmin && (
                  <button
                    onClick={() => setAddingProp(true)}
                    className="mt-4 inline-flex items-center gap-2 rounded-xl bg-amber-400 px-5 py-2.5 text-sm font-semibold text-neutral-950 hover:bg-amber-300"
                  >
                    <Plus className="h-4 w-4" /> Create First Property
                  </button>
                )}
              </div>
            ) : propertyRooms.length === 0 ? (
              <div className="mt-6 rounded-2xl border border-white/15 bg-white/[0.03] p-8 text-center">
                <Tv className="mx-auto h-9 w-9 text-amber-300" />
                <h3 className="mt-3 text-lg font-bold text-white">
                  No rooms yet in {activeProperty?.name}
                </h3>
                <p className="mt-1 text-xs text-white/65">
                  Add your first room so you can check in guests and pair a Smart TV or Mini PC.
                </p>
                {canEditActiveProperty && (
                  <button
                    onClick={() => setAddingRoom(true)}
                    className="mt-4 inline-flex items-center gap-2 rounded-xl bg-amber-400 px-5 py-2.5 text-sm font-semibold text-neutral-950 hover:bg-amber-300"
                  >
                    <Plus className="h-4 w-4" /> Add First Room
                  </button>
                )}
              </div>
            ) : (
            <div className="mt-6 grid grid-cols-1 gap-5 md:grid-cols-2 lg:grid-cols-3">
              {propertyRooms.map((room) => (
                <div
                  key={room.id}
                  className="flex flex-col justify-between rounded-2xl border border-white/12 bg-white/[0.03] p-5 transition hover:border-white/25"
                >
                  <div>
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <div className="flex items-center gap-2">
                          <span className="text-xs font-semibold uppercase tracking-wider text-white/50">
                            Room {room.roomNumber}
                          </span>
                          {room.online ? (
                            <span className="inline-flex items-center gap-1 text-[11px] font-medium text-emerald-400">
                              <Wifi className="h-3 w-3" /> Live ({room.connectedDisplays})
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1 text-[11px] text-white/40">
                              <WifiOff className="h-3 w-3" /> Standby
                            </span>
                          )}
                        </div>
                        <h3 className="mt-1 text-lg font-bold text-white">{room.name}</h3>
                      </div>
                      <ModeBadge mode={room.resolvedMode} />
                    </div>

                    <div className="mt-4 rounded-xl border border-white/10 bg-black/30 p-3.5 text-sm">
                      {room.stay ? (
                        <div className="space-y-1">
                          <div className="flex items-center justify-between gap-2">
                            <p className="font-semibold text-white">
                              Guest: <span className="text-amber-200">{room.stay.guestName}</span>
                            </p>
                            {room.stay.source && (
                              <span className="rounded bg-white/10 px-1.5 py-0.5 text-[10px] uppercase text-white/60">
                                {room.stay.source}
                              </span>
                            )}
                          </div>
                          <p className="text-xs text-white/65">
                            {room.stay.checkIn} → {room.stay.checkOut} · Checkout{' '}
                            {room.stay.checkoutTime}
                          </p>
                          {room.stay.occasion?.enabled && (
                            <p className="pt-1 text-xs font-medium text-amber-300">
                              🎉 {room.stay.occasion.headline}
                            </p>
                          )}
                        </div>
                      ) : (
                        <p className="text-xs text-white/50">
                          Room is currently vacant. Click Stay / Occasion or sync iCal/PMS.
                        </p>
                      )}
                    </div>
                  </div>

                  <div className="mt-5 flex flex-wrap items-center gap-2">
                    {!activeProperty?.archivedAt && (
                      <>
                        <button
                          onClick={() => setEditingRoom(room)}
                          className="flex-1 rounded-xl bg-white px-3 py-2 text-xs font-semibold text-neutral-950 transition hover:bg-amber-200"
                        >
                          Stay / Occasion
                        </button>
                        <button
                          onClick={() => setIntegratingRoom(room)}
                          title="Airbnb iCal & Hotel PMS Sync"
                          className="inline-flex items-center gap-1 rounded-xl border border-white/15 bg-white/[0.06] px-2.5 py-2 text-xs font-medium text-white hover:bg-white/15"
                        >
                          <CalendarSync className="h-3.5 w-3.5 text-sky-300" />
                        </button>
                      </>
                    )}
                    <Link
                      to={
                        room.stay?.guestToken
                          ? `/guest/${room.id}?t=${encodeURIComponent(room.stay.guestToken)}`
                          : `/guest/${room.id}`
                      }
                      target="_blank"
                      title="Open Mobile Guest Concierge Portal"
                      className="inline-flex items-center gap-1 rounded-xl border border-white/15 bg-white/[0.06] px-2.5 py-2 text-xs font-medium text-white hover:bg-white/15"
                    >
                      <Smartphone className="h-3.5 w-3.5 text-emerald-300" />
                    </Link>
                    {canEditActiveProperty && (
                      <button
                        onClick={() => handleToggleMaintenance(room)}
                        title={
                          room.status === 'maintenance'
                            ? 'Exit Maintenance Mode'
                            : 'Put Room TV in Maintenance Mode'
                        }
                        className={`inline-flex items-center gap-1 rounded-xl border px-2.5 py-2 text-xs font-medium ${
                          room.status === 'maintenance'
                            ? 'border-rose-400/50 bg-rose-500/20 text-rose-200'
                            : 'border-white/15 bg-white/[0.06] text-white hover:bg-white/15'
                        }`}
                      >
                        <Wrench className="h-3.5 w-3.5" />
                      </button>
                    )}
                    <button
                      onClick={() => handleWake(room)}
                      title="Wake display: shows the welcome notice on an open TV page (does not power on the TV)"
                      className="inline-flex items-center gap-1 rounded-xl border border-white/15 bg-white/[0.06] px-2.5 py-2 text-xs font-medium text-white hover:bg-white/15"
                    >
                      <KeyRound className="h-3.5 w-3.5 text-amber-300" />
                    </button>
                    <button
                      onClick={() => setPreviewingRoom(room)}
                      title="Embedded 16:9 Live TV Preview"
                      className="inline-flex items-center gap-1 rounded-xl border border-white/15 bg-white/[0.06] px-2.5 py-2 text-xs font-medium text-white hover:bg-white/15"
                    >
                      <Eye className="h-3.5 w-3.5 text-amber-300" />
                    </button>
                    <Link
                      to={`/tv/${room.id}?wake=1`}
                      target="_blank"
                      className="inline-flex items-center gap-1 rounded-xl border border-amber-400/35 bg-amber-400/15 px-3 py-2 text-xs font-semibold text-amber-200 hover:bg-amber-400/25"
                    >
                      <span>TV</span>
                      <ExternalLink className="h-3.5 w-3.5" />
                    </Link>
                  </div>
                </div>
              ))}
            </div>
            )}

            {/* Pair New Smart TV / Mini PC Bar */}
            <section className="mt-10 rounded-2xl border border-white/12 bg-gradient-to-r from-white/[0.04] to-amber-500/[0.05] p-6">
              <div className="flex flex-col justify-between gap-5 lg:flex-row lg:items-center">
                <div>
                  <div className="flex items-center gap-2 text-amber-300">
                    <Link2 className="h-4 w-4" />
                    <span className="text-xs font-semibold uppercase tracking-wider">
                      Zero-Touch Provisioning
                    </span>
                  </div>
                  <h2 className="mt-1 text-lg font-bold">Pair a Smart TV or Mini PC</h2>
                  <p className="mt-1 text-xs text-white/65">
                    Point any Smart TV app or Mini PC kiosk to{' '}
                    <code className="text-amber-200">/pair</code>, then enter the 6-character code
                    below to issue a signed room token.
                  </p>
                </div>

                <form onSubmit={handlePair} className="flex flex-wrap items-center gap-2.5">
                  <input
                    value={pairCode}
                    onChange={(e) => setPairCode(e.target.value.toUpperCase())}
                    placeholder="A7K-92P"
                    className="w-36 rounded-xl border border-white/20 bg-black/50 px-3.5 py-2.5 font-mono text-sm uppercase tracking-widest text-amber-200 outline-none focus:border-amber-400"
                  />
                  <select
                    value={pairRoomId}
                    onChange={(e) => setPairRoomId(e.target.value)}
                    disabled={pairableRooms.length === 0}
                    className="rounded-xl border border-white/20 bg-black/50 px-3.5 py-2.5 text-sm text-white outline-none focus:border-amber-400 disabled:opacity-50"
                  >
                    {pairableRooms.length === 0 ? (
                      <option value="">Add a property &amp; room above first</option>
                    ) : (
                      pairableRooms.map((r) => (
                        <option key={r.id} value={r.id}>
                          {r.name} (Room {r.roomNumber})
                        </option>
                      ))
                    )}
                  </select>
                  <button
                    type="submit"
                    disabled={state.rooms.length === 0 || !pairCode.trim()}
                    className="rounded-xl bg-amber-400 px-5 py-2.5 text-sm font-semibold text-neutral-950 hover:bg-amber-300 disabled:opacity-40"
                  >
                    Pair Device
                  </button>
                </form>
              </div>
              {pairStatus && (
                <p className="mt-3 text-xs font-medium text-amber-200">{pairStatus}</p>
              )}
            </section>
          </>
        )}
      </main>

      {editingRoom && activeProperty && (
        <RoomEditorModal
          room={editingRoom}
          defaultCheckoutTime={activeProperty.defaultCheckoutTime}
          timeZone={activeProperty.timezone}
          canManageRoom={canEditActiveProperty}
          onClose={() => setEditingRoom(null)}
          onSaved={() => {
            load();
            showToast(`Updated ${editingRoom.name} and pushed live to TV`);
          }}
        />
      )}

      {integratingRoom && (
        <IntegrationsModal
          room={integratingRoom}
          pmsSecretInfo={state.integrationSecrets?.[integratingRoom.propertyId] ?? null}
          canEdit={canEditActiveProperty}
          onClose={() => setIntegratingRoom(null)}
          onUpdated={(msg) => {
            load();
            showToast(msg);
          }}
        />
      )}

      {previewingRoom && (
        <TvPreviewModal room={previewingRoom} onClose={() => setPreviewingRoom(null)} />
      )}

      {settingsOpen && activeProperty && (
        <PropertySettingsModal
          property={activeProperty}
          onClose={() => setSettingsOpen(false)}
          onSaved={() => {
            load();
            showToast(`Updated branding & TV content for ${activeProperty.name}`);
          }}
        />
      )}
    </div>
  );
}
