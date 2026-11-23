import React, { useState } from 'react';
import { useWeb3 } from '../../context/Web3Context';
import { useAuth } from '../../context/AuthContext';
import { mapContractError } from '../../utils/crypto';
import { TxPanel, ErrorMessage, SuccessMessage } from '../../components/shared';
import Papa from 'papaparse';
import { Download, Upload } from 'lucide-react';
import { ethers } from 'ethers';

export default function RegisterFaculty() {
  const { contract, getReadContract } = useWeb3();
  const { authFetch } = useAuth();

  const [wallet, setWallet] = useState('');
  const [id, setId] = useState('');
  const [name, setName] = useState('');
  const [classes, setClasses] = useState('');

  const [parsedRows, setParsedRows] = useState([]);
  const [validationErrors, setValidationErrors] = useState([]);
  const [txState, setTxState] = useState(null);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');
  const [credentials, setCredentials] = useState(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  const handleManualSubmit = async (e) => {
    e.preventDefault();
    setError('');
    setSuccess('');
    setCredentials(null);
    setTxState({ status: 'pending' });
    setIsSubmitting(true);

    try {
      if (!contract) throw new Error('Contract not connected');

      const classList = classes.split(';').map(c => c.trim().toUpperCase()).filter(Boolean);
      if (classList.length === 0) throw new Error('Provide at least one class code (e.g. SE-COMP)');

      const tx = await contract.registerFaculty(wallet.trim(), id.trim(), name.trim(), classList);
      const receipt = await tx.wait();

      setTxState({
        status: 'confirmed',
        hash: receipt.hash,
        blockNumber: receipt.blockNumber,
        gasUsed: receipt.gasUsed,
      });

      // Issue credentials via backend
      const res = await authFetch('/api/admin/credentials', {
        method: 'POST',
        body: JSON.stringify({
          users: [{ id: id.trim(), wallet: wallet.trim(), role: 'faculty' }],
        }),
      });
      const credData = await res.json();
      if (!res.ok) throw new Error(credData.error || 'Failed to issue temporary credentials');

      setCredentials(credData.credentials);
      setSuccess('Faculty registered on-chain and credentials issued successfully.');

      // Reset form
      setWallet('');
      setId('');
      setName('');
      setClasses('');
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
    setCredentials(null);

    Papa.parse(file, {
      header: true,
      skipEmptyLines: true,
      complete: async (results) => {
        const rows = results.data;
        const errors = [];
        const valid = [];
        const seenWallets = new Set();
        const seenIds = new Set();
        const readC = contract || getReadContract();

        for (let i = 0; i < rows.length; i++) {
          const r = rows[i];
          const rowNum = i + 2; // CSV 1-based line counting
          const rowWallet = (r.publicKey || r.wallet || '').trim();
          const rowId = (r.id || '').trim();
          const rowName = (r.name || '').trim();
          const rowRole = (r.role || '').trim().toUpperCase();
          const rowClasses = (r.class || r.classes || '').split(';').map(c => c.trim().toUpperCase()).filter(Boolean);

          if (!ethers.isAddress(rowWallet)) {
            errors.push({ row: rowNum, reason: `Invalid checksum or address: ${rowWallet}` });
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
          if (seenWallets.has(rowWallet.toLowerCase())) {
            errors.push({ row: rowNum, reason: `Duplicate wallet in file: ${rowWallet}` });
            continue;
          }
          if (seenIds.has(rowId.toLowerCase())) {
            errors.push({ row: rowNum, reason: `Duplicate ID in file: ${rowId}` });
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

          seenWallets.add(rowWallet.toLowerCase());
          seenIds.add(rowId.toLowerCase());
          valid.push({
            row: rowNum,
            wallet: rowWallet,
            id: rowId,
            name: rowName,
            classes: rowClasses,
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
    setCredentials(null);
    setTxState({ status: 'pending' });
    setIsSubmitting(true);

    try {
      if (!contract) throw new Error('Contract not connected');

      // Max 25 per transaction
      const batchSize = 25;
      const allIssued = [];

      for (let i = 0; i < parsedRows.length; i += batchSize) {
        const batch = parsedRows.slice(i, i + batchSize);
        const wallets = batch.map(b => b.wallet);
        const ids = batch.map(b => b.id);
        const names = batch.map(b => b.name);
        const classArrays = batch.map(b => b.classes);

        const tx = await contract.registerFacultyBatch(wallets, ids, names, classArrays);
        const receipt = await tx.wait();

        setTxState({
          status: 'confirmed',
          hash: receipt.hash,
          blockNumber: receipt.blockNumber,
          gasUsed: receipt.gasUsed,
        });

        // Issue credentials
        const credUsers = batch.map(b => ({ id: b.id, wallet: b.wallet, role: 'faculty' }));
        const res = await authFetch('/api/admin/credentials', {
          method: 'POST',
          body: JSON.stringify({ users: credUsers }),
        });
        const credData = await res.json();
        if (credData.credentials) {
          allIssued.push(...credData.credentials);
        }
      }

      setCredentials(allIssued);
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

  const downloadCredentialsCSV = () => {
    if (!credentials) return;
    const header = ['ID', 'Role', 'TemporaryPassword'];
    const rows = credentials.map(c => [c.id, c.role, c.temporaryPassword]);
    const csvContent = 'data:text/csv;charset=utf-8,' + [header.join(','), ...rows.map(r => r.join(','))].join('\n');
    const link = document.createElement('a');
    link.setAttribute('href', encodeURI(csvContent));
    link.setAttribute('download', `faculty_credentials_${Date.now()}.csv`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  const downloadTemplate = () => {
    const csvContent = 'data:text/csv;charset=utf-8,publicKey,id,name,role,class\n0x70997970C51812dc3A010C7d01b50e0d17dc79C8,FAC001,Dr. Rahul Sharma,FACULTY,SE-COMP;TE-COMP\n';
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

      {credentials && (
        <div className="card" style={{ borderLeft: '4px solid var(--color-success)', marginTop: '1rem' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '1rem' }}>
            <h3 className="card__title" style={{ margin: 0 }}>Newly Issued Temporary Credentials</h3>
            <button className="btn btn--secondary btn--small" onClick={downloadCredentialsCSV}>
              <Download size={14} /> Download credentials CSV
            </button>
          </div>
          <p style={{ fontSize: '0.85rem', color: 'var(--color-text-secondary)', marginBottom: '1rem' }}>
            These temporary passwords are displayed ONCE and cannot be recovered later. Download or record them now.
          </p>
          <div className="table-container">
            <table>
              <thead>
                <tr>
                  <th>Faculty ID</th>
                  <th>Role</th>
                  <th>Temporary Password</th>
                </tr>
              </thead>
              <tbody>
                {credentials.map(c => (
                  <tr key={c.id}>
                    <td>{c.id}</td>
                    <td>{c.role}</td>
                    <td style={{ fontFamily: 'var(--font-mono)', fontWeight: 600 }}>{c.temporaryPassword}</td>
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
              onChange={e => setWallet(e.target.value)}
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
              onChange={e => setId(e.target.value)}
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
              onChange={e => setName(e.target.value)}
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
              onChange={e => setClasses(e.target.value)}
              required
              disabled={isSubmitting}
            />
          </div>
          <button type="submit" className="btn btn--primary" disabled={isSubmitting}>
            {isSubmitting ? <span className="spinner"></span> : 'Register Faculty on Blockchain'}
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
          <label>Upload CSV File (columns: publicKey, id, name, role, class)</label>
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
              {isSubmitting ? <span className="spinner"></span> : `Submit ${parsedRows.length} Faculty to Blockchain`}
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
