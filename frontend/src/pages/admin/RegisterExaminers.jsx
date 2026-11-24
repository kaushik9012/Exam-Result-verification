import React, { useState } from 'react';
import { useWeb3 } from '../../context/Web3Context';
import { useAuth } from '../../context/AuthContext';
import { mapContractError } from '../../utils/crypto';
import { TxPanel, ErrorMessage, SuccessMessage } from '../../components/shared';
import Papa from 'papaparse';
import { Download, Send, RotateCw } from 'lucide-react';
import { ethers } from 'ethers';

export default function RegisterExaminers() {
  const { contract, getWriteContract } = useWeb3();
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
      const tx = await c.registerExaminer(wallet.trim(), id.trim(), name.trim(), classList);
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

      setSuccess(`Examiner ${id.trim()} registered on-chain. Invitation status: ${deliveryStatus}.`);
      setWallet('');
      setId('');
      setName('');
      setClasses('');
      setEmail('');
    } catch (err) {
      setTxState(null);
      setError(mapContractError(err));
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleCsvUpload = (e) => {
    const file = e.target.files[0];
    if (!file) return;

    setError('');
    setSuccess('');
    setInvitationResults(null);

    Papa.parse(file, {
      header: true,
      skipEmptyLines: true,
      complete: (results) => {
        validateAndSetRows(results.data);
      },
      error: (parseErr) => {
        setError(`CSV parse error: ${parseErr.message}`);
      },
    });
  };

  const validateAndSetRows = (rows) => {
    const errors = [];
    const validRows = [];

    if (rows.length === 0) {
      setError('The uploaded CSV file is empty.');
      return;
    }
    if (rows.length > 25) {
      setError('Batch upload limit is 25 examiners per transaction.');
      return;
    }

    const seenWallets = new Set();
    const seenIds = new Set();
    const seenEmails = new Set();

    rows.forEach((row, idx) => {
      const lineNum = idx + 2;
      const rowWallet = (row.publicKey || row.wallet || '').trim();
      const rowId = (row.id || '').trim();
      const rowName = (row.name || '').trim();
      const rowRole = (row.role || '').trim().toUpperCase();
      const rowClass = (row.class || row.classes || '').trim();
      const rowEmail = (row.email || '').trim().toLowerCase();

      if (!rowWallet || !ethers.isAddress(rowWallet)) {
        errors.push(`Row ${lineNum}: Invalid or missing Ethereum public key/wallet address.`);
      }
      if (!rowId) {
        errors.push(`Row ${lineNum}: Missing examiner ID.`);
      }
      if (!rowName) {
        errors.push(`Row ${lineNum}: Missing examiner name.`);
      }
      if (rowRole && rowRole !== 'EXAMINER') {
        errors.push(`Row ${lineNum}: Role must be EXAMINER.`);
      }
      if (!rowClass) {
        errors.push(`Row ${lineNum}: Missing class assignment.`);
      }
      if (!rowEmail || !emailRegex.test(rowEmail)) {
        errors.push(`Row ${lineNum}: Invalid or missing email address.`);
      }

      if (seenWallets.has(rowWallet.toLowerCase())) {
        errors.push(`Row ${lineNum}: Duplicate wallet address ${rowWallet} in file.`);
      }
      seenWallets.add(rowWallet.toLowerCase());

      if (seenIds.has(rowId.toUpperCase())) {
        errors.push(`Row ${lineNum}: Duplicate examiner ID ${rowId} in file.`);
      }
      seenIds.add(rowId.toUpperCase());

      if (seenEmails.has(rowEmail)) {
        errors.push(`Row ${lineNum}: Duplicate email ${rowEmail} in file.`);
      }
      seenEmails.add(rowEmail);

      const classList = rowClass
        .split(';')
        .map((c) => c.trim().toUpperCase())
        .filter(Boolean);

      validRows.push({
        wallet: rowWallet,
        id: rowId,
        name: rowName,
        classes: classList,
        classStr: classList.join('; '),
        email: rowEmail,
      });
    });

    setValidationErrors(errors);
    if (errors.length === 0) {
      setParsedRows(validRows);
    } else {
      setParsedRows([]);
    }
  };

  const handleBatchSubmit = async () => {
    if (parsedRows.length === 0) return;
    setError('');
    setSuccess('');
    setInvitationResults(null);
    setTxState({ status: 'pending' });
    setIsSubmitting(true);

    try {
      const c = contract || (getWriteContract ? await getWriteContract() : null);
      if (!c) throw new Error('Contract not connected.');

      const wallets = parsedRows.map((r) => r.wallet);
      const ids = parsedRows.map((r) => r.id);
      const names = parsedRows.map((r) => r.name);
      const classesArr = parsedRows.map((r) => r.classes);

      const tx = await c.registerExaminerBatch(wallets, ids, names, classesArr);
      const receipt = await tx.wait();

      setTxState({
        status: 'confirmed',
        hash: receipt.hash,
        blockNumber: receipt.blockNumber,
        gasUsed: receipt.gasUsed,
      });

      // Dispatch invitations
      let results = [];
      try {
        const invPayload = parsedRows.map((r) => ({ id: r.id, email: r.email }));
        const res = await authFetch('/api/admin/invitations', {
          method: 'POST',
          body: JSON.stringify({ users: invPayload }),
        });
        const invData = await res.json();
        const map = new Map((invData.results || []).map((item) => [item.id, item]));

        results = parsedRows.map((r) => {
          const inv = map.get(r.id);
          return {
            ...r,
            status: inv ? inv.status : 'Pending',
            failureReason: inv ? inv.failureReason : null,
          };
        });
      } catch (invErr) {
        results = parsedRows.map((r) => ({
          ...r,
          status: 'Failed',
          failureReason: invErr.message || 'Invitation failed',
        }));
      }

      setInvitationResults(results);
      setSuccess(`Successfully registered ${parsedRows.length} examiners on-chain.`);
      setParsedRows([]);
    } catch (err) {
      setTxState(null);
      setError(mapContractError(err));
    } finally {
      setIsSubmitting(false);
    }
  };

  const downloadTemplate = () => {
    const csvContent =
      'publicKey,id,name,role,class,email\n' +
      '0x976EA74026E726554dB657fA54763abd0C3a0aa9,EXM001,Prof. Charles Babbage,EXAMINER,SE-COMP;TE-COMP,charles.babbage@example.com\n' +
      '0x14dC79964da2C08b23698B3D3cc7Ca32193d9955,EXM002,Prof. Grace Hopper,EXAMINER,FE-COMP;SE-IT,grace.hopper@example.com\n';

    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.setAttribute('download', 'examiners_template.csv');
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  return (
    <div className="page-content">
      <div className="section-header">
        <h1 className="page-title">Register Examiners</h1>
        <p className="section-description">
          Add examiners manually or bulk upload via CSV. Examiners are assigned to student classes to screen and finalize revaluations.
        </p>
      </div>

      <ErrorMessage message={error} />
      <SuccessMessage message={success} />
      <TxPanel txState={txState} />

      <div className="grid grid--2">
        {/* Manual Form */}
        <div className="card">
          <div className="card__header">
            <h3>Manual Examiner Registration</h3>
          </div>
          <form onSubmit={handleManualSubmit} className="form">
            <div className="form-group">
              <label>MetaMask Wallet Address *</label>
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
              <label>Examiner ID *</label>
              <input
                type="text"
                className="form-input"
                placeholder="EXM001"
                value={id}
                onChange={(e) => setId(e.target.value)}
                required
                disabled={isSubmitting}
              />
            </div>

            <div className="form-group">
              <label>Full Name *</label>
              <input
                type="text"
                className="form-input"
                placeholder="Prof. Charles Babbage"
                value={name}
                onChange={(e) => setName(e.target.value)}
                required
                disabled={isSubmitting}
              />
            </div>

            <div className="form-group">
              <label>Assigned Classes (semicolon-separated) *</label>
              <input
                type="text"
                className="form-input"
                placeholder="SE-COMP; TE-COMP"
                value={classes}
                onChange={(e) => setClasses(e.target.value)}
                required
                disabled={isSubmitting}
              />
            </div>

            <div className="form-group">
              <label>Email Address (Stored off-chain) *</label>
              <input
                type="email"
                className="form-input"
                placeholder="examiner@institution.edu"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                required
                disabled={isSubmitting}
              />
            </div>

            <button type="submit" className="btn btn--primary" disabled={isSubmitting}>
              {isSubmitting ? 'Registering...' : 'Register Examiner'}
            </button>
          </form>
        </div>

        {/* Bulk Upload */}
        <div className="card">
          <div className="card__header" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <h3>Bulk Registration (CSV)</h3>
            <button
              type="button"
              className="btn btn--secondary btn--small"
              onClick={downloadTemplate}
              style={{ display: 'flex', alignItems: 'center', gap: '6px' }}
            >
              <Download size={14} /> Download Template
            </button>
          </div>

          <div style={{ marginTop: '16px' }}>
            <div className="form-group">
              <label>Select CSV File</label>
              <input
                type="file"
                accept=".csv"
                className="form-input"
                onChange={handleCsvUpload}
                disabled={isSubmitting}
              />
            </div>
            <p style={{ fontSize: '12px', color: 'var(--text-muted)', marginTop: '4px' }}>
              Required columns: <code>publicKey, id, name, role, class, email</code>. Max 25 per transaction.
            </p>
          </div>

          {validationErrors.length > 0 && (
            <div className="validation-box validation-box--error" style={{ marginTop: '16px' }}>
              <h4>Validation Errors ({validationErrors.length})</h4>
              <ul>
                {validationErrors.map((err, i) => (
                  <li key={i}>{err}</li>
                ))}
              </ul>
            </div>
          )}

          {parsedRows.length > 0 && (
            <div style={{ marginTop: '16px' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '8px' }}>
                <span style={{ fontWeight: 600, fontSize: '13px' }}>
                  {parsedRows.length} valid examiners ready for on-chain batch registration
                </span>
                <button
                  type="button"
                  className="btn btn--primary btn--small"
                  onClick={handleBatchSubmit}
                  disabled={isSubmitting}
                >
                  {isSubmitting ? 'Registering...' : 'Register Batch on Blockchain'}
                </button>
              </div>

              <div className="table-responsive" style={{ maxHeight: '220px', overflowY: 'auto' }}>
                <table className="table">
                  <thead>
                    <tr>
                      <th>ID</th>
                      <th>Name</th>
                      <th>Classes</th>
                      <th>Email</th>
                    </tr>
                  </thead>
                  <tbody>
                    {parsedRows.map((r, i) => (
                      <tr key={i}>
                        <td><strong>{r.id}</strong></td>
                        <td>{r.name}</td>
                        <td>{r.classStr}</td>
                        <td>{r.email}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Invitations Table */}
      {invitationResults && invitationResults.length > 0 && (
        <div className="card" style={{ marginTop: '24px' }}>
          <div className="card__header">
            <h3>Dispatched Invitations</h3>
          </div>
          <div className="table-responsive">
            <table className="table">
              <thead>
                <tr>
                  <th>ID</th>
                  <th>Name</th>
                  <th>Classes</th>
                  <th>Email</th>
                  <th>Delivery Status</th>
                </tr>
              </thead>
              <tbody>
                {invitationResults.map((inv, idx) => (
                  <tr key={idx}>
                    <td><strong>{inv.id}</strong></td>
                    <td>{inv.name}</td>
                    <td>{inv.classes}</td>
                    <td>{inv.email}</td>
                    <td>
                      <span className={`badge ${inv.status === 'Sent' ? 'badge--success' : 'badge--error'}`}>
                        {inv.status}
                      </span>
                      {inv.failureReason && (
                        <div style={{ fontSize: '11px', color: '#ef4444', marginTop: '2px' }}>
                          {inv.failureReason}
                        </div>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}
