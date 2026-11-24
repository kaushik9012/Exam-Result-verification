import React, { useState } from 'react';
import { useWeb3 } from '../../context/Web3Context';
import { useAuth } from '../../context/AuthContext';
import { mapContractError } from '../../utils/crypto';
import { TxPanel, ErrorMessage, SuccessMessage } from '../../components/shared';
import Papa from 'papaparse';
import { Download, Send, RotateCw } from 'lucide-react';
import { ethers } from 'ethers';

export default function RegisterFaculty() {
  const { contract, getReadContract, getWriteContract } = useWeb3();
  const { authFetch } = useAuth();

  const [wallet, setWallet] = useState('');
  const [id, setId] = useState('');
  const [name, setName] = useState('');
  const [classes, setClasses] = useState('');
  const [email, setEmail] = useState('');

  const [parsedRows, setParsedRows] = useState([]);
  const [validationErrors, setValidationErrors] = useState([]);
  const [txState, setTxState] = useState(null);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');
  const [invitationResults, setInvitationResults] = useState(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

  const handleManualSubmit = async (e) => {
    e.preventDefault();
    setError('');
    setSuccess('');
    setInvitationResults(null);
    setTxState({ status: 'pending' });
    setIsSubmitting(true);

    try {
      const c = contract || (getWriteContract ? await getWriteContract() : null);
      if (!c) throw new Error('Contract not connected. Please connect MetaMask to Hardhat Local network (Chain ID: 31337).');

      const classList = classes
        .split(';')
        .map((c) => c.trim().toUpperCase())
        .filter(Boolean);
      if (classList.length === 0) throw new Error('Provide at least one class code (e.g. SE-COMP)');

      const cleanEmail = email.trim().toLowerCase();
      if (!emailRegex.test(cleanEmail)) {
        throw new Error('Please enter a valid email address');
      }

      // Check if email already registered in backend
      const checkRes = await authFetch(`/api/admin/check-email?email=${encodeURIComponent(cleanEmail)}`);
      const checkData = await checkRes.json();
      if (checkData.exists) {
        throw new Error(`Email ${cleanEmail} is already registered to user ${checkData.user?.id || ''}`);
      }

      // On-chain registration (emails are NEVER written on-chain)
      const tx = await contract.registerFaculty(wallet.trim(), id.trim(), name.trim(), classList);
      const receipt = await tx.wait();

      setTxState({
        status: 'confirmed',
        hash: receipt.hash,
        blockNumber: receipt.blockNumber,
        gasUsed: receipt.gasUsed,
      });

      // Send email invitation via backend
      let deliveryStatus = 'Pending';
      let failureReason = null;
      try {
        const res = await authFetch('/api/admin/invitations', {
          method: 'POST',
          body: JSON.stringify({
            users: [{ id: id.trim(), email: cleanEmail }],
          }),
        });
        const invData = await res.json();
        if (invData.results && invData.results.length > 0) {
          deliveryStatus = invData.results[0].status;
          failureReason = invData.results[0].failureReason;
        }
      } catch (invErr) {
        deliveryStatus = 'Failed';
        failureReason = invErr.message || 'Failed to dispatch email';
      }

      setInvitationResults([
        {
          id: id.trim(),
          name: name.trim(),
          classes: classList.join('; '),
          email: cleanEmail,
          wallet: wallet.trim(),
          status: deliveryStatus,
          failureReason,
        },
      ]);

      if (deliveryStatus === 'Sent') {
        setSuccess('Faculty registered on blockchain and activation invitation emailed successfully.');
      } else {
        setSuccess('Faculty registered on blockchain. Email invitation dispatch failed or requires SMTP configuration.');
      }

      // Reset form
      setWallet('');
      setId('');
      setName('');
      setClasses('');
      setEmail('');
    } catch (err) {
      const msg = mapContractError(err);
      setError(msg);
      setTxState({ status: 'error', message: msg });
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleFileUpload = (e) => {
    const file = e.target.files[0];
    if (!file) return;

    setError('');
    setValidationErrors([]);
    setParsedRows([]);
    setInvitationResults(null);

    Papa.parse(file, {
      header: true,
      skipEmptyLines: true,
      complete: async (results) => {
        const rows = results.data;
        const errors = [];
        const valid = [];
        const seenWallets = new Set();
        const seenIds = new Set();
        const seenEmails = new Set();
        const readC = contract || getReadContract();

        for (let i = 0; i < rows.length; i++) {
          const r = rows[i];
          const rowNum = i + 2; // 1-based header offset
          const rowWallet = (r.publicKey || r.wallet || '').trim();
          const rowId = (r.id || '').trim();
          const rowName = (r.name || '').trim();
          const rowRole = (r.role || '').trim().toUpperCase();
          const rowClasses = (r.class || r.classes || '')
            .split(';')
            .map((c) => c.trim().toUpperCase())
            .filter(Boolean);
          const rowEmail = (r.email || '').trim().toLowerCase();

          if (!ethers.isAddress(rowWallet)) {
            errors.push({ row: rowNum, reason: `Invalid address: ${rowWallet}` });
            continue;
          }
          if (rowRole !== 'FACULTY') {
            errors.push({ row: rowNum, reason: `Role must be FACULTY (found: ${rowRole})` });
            continue;
          }
          if (!rowId || rowId.length > 32) {
            errors.push({ row: rowNum, reason: 'ID must be 1-32 characters' });
            continue;
          }
          if (!rowName || rowName.length > 64) {
            errors.push({ row: rowNum, reason: 'Name must be 1-64 characters' });
            continue;
          }
          if (rowClasses.length === 0) {
            errors.push({ row: rowNum, reason: 'Must specify at least one class' });
            continue;
          }
          if (!rowEmail || !emailRegex.test(rowEmail)) {
            errors.push({ row: rowNum, reason: `Invalid email address format: ${rowEmail || '(empty)'}` });
            continue;
          }
          if (seenWallets.has(rowWallet.toLowerCase())) {
            errors.push({ row: rowNum, reason: `Duplicate wallet in file: ${rowWallet}` });
            continue;
          }
          if (seenIds.has(rowId.toLowerCase())) {
            errors.push({ row: rowNum, reason: `Duplicate ID in file: ${rowId}` });
            continue;
          }
          if (seenEmails.has(rowEmail)) {
            errors.push({ row: rowNum, reason: `Duplicate email in file: ${rowEmail}` });
            continue;
          }

          // Check on-chain existence
          if (readC) {
            try {
              const existingW = await readC.getWalletById(rowId);
              if (existingW !== ethers.ZeroAddress) {
                errors.push({ row: rowNum, reason: `ID ${rowId} already registered on-chain` });
                continue;
              }
              const existingUser = await readC.getUser(rowWallet);
              if (existingUser.wallet !== ethers.ZeroAddress) {
                errors.push({ row: rowNum, reason: `Wallet ${rowWallet} already registered on-chain` });
                continue;
              }
            } catch {}
          }

          // Check email uniqueness against backend database
          try {
            const checkRes = await authFetch(`/api/admin/check-email?email=${encodeURIComponent(rowEmail)}`);
            const checkData = await checkRes.json();
            if (checkData.exists) {
              errors.push({ row: rowNum, reason: `Email ${rowEmail} is already registered in system` });
              continue;
            }
          } catch {}

          seenWallets.add(rowWallet.toLowerCase());
          seenIds.add(rowId.toLowerCase());
          seenEmails.add(rowEmail);
          valid.push({
            row: rowNum,
            wallet: rowWallet,
            id: rowId,
            name: rowName,
            classes: rowClasses,
            email: rowEmail,
          });
        }

        setValidationErrors(errors);
        setParsedRows(valid);
      },
    });
  };

  const handleBatchSubmit = async () => {
    if (parsedRows.length === 0 || validationErrors.length > 0) return;

    setError('');
    setSuccess('');
    setInvitationResults(null);
    setTxState({ status: 'pending' });
    setIsSubmitting(true);

    try {
      const c = contract || (getWriteContract ? await getWriteContract() : null);
      if (!c) throw new Error('Contract not connected. Please connect MetaMask to Hardhat Local network (Chain ID: 31337).');

      const batchSize = 25;
      const allDispatched = [];

      for (let i = 0; i < parsedRows.length; i += batchSize) {
        const batch = parsedRows.slice(i, i + batchSize);
        const wallets = batch.map((b) => b.wallet);
        const ids = batch.map((b) => b.id);
        const names = batch.map((b) => b.name);
        const classArrays = batch.map((b) => b.classes);

        // 1. Submit on-chain batch
        const tx = await contract.registerFacultyBatch(wallets, ids, names, classArrays);
        const receipt = await tx.wait();

        setTxState({
          status: 'confirmed',
          hash: receipt.hash,
          blockNumber: receipt.blockNumber,
          gasUsed: receipt.gasUsed,
        });

        // 2. Dispatch invitations via backend
        try {
          const invUsers = batch.map((b) => ({ id: b.id, email: b.email }));
          const res = await authFetch('/api/admin/invitations', {
            method: 'POST',
            body: JSON.stringify({ users: invUsers }),
          });
          const invData = await res.json();
          const resultsMap = {};
          if (invData.results) {
            for (const r of invData.results) {
              resultsMap[r.id] = r;
            }
          }

          for (const item of batch) {
            allDispatched.push({
              id: item.id,
              name: item.name,
              classes: item.classes.join('; '),
              email: item.email,
              wallet: item.wallet,
              status: resultsMap[item.id]?.status || 'Pending',
              failureReason: resultsMap[item.id]?.failureReason || null,
            });
          }
        } catch (invErr) {
          for (const item of batch) {
            allDispatched.push({
              id: item.id,
              name: item.name,
              classes: item.classes.join('; '),
              email: item.email,
              wallet: item.wallet,
              status: 'Failed',
              failureReason: invErr.message || 'SMTP invitation dispatch failed',
            });
          }
        }
      }

      setInvitationResults(allDispatched);
      setSuccess(`Successfully registered ${parsedRows.length} faculty on-chain.`);
      setParsedRows([]);
    } catch (err) {
      const msg = mapContractError(err);
      setError(msg);
      setTxState({ status: 'error', message: msg });
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleResendInvitation = async (id) => {
    setError('');
    try {
      const res = await authFetch('/api/admin/resend-invitation', {
        method: 'POST',
        body: JSON.stringify({ id }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to resend invitation');

      setInvitationResults((prev) =>
        prev
          ? prev.map((item) =>
              item.id === id ? { ...item, status: data.status, failureReason: data.failureReason } : item
            )
          : null
      );
    } catch (err) {
      setError(err.message || 'Failed to resend invitation');
    }
  };

  const handleSendAllPending = async () => {
    setError('');
    try {
      const res = await authFetch('/api/admin/send-all-pending', {
        method: 'POST',
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to send pending invitations');

      const statusMap = {};
      if (data.results) {
        for (const r of data.results) statusMap[r.id] = r;
      }

      setInvitationResults((prev) =>
        prev
          ? prev.map((item) =>
              statusMap[item.id]
                ? { ...item, status: statusMap[item.id].status, failureReason: statusMap[item.id].failureReason }
                : item
            )
          : null
      );
    } catch (err) {
      setError(err.message || 'Failed to send pending invitations');
    }
  };

  const downloadTemplate = () => {
    const csvContent =
      'data:text/csv;charset=utf-8,publicKey,id,name,role,class,email\n0x70997970C51812dc3A010C7d01b50e0d17dc79C8,FAC001,Dr. Rahul Sharma,FACULTY,SE-COMP;TE-COMP,rahul.sharma@example.com\n';
    const link = document.createElement('a');
    link.setAttribute('href', encodeURI(csvContent));
    link.setAttribute('download', 'faculty_template.csv');
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  return (
    <div>
      <h1 className="card__title" style={{ fontSize: '1.4rem', marginBottom: '1.5rem' }}>
        Register Faculty Members
      </h1>

      <ErrorMessage error={error} />
      <SuccessMessage message={success} />
      <TxPanel tx={txState} />

      {invitationResults && (
        <div className="card" style={{ marginTop: '1rem', borderLeft: '4px solid var(--color-accent)' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '1rem', flexWrap: 'wrap', gap: '0.5rem' }}>
            <h3 className="card__title" style={{ margin: 0 }}>
              Email Invitation Delivery Status
            </h3>
            <button className="btn btn--secondary btn--small" onClick={handleSendAllPending}>
              <Send size={14} /> Send all pending
            </button>
          </div>
          <p style={{ fontSize: '0.85rem', color: 'var(--color-text-secondary)', marginBottom: '1rem' }}>
            Activation links are valid for 48 hours. Users set their own password upon signing with their registered wallet.
          </p>
          <div className="table-container">
            <table>
              <thead>
                <tr>
                  <th>ID</th>
                  <th>Name</th>
                  <th>Class</th>
                  <th>Email</th>
                  <th>Wallet</th>
                  <th>Delivery Status</th>
                  <th>Details</th>
                  <th>Action</th>
                </tr>
              </thead>
              <tbody>
                {invitationResults.map((item) => (
                  <tr key={item.id}>
                    <td style={{ fontWeight: 600 }}>{item.id}</td>
                    <td>{item.name}</td>
                    <td>{item.classes}</td>
                    <td>{item.email}</td>
                    <td style={{ fontFamily: 'var(--font-mono)', fontSize: '0.75rem' }}>
                      {item.wallet.slice(0, 6)}...{item.wallet.slice(-4)}
                    </td>
                    <td>
                      <span
                        className={`badge ${
                          item.status === 'Sent' || item.status === 'Activated'
                            ? 'badge--success'
                            : item.status === 'Failed'
                            ? 'badge--error'
                            : 'badge--warning'
                        }`}
                      >
                        {item.status}
                      </span>
                    </td>
                    <td style={{ fontSize: '0.8rem', color: item.failureReason ? 'var(--color-error)' : 'var(--color-text-secondary)' }}>
                      {item.failureReason || (item.status === 'Sent' ? 'Email dispatched' : '-')}
                    </td>
                    <td>
                      <button
                        className="btn btn--secondary btn--small"
                        onClick={() => handleResendInvitation(item.id)}
                        title="Resend invitation email"
                      >
                        <RotateCw size={12} /> Resend
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      <div className="card" style={{ marginTop: '1.5rem' }}>
        <h2 className="card__title">Manual Faculty Registration</h2>
        <form onSubmit={handleManualSubmit}>
          <div className="form-group">
            <label>Ethereum Wallet Address</label>
            <input
              type="text"
              className="form-input"
              placeholder="0x..."
              value={wallet}
              onChange={(e) => setWallet(e.target.value)}
              required
              disabled={isSubmitting}
            />
          </div>
          <div className="form-group">
            <label>Faculty ID</label>
            <input
              type="text"
              className="form-input"
              placeholder="e.g. FAC001"
              value={id}
              onChange={(e) => setId(e.target.value)}
              required
              disabled={isSubmitting}
            />
          </div>
          <div className="form-group">
            <label>Full Name</label>
            <input
              type="text"
              className="form-input"
              placeholder="e.g. Dr. Rahul Sharma"
              value={name}
              onChange={(e) => setName(e.target.value)}
              required
              disabled={isSubmitting}
            />
          </div>
          <div className="form-group">
            <label>Email Address (stored securely off-chain for activation)</label>
            <input
              type="email"
              className="form-input"
              placeholder="faculty@example.com"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              required
              disabled={isSubmitting}
            />
          </div>
          <div className="form-group">
            <label>Assigned Classes (semicolon separated)</label>
            <input
              type="text"
              className="form-input"
              placeholder="e.g. SE-COMP; TE-COMP"
              value={classes}
              onChange={(e) => setClasses(e.target.value)}
              required
              disabled={isSubmitting}
            />
          </div>
          <button type="submit" className="btn btn--primary" disabled={isSubmitting}>
            {isSubmitting ? <span className="spinner"></span> : 'Register Faculty on Blockchain & Send Invitation'}
          </button>
        </form>
      </div>

      <div className="card" style={{ marginTop: '1.5rem' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '1rem' }}>
          <h2 className="card__title" style={{ margin: 0 }}>Bulk Upload (CSV / PDF)</h2>
          <button className="btn btn--secondary btn--small" onClick={downloadTemplate}>
            <Download size={14} /> Download Template CSV
          </button>
        </div>

        <div className="form-group">
          <label>Upload CSV File (columns: publicKey, id, name, role, class, email)</label>
          <input
            type="file"
            accept=".csv"
            className="form-input"
            onChange={handleFileUpload}
            disabled={isSubmitting}
          />
        </div>

        {validationErrors.length > 0 && (
          <div className="alert alert--error">
            <strong>Validation errors found ({validationErrors.length}):</strong>
            <ul style={{ marginTop: '0.5rem', paddingLeft: '1.2rem', fontSize: '0.85rem' }}>
              {validationErrors.map((err, idx) => (
                <li key={idx}>Row {err.row}: {err.reason}</li>
              ))}
            </ul>
          </div>
        )}

        {parsedRows.length > 0 && validationErrors.length === 0 && (
          <div>
            <div className="alert alert--success">
              All {parsedRows.length} rows passed validation and are ready to be registered on-chain.
            </div>
            <div className="table-container" style={{ maxHeight: '280px', overflowY: 'auto' }}>
              <table>
                <thead>
                  <tr>
                    <th>Row</th>
                    <th>Wallet Address</th>
                    <th>ID</th>
                    <th>Name</th>
                    <th>Email</th>
                    <th>Classes</th>
                  </tr>
                </thead>
                <tbody>
                  {parsedRows.map((r, i) => (
                    <tr key={i}>
                      <td>{r.row}</td>
                      <td style={{ fontFamily: 'var(--font-mono)', fontSize: '0.8rem' }}>{r.wallet}</td>
                      <td>{r.id}</td>
                      <td>{r.name}</td>
                      <td>{r.email}</td>
                      <td>{r.classes.join(', ')}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <button
              className="btn btn--primary"
              style={{ marginTop: '1rem' }}
              onClick={handleBatchSubmit}
              disabled={isSubmitting}
            >
              {isSubmitting ? <span className="spinner"></span> : `Submit ${parsedRows.length} Faculty to Blockchain & Send Invitations`}
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
