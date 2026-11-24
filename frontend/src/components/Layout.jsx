import React from 'react';
import { Outlet, NavLink, useNavigate } from 'react-router-dom';
import {
  LayoutDashboard,
  UserPlus,
  Users,
  ShieldCheck,
  UserCog,
  ClipboardList,
  FilePenLine,
  History,
  BookOpen,
  FileSpreadsheet,
  ClipboardCheck,
  Award,
  FileSearch,
  ListFilter,
  CheckCircle2,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useWeb3 } from '../context/Web3Context';
import NotificationsPopover from './NotificationsPopover';

const NAV_ITEMS = {
  admin: [
    { to: '/admin', label: 'Overview', icon: LayoutDashboard, end: true },
    { to: '/admin/register-faculty', label: 'Register Faculty', icon: UserPlus },
    { to: '/admin/register-students', label: 'Register Students', icon: Users },
    { to: '/admin/register-examiners', label: 'Register Examiners', icon: ShieldCheck },
    { to: '/admin/manage-users', label: 'Manage Users', icon: UserCog },
    { to: '/admin/revaluations', label: 'Revaluations', icon: ClipboardList },
    { to: '/admin/corrections', label: 'Corrections', icon: FilePenLine },
    { to: '/admin/audit', label: 'Audit Trail', icon: History },
  ],
  faculty: [
    { to: '/faculty', label: 'My Classes', icon: BookOpen, end: true },
    { to: '/faculty/enter-results', label: 'Enter Results', icon: FileSpreadsheet },
    { to: '/faculty/revaluations', label: 'Revaluation Reviews', icon: ClipboardCheck },
    { to: '/faculty/corrections', label: 'Corrections', icon: FilePenLine },
    { to: '/faculty/audit', label: 'Audit Trail', icon: History },
  ],
  student: [
    { to: '/student', label: 'My Result', icon: Award, end: true },
    { to: '/student/history', label: 'Result History', icon: History },
    { to: '/student/revaluation', label: 'Revaluation', icon: FileSearch },
  ],
  examiner: [
    { to: '/examiner', label: 'Overview', icon: LayoutDashboard, end: true },
    { to: '/examiner/queue', label: 'Queues', icon: ListFilter },
    { to: '/examiner/audit', label: 'Audit Trail', icon: History },
  ],
};

function shortenAddress(addr) {
  if (!addr) return '';
  return addr.slice(0, 6) + '...' + addr.slice(-4);
}

function getNetworkName(chainId) {
  if (chainId === 31337) return 'Hardhat Local';
  if (chainId === 11155111) return 'Sepolia';
  if (chainId === 1) return 'Mainnet';
  return 'Unknown';
}

export default function Layout({ role }) {
  const { user, logout } = useAuth();
  const { account, chainId, wrongNetwork, switchNetwork } = useWeb3();
  const navigate = useNavigate();
  const items = NAV_ITEMS[role] || [];

  const handleLogout = () => {
    logout();
    navigate('/login');
  };

  return (
    <div className="app-shell">
      <div className="app-container">
        <header className="topbar-pill">
          <span className="topbar__title">Exam Result Registry</span>
          <div className="topbar__actions">
            <span className="topbar__chip topbar__chip--network">{getNetworkName(chainId)}</span>
            <span className="topbar__chip topbar__chip--role">{role?.toUpperCase()}</span>
            <span className="topbar__chip topbar__chip--wallet" title={account}>
              {shortenAddress(account)}
            </span>
            <NotificationsPopover />
            <button
              type="button"
              className="topbar__btn topbar__btn--logout"
              onClick={handleLogout}
              aria-label="Logout"
            >
              Logout
            </button>
          </div>
        </header>

        {wrongNetwork && (
          <div className="network-banner" role="alert">
            <span>You are connected to the wrong network. Please switch to Hardhat Local (Chain ID 31337).</span>
            <button className="btn btn--small btn--primary" onClick={switchNetwork}>
              Switch Network
            </button>
          </div>
        )}

        <div className="app-body">
          <nav className="left-rail" aria-label="Role Navigation">
            {items.map((item) => {
              const Icon = item.icon;
              return (
                <NavLink
                  key={item.to}
                  to={item.to}
                  end={item.end}
                  aria-label={item.label}
                  className={({ isActive }) =>
                    `rail__btn ${isActive ? 'rail__btn--active' : ''}`
                  }
                >
                  <Icon size={20} strokeWidth={2} />
                  <span className="rail__tooltip">{item.label}</span>
                </NavLink>
              );
            })}
            <a
              href="/verify"
              className="rail__btn"
              target="_blank"
              rel="noopener noreferrer"
              aria-label="Verify Result"
            >
              <CheckCircle2 size={20} strokeWidth={2} />
              <span className="rail__tooltip">Verify Result</span>
            </a>
          </nav>

          <main className="main-content">
            <Outlet />
          </main>
        </div>
      </div>
    </div>
  );
}
