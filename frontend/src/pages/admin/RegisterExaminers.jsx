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
      const cleanEmail = email.trim().toLowerCase();
      if (!emailRegex.test(cleanEmail)) {
        throw new Error('Please enter a valid email address');
      }

      const res = await authFetch('/api/admin/register-examiner', {
        method: 'POST',
        body: JSON.stringify({
          wallet: wallet.trim(),
          id: id.trim(),
          name: name.trim(),
          classes: classes.trim(),
          email: cleanEmail,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Registration failed');

      setTxState({
        status: 'confirmed',
        hash: data.hash,
        blockNumber: data.blockNumber,
        gasUsed: data.gasUsed,
      });

      const invResult = data.results && data.results[0];
      const deliveryStatus = invResult?.status || 'Pending';
      const failureReason = invResult?.failureReason || null;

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
        setSuccess('Examiner registered on blockchain and activation invitation emailed successfully.');
      } else {
        setSuccess('Examiner registered on blockchain. Email invitation dispatch pending or requires SMTP configuration.');
      }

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
      const usersToRegister = parsedRows.map((r) => ({
        wallet: r.wallet,
        id: r.id,
        name: r.name,
        classes: Array.isArray(r.classes) ? r.classes.join('; ') : r.classStr || r.classes,
        email: r.email,
      }));

      const res = await authFetch('/api/admin/register-examiner', {
        method: 'POST',
        body: JSON.stringify({ users: usersToRegister }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Batch registration failed');

      setTxState({
        status: 'confirmed',
        hash: data.hash,
        blockNumber: data.blockNumber,
        gasUsed: data.gasUsed,
      });

      setInvitationResults(data.results || []);
      setSuccess(`Successfully registered ${data.results?.length || usersToRegister.length} examiner(s) on blockchain.`);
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
                placeholder="e.g. EXM001"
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
                placeholder="e.g. Dr. Jane Doe"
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
                placeholder="e.g. SE-COMP; TE-COMP"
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
                placeholder="e.g. examiner@institution.edu"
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
