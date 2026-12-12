import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { AdminDashboard } from './components/admin/AdminDashboard';
import { GuestConciergePage } from './components/guest/GuestConciergePage';
import { PairingScreen } from './components/tv/PairingScreen';
import { TvDisplay } from './components/tv/TvDisplay';

export function App() {
  return (
    <BrowserRouter>
      <Routes>
        <Route path="/" element={<Navigate to="/admin" replace />} />
        <Route path="/admin" element={<AdminDashboard />} />
        <Route path="/tv/:roomId" element={<TvDisplay />} />
        <Route path="/guest/:roomId" element={<GuestConciergePage />} />
        <Route path="/pair" element={<PairingScreen />} />
        <Route path="*" element={<Navigate to="/admin" replace />} />
      </Routes>
    </BrowserRouter>
  );
}
