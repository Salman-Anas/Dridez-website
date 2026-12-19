import React from 'react';
import { NavLink, useNavigate } from 'react-router-dom';
import {
  LayoutDashboard, Users, Car, CreditCard, Navigation,
  LogOut, CheckSquare, LifeBuoy, Wallet, X, MessagesSquare, MapPinned, UserCog, Handshake, Gift,
} from 'lucide-react';
import { logoutAdmin } from '../utils/auth';
import { useAdminAuth, useCan } from '../utils/adminAuthContext';
import type { Area } from '../utils/employeeSchema';

/** `area`: shown to employees who have it. `adminOnly`: never shown to employees. */
const LINKS: { to: string; label: string; Icon: typeof Users; end?: boolean; area?: Area; adminOnly?: boolean }[] = [
  { to: '/', label: 'Dashboard', Icon: LayoutDashboard, end: true },
  { to: '/rides', label: 'Rides', Icon: Navigation, area: 'rides' },
  { to: '/drivers', label: 'Drivers', Icon: Car, area: 'drivers' },
  { to: '/users', label: 'Users', Icon: Users, area: 'users' },
  { to: '/referrals', label: 'Referrals', Icon: Gift, area: 'users' },
  { to: '/payments', label: 'Payments', Icon: CreditCard, area: 'payments' },
  { to: '/fares', label: 'District Fares', Icon: MapPinned, area: 'fares' },
  { to: '/driver-accounts', label: 'Driver Accounts', Icon: Wallet, area: 'payments' },
  { to: '/support-chat', label: 'Support Chat', Icon: MessagesSquare, area: 'chats' },
  { to: '/tickets', label: 'Support Tickets', Icon: LifeBuoy, area: 'tickets' },
  { to: '/tasks', label: 'Tasks', Icon: CheckSquare, adminOnly: true },
  { to: '/employees', label: 'Employees', Icon: UserCog, adminOnly: true },
  { to: '/agents', label: 'Agents', Icon: Handshake, adminOnly: true },
];

interface Props {
  /** On a phone the sidebar is a drawer; this says whether it's showing. */
  open: boolean;
  onClose: () => void;
}

export const Sidebar: React.FC<Props> = ({ open, onClose }) => {
  const navigate = useNavigate();
  const { adminEmail, status, employee } = useAdminAuth();
  const can = useCan();
  const isAdmin = status === 'admin';
  const links = LINKS.filter(l => (l.adminOnly ? isAdmin : !l.area || can(l.area)));

  const handleLogout = async () => {
    await logoutAdmin();
    navigate('/login', { replace: true });
  };

  const linkClass = ({ isActive }: { isActive: boolean }) => `nav-item ${isActive ? 'active' : ''}`;

  return (
    <aside className={`sidebar ${open ? 'open' : ''}`} id="portal-nav" aria-label="Portal navigation">
      <div className="sidebar-brand">
        <img src="/dridez-icon.png" alt="" width={32} height={32} />
        <div>
          <strong>Dridez</strong>
          <span>{isAdmin ? 'Admin portal' : 'Staff portal'}</span>
        </div>
        <button className="sidebar-close" onClick={onClose} aria-label="Close menu">
          <X size={16} />
        </button>
      </div>

      <nav onClick={e => { if ((e.target as HTMLElement).closest('a')) onClose(); }}>
        {links.map(({ to, label, Icon, end }) => (
          <NavLink key={to} to={to} end={end} className={linkClass}>
            <Icon size={16} />
            {label}
          </NavLink>
        ))}

        <div className="sidebar-spacer" />

        {adminEmail && (
          <div className="sidebar-admin" title={adminEmail}>
            Signed in as {isAdmin ? 'admin' : 'employee'}
            <span className="sidebar-admin-email">{employee?.name || adminEmail}</span>
          </div>
        )}

        <button
          onClick={() => { void handleLogout(); }}
          className="nav-item nav-logout"
          title="Sign out of Firebase on this device"
        >
          <LogOut size={16} />
          Log out
        </button>
      </nav>
    </aside>
  );
};
