import React from 'react';
import { Outlet, NavLink, useNavigate } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import { useWeb3 } from '../context/Web3Context';
import NotificationsPopover from './NotificationsPopover';

const NAV_ITEMS = {
  admin: [
    { to: '/admin', label: 'Overview', end: true },
    { to: '/admin/register-faculty', label: 'Register Faculty' },
    { to: '/admin/register-students', label: 'Register Students' },
    { to: '/admin/register-examiners', label: 'Register Examiners' },
    { to: '/admin/manage-users', label: 'Manage Users' },
    { to: '/admin/revaluations', label: 'Revaluations' },
    { to: '/admin/corrections', label: 'Corrections' },
    { to: '/admin/audit', label: 'Audit Trail' },
  ],
  faculty: [
    { to: '/faculty', label: 'My Classes', end: true },
    { to: '/faculty/enter-results', label: 'Enter Results' },
    { to: '/faculty/revaluations', label: 'Revaluation Reviews' },
    { to: '/faculty/corrections', label: 'Corrections' },
    { to: '/faculty/audit', label: 'Audit Trail' },
  ],
  student: [
    { to: '/student', label: 'My Result', end: true },
    { to: '/student/history', label: 'Result History' },
    { to: '/student/revaluation', label: 'Revaluation' },
  ],
  examiner: [
    { to: '/examiner', label: 'Overview', end: true },
    { to: '/examiner/queue', label: 'Queues' },
    { to: '/examiner/audit', label: 'Audit Trail' },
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
    <>
      {wrongNetwork && (
        <div className="network-banner">
          <span>You are connected to the wrong network. Please switch to Hardhat Local (Chain ID 31337).</span>
          <button className="btn btn--small" onClick={switchNetwork}>Switch Network</button>
        </div>
      )}
      <header className="topbar">
        <span className="topbar__title">Exam Result Registry</span>
        <div className="topbar__info" style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
          <NotificationsPopover />
          <span className="topbar__badge">{getNetworkName(chainId)}</span>
          <span className="topbar__badge">{role?.toUpperCase()}</span>
          <span className="topbar__wallet" title={account}>{shortenAddress(account)}</span>
          <button
            className="btn btn--small"
            onClick={handleLogout}
            style={{ background: 'rgba(255,255,255,0.15)', color: '#fff', border: '1px solid rgba(255,255,255,0.3)' }}
          >
            Logout
          </button>
        </div>
      </header>
      <div className="layout">
        <nav className="sidebar">
          {items.map((item) => (
            <NavLink
              key={item.to}
              to={item.to}
              end={item.end}
              className={({ isActive }) =>
                `sidebar__link ${isActive ? 'sidebar__link--active' : ''}`
              }
            >
              {item.label}
            </NavLink>
          ))}
          <a href="/verify" className="sidebar__link" target="_blank" rel="noopener noreferrer">
            Verify Result
          </a>
        </nav>
        <main className="main">
          <Outlet />
        </main>
      </div>
    </>
  );
}
