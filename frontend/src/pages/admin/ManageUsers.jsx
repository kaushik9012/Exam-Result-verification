import React, { useState, useEffect } from 'react';
import { useWeb3 } from '../../context/Web3Context';
import { useAuth } from '../../context/AuthContext';
import { mapContractError } from '../../utils/crypto';
import { TxPanel, ErrorMessage, SuccessMessage, Loading, EmptyState } from '../../components/shared';

export default function ManageUsers() {
  const { contract, getReadContract, getWriteContract } = useWeb3();
  const { authFetch } = useAuth();

  const [users, setUsers] = useState([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [selectedUser, setSelectedUser] = useState(null);
  const [newClassInput, setNewClassInput] = useState('');
  const [txState, setTxState] = useState(null);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');
  const [resetNotice, setResetNotice] = useState(null);

  const fetchUsers = async () => {
    try {
      const c = contract || getReadContract();
      if (!c) return;

      const regLogs = await c.queryFilter(c.filters.UserRegistered(), 0, 'latest');
      const userList = [];

      // Fetch off-chain invitation / account status if available
      let backendStatusMap = {};
      try {
        const res = await authFetch('/api/admin/invitations');
        if (res.ok) {
          const invList = await res.json();
          for (const item of invList) {
            backendStatusMap[item.id] = item;
          }
        }
      } catch {}

      for (const log of regLogs) {
        const w = log.args.wallet;
        const u = await c.getUser(w);
        let classes = [];
        if (Number(u.role) === 2) {
          // Faculty
          try {
            const fClasses = await c.getFacultyClasses(w);
            classes = fClasses[1] || [];
          } catch {}
        } else if (Number(u.role) === 3) {
          // Student
          try {
            const sClass = await c.getStudentClass(w);
            classes = [sClass[1]];
          } catch {}
        } else if (Number(u.role) === 4) {
          // Examiner
          try {
            classes = await c.getExaminerClasses(w);
          } catch {}
        }

        const backendInfo = backendStatusMap[u.id];

        userList.push({
          wallet: u.wallet,
          id: u.id,
          name: u.name,
          role: Number(u.role) === 1 ? 'Admin' : Number(u.role) === 2 ? 'Faculty' : Number(u.role) === 4 ? 'Examiner' : 'Student',
          active: Boolean(u.active),
          classes: classes,
          email: backendInfo?.email || null,
          accountStatus: backendInfo?.status || (u.active ? 'Active' : 'Inactive'),
          invitationFailureReason: backendInfo?.invitation_failure_reason || null,
        });
      }

      setUsers(userList);
    } catch (err) {
      // Continue
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchUsers();
  }, [contract, getReadContract]);

  const toggleUserActive = async (user) => {
    setError('');
    setSuccess('');
    setResetNotice(null);
    setTxState({ status: 'pending' });

    try {
      const res = await authFetch('/api/admin/toggle-user-active', {
        method: 'POST',
        body: JSON.stringify({ wallet: user.wallet, active: !user.active }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to update user status');

      setTxState({
        status: 'confirmed',
        hash: data.hash,
        blockNumber: data.blockNumber,
        gasUsed: data.gasUsed,
      });
      setSuccess(`User ${user.id} has been ${!user.active ? 'activated' : 'deactivated'}.`);
      await fetchUsers();
    } catch (err) {
      const msg = mapContractError(err);
      setError(msg);
      setTxState({ status: 'error', message: msg });
    }
  };

  const handleAssignClass = async () => {
    if (!selectedUser || !newClassInput.trim()) return;
    setError('');
    setSuccess('');
    setTxState({ status: 'pending' });

    try {
      const res = await authFetch('/api/admin/assign-class', {
        method: 'POST',
        body: JSON.stringify({
          wallet: selectedUser.wallet,
          classCode: newClassInput.trim(),
          role: selectedUser.role,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to assign class');

      setTxState({
        status: 'confirmed',
        hash: data.hash,
        blockNumber: data.blockNumber,
        gasUsed: data.gasUsed,
      });
      setSuccess(`Class ${newClassInput.toUpperCase()} assigned successfully.`);
      setNewClassInput('');
      await fetchUsers();
    } catch (err) {
      const msg = mapContractError(err);
      setError(msg);
      setTxState({ status: 'error', message: msg });
    }
  };

  const handleRemoveClass = async (classCode) => {
    if (!selectedUser) return;
    setError('');
    setSuccess('');
    setTxState({ status: 'pending' });

    try {
      const res = await authFetch('/api/admin/remove-class', {
        method: 'POST',
        body: JSON.stringify({
          wallet: selectedUser.wallet,
          classCode,
          role: selectedUser.role,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to remove class');

      setTxState({
        status: 'confirmed',
        hash: data.hash,
        blockNumber: data.blockNumber,
        gasUsed: data.gasUsed,
      });
      setSuccess(`Class ${classCode} removed successfully.`);
      await fetchUsers();
    } catch (err) {
      const msg = mapContractError(err);
      setError(msg);
      setTxState({ status: 'error', message: msg });
    }
  };

  const handleResetPassword = async (userId) => {
    setError('');
    setSuccess('');
    setResetNotice(null);

    try {
      const res = await authFetch('/api/admin/reset-password', {
        method: 'POST',
        body: JSON.stringify({ id: userId }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to reset password');

      setResetNotice({
        id: data.id,
        email: data.email,
        status: data.status,
        failureReason: data.failureReason,
      });

      if (data.status === 'Sent') {
        setSuccess(`Password for ${userId} has been reset. An activation link was emailed to ${data.email}.`);
      } else {
        setSuccess(`Password for ${userId} has been cleared. Email delivery status: ${data.status}.`);
      }

      await fetchUsers();
    } catch (err) {
      setError(err.message || 'Failed to reset password.');
    }
  };

  const filtered = users.filter((u) => {
    const q = search.toLowerCase();
    return (
      u.id.toLowerCase().includes(q) ||
      u.name.toLowerCase().includes(q) ||
      u.wallet.toLowerCase().includes(q) ||
      u.role.toLowerCase().includes(q) ||
      (u.email && u.email.toLowerCase().includes(q))
    );
  });

  if (loading) return <Loading />;

  return (
    <div>
      <h1 className="page-title">
        Manage Registered Users
      </h1>

      <ErrorMessage error={error} />
      <SuccessMessage message={success} />
      <TxPanel tx={txState} />

      {resetNotice && (
        <div
          className="card"
          style={{ borderLeft: '4px solid var(--color-warning)', marginTop: '1rem', marginBottom: '1.5rem' }}
        >
          <h3 className="card__title" style={{ margin: 0, marginBottom: '0.5rem' }}>
            Password Reset for {resetNotice.id}
          </h3>
          <p style={{ fontSize: '0.85rem' }}>
            The password hash and active sessions for <strong>{resetNotice.id}</strong> have been invalidated.
          </p>
          <p style={{ fontSize: '0.85rem', marginTop: '0.25rem' }}>
            An account activation link was dispatched to: <strong>{resetNotice.email}</strong>.
          </p>
          <p style={{ fontSize: '0.8rem', color: 'var(--color-text-secondary)', marginTop: '0.5rem' }}>
            Delivery Status: <strong>{resetNotice.status}</strong>
            {resetNotice.failureReason && ` (${resetNotice.failureReason})`}
          </p>
        </div>
      )}

      <div className="card">
        <div className="search-input">
          <input
            type="text"
            className="form-input"
            placeholder="Search by ID, name, wallet, role, or email..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </div>

        {filtered.length === 0 ? (
          <EmptyState message="No users found." />
        ) : (
          <div className="table-container">
            <table>
              <thead>
                <tr>
                  <th>ID / Roll No</th>
                  <th>Name</th>
                  <th>Role</th>
                  <th>Wallet</th>
                  <th>Classes</th>
                  <th>Blockchain Status</th>
                  <th>Portal Account</th>
                  <th>Actions</th>
                </tr>
              </thead>
              <tbody>
                {filtered.map((u) => (
                  <tr key={u.id}>
                    <td style={{ fontWeight: 600 }}>{u.id}</td>
                    <td>{u.name}</td>
                    <td>
                      <span className="badge badge--info">{u.role}</span>
                    </td>
                    <td style={{ fontFamily: 'var(--font-mono)', fontSize: '0.75rem' }}>
                      {u.wallet.slice(0, 6)}...{u.wallet.slice(-4)}
                    </td>
                    <td>{u.classes.join(', ') || '-'}</td>
                    <td>
                      <span className={`badge ${u.active ? 'badge--success' : 'badge--error'}`}>
                        {u.active ? 'Active' : 'Inactive'}
                      </span>
                    </td>
                    <td>
                      <span
                        className={`badge ${
                          u.accountStatus === 'Activated'
                            ? 'badge--success'
                            : u.accountStatus === 'Sent'
                            ? 'badge--info'
                            : u.accountStatus === 'Pending'
                            ? 'badge--warning'
                            : 'badge--default'
                        }`}
                      >
                        {u.accountStatus}
                      </span>
                    </td>
                    <td>
                      <div style={{ display: 'flex', gap: '0.25rem', flexWrap: 'wrap' }}>
                        {u.role !== 'Admin' && (
                          <>
                            <button
                              className={`btn btn--small ${u.active ? 'btn--danger' : 'btn--success'}`}
                              onClick={() => toggleUserActive(u)}
                            >
                              {u.active ? 'Deactivate' : 'Activate'}
                            </button>
                            <button
                              className="btn btn--secondary btn--small"
                              onClick={() => handleResetPassword(u.id)}
                              title="Invalidate password, revoke sessions, and email new activation link"
                            >
                              Reset Pass
                            </button>
                            {u.role === 'Faculty' && (
                              <button
                                className="btn btn--secondary btn--small"
                                onClick={() => setSelectedUser(u)}
                              >
                                Classes
                              </button>
                            )}
                          </>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {selectedUser && (
        <div className="modal-overlay" onClick={() => setSelectedUser(null)}>
          <div className="modal" onClick={(e) => e.stopPropagation()}>
            <h3 className="modal__title">
              Manage Classes for {selectedUser.name} ({selectedUser.id})
            </h3>

            <div style={{ marginBottom: '1rem' }}>
              <label style={{ fontSize: '0.85rem', fontWeight: 600 }}>Currently Assigned Classes:</label>
              {selectedUser.classes.length === 0 ? (
                <p style={{ fontSize: '0.85rem', color: 'var(--color-text-secondary)', marginTop: '0.25rem' }}>
                  None assigned.
                </p>
              ) : (
                <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap', marginTop: '0.5rem' }}>
                  {selectedUser.classes.map((c) => (
                    <span
                      key={c}
                      className="badge badge--info"
                      style={{ display: 'inline-flex', alignItems: 'center', gap: '4px' }}
                    >
                      {c}
                      <button
                        style={{
                          background: 'none',
                          border: 'none',
                          cursor: 'pointer',
                          color: 'inherit',
                          fontWeight: 'bold',
                        }}
                        onClick={() => handleRemoveClass(c)}
                        title="Remove class"
                      >
                        ×
                      </button>
                    </span>
                  ))}
                </div>
              )}
            </div>

            <div className="form-group" style={{ marginTop: '1rem' }}>
              <label>Assign Additional Class (e.g. TE-COMP)</label>
              <div style={{ display: 'flex', gap: '0.5rem' }}>
                <input
                  type="text"
                  className="form-input"
                  placeholder="Class Code"
                  value={newClassInput}
                  onChange={(e) => setNewClassInput(e.target.value)}
                />
                <button className="btn btn--primary" onClick={handleAssignClass}>
                  Assign
                </button>
              </div>
            </div>

            <div className="modal__actions">
              <button className="btn btn--secondary" onClick={() => setSelectedUser(null)}>
                Close
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
