import React, { useState } from 'react';
import { useWeb3 } from '../../context/Web3Context';
import { useAuth } from '../../context/AuthContext';
import { mapContractError } from '../../utils/crypto';
import { TxPanel, ErrorMessage, SuccessMessage } from '../../components/shared';
import Papa from 'papaparse';
import { Download } from 'lucide-react';
import { ethers } from 'ethers';

export default function RegisterStudents() {
  const { contract, getReadContract } = useWeb3();
  const { authFetch } = useAuth();

  const [wallet, setWallet] = useState('');
  const [rollNo, setRollNo] = useState('');
  const [name, setName] = useState('');
  const [classCode, setClassCode] = useState('');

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

      const tx = await contract.registerStudent(wallet.trim(), rollNo.trim(), name.trim(), classCode.trim().toUpperCase());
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
          users: [{ id: rollNo.trim(), wallet: wallet.trim(), role: 'student' }],
        }),
      });
      const credData = await res.json();
      if (!res.ok) throw new Error(credData.error || 'Failed to issue student credentials');

      setCredentials(credData.credentials);
      setSuccess('Student registered on-chain and credentials issued successfully.');

      setWallet('');
      setRollNo('');
      setName('');
      setClassCode('');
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
        const seenRolls = new Set();
        const readC = contract || getReadContract();

        for (let i = 0; i < rows.length; i++) {
          const r = rows[i];
          const rowNum = i + 2;
          const rowWallet = (r.publicKey || r.wallet || '').trim();
          const rowRoll = (r.rollNo || r.rollno || r.id || '').trim();
          const rowName = (r.name || '').trim();
          const rowClass = (r.class || r.classCode || '').trim().toUpperCase();

          if (!ethers.isAddress(rowWallet)) {
            errors.push({ row: rowNum, reason: `Invalid address: ${rowWallet}` });
            continue;
          }
          if (!rowRoll || rowRoll.length > 32) {
            errors.push({ row: rowNum, reason: 'Roll number must be 1-32 characters' });
            continue;
          }
          if (!rowName || rowName.length > 64) {
            errors.push({ row: rowNum, reason: 'Name must be 1-64 characters' });
            continue;
          }
          if (!rowClass || rowClass.length > 16) {
            errors.push({ row: rowNum, reason: 'Class code must be 1-16 characters' });
            continue;
          }
          if (seenWallets.has(rowWallet.toLowerCase())) {
            errors.push({ row: rowNum, reason: `Duplicate wallet in file: ${rowWallet}` });
            continue;
          }
          if (seenRolls.has(rowRoll.toLowerCase())) {
            errors.push({ row: rowNum, reason: `Duplicate roll number in file: ${rowRoll}` });
            continue;
          }

          if (readC) {
            try {
              const existingW = await readC.getWalletById(rowRoll);
              if (existingW !== ethers.ZeroAddress) {
                errors.push({ row: rowNum, reason: `Roll number ${rowRoll} already registered on-chain` });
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
          seenRolls.add(rowRoll.toLowerCase());
          valid.push({
            row: rowNum,
            wallet: rowWallet,
            rollNo: rowRoll,
            name: rowName,
            classCode: rowClass,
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

      const batchSize = 25;
      const allIssued = [];

      for (let i = 0; i < parsedRows.length; i += batchSize) {
        const batch = parsedRows.slice(i, i + batchSize);
        const wallets = batch.map(b => b.wallet);
        const rollNos = batch.map(b => b.rollNo);
        const names = batch.map(b => b.name);
        const classesArr = batch.map(b => b.classCode);

        const tx = await contract.registerStudentBatch(wallets, rollNos, names, classesArr);
        const receipt = await tx.wait();

        setTxState({
          status: 'confirmed',
          hash: receipt.hash,
          blockNumber: receipt.blockNumber,
          gasUsed: receipt.gasUsed,
        });

        // Issue credentials
        const credUsers = batch.map(b => ({ id: b.rollNo, wallet: b.wallet, role: 'student' }));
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
      setSuccess(`Successfully enrolled ${parsedRows.length} students on-chain.`);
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
    const header = ['RollNumber', 'Role', 'TemporaryPassword'];
    const rows = credentials.map(c => [c.id, c.role, c.temporaryPassword]);
    const csvContent = 'data:text/csv;charset=utf-8,' + [header.join(','), ...rows.map(r => r.join(','))].join('\n');
    const link = document.createElement('a');
    link.setAttribute('href', encodeURI(csvContent));
    link.setAttribute('download', `student_credentials_${Date.now()}.csv`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  const downloadTemplate = () => {
    const csvContent = 'data:text/csv;charset=utf-8,publicKey,rollNo,name,class\n0x90F79bf6EB2c4f870365E785982E1f101E93b906,COMP2024001,Amit Patil,SE-COMP\n';
    const link = document.createElement('a');
    link.setAttribute('href', encodeURI(csvContent));
    link.setAttribute('download', 'students_template.csv');
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  return (
    <div>
      <h1 className="card__title" style={{ fontSize: '1.4rem', marginBottom: '1.5rem' }}>
        Register Students
      </h1>

      <ErrorMessage error={error} />
      <SuccessMessage message={success} />
      <TxPanel tx={txState} />

      {credentials && (
        <div className="card" style={{ borderLeft: '4px solid var(--color-success)', marginTop: '1rem' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '1rem' }}>
            <h3 className="card__title" style={{ margin: 0 }}>Newly Issued Student Credentials</h3>
            <button className="btn btn--secondary btn--small" onClick={downloadCredentialsCSV}>
              <Download size={14} /> Download credentials CSV
            </button>
          </div>
          <p style={{ fontSize: '0.85rem', color: 'var(--color-text-secondary)', marginBottom: '1rem' }}>
            These temporary passwords are displayed ONCE and cannot be recovered later.
          </p>
          <div className="table-container">
            <table>
              <thead>
                <tr>
                  <th>Roll Number</th>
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
        <h2 className="card__title">Manual Student Registration</h2>
        <form onSubmit={handleManualSubmit}>
          <div className="form-group">
            <label>Student Ethereum Wallet Address</label>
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
            <label>Roll Number</label>
            <input
              type="text"
              className="form-input"
              placeholder="e.g. COMP2024001"
              value={rollNo}
              onChange={e => setRollNo(e.target.value)}
              required
              disabled={isSubmitting}
            />
          </div>
          <div className="form-group">
            <label>Full Name</label>
            <input
              type="text"
              className="form-input"
              placeholder="e.g. Amit Patil"
              value={name}
              onChange={e => setName(e.target.value)}
              required
              disabled={isSubmitting}
            />
          </div>
          <div className="form-group">
            <label>Class Code</label>
            <input
              type="text"
              className="form-input"
              placeholder="e.g. SE-COMP"
              value={classCode}
              onChange={e => setClassCode(e.target.value)}
              required
              disabled={isSubmitting}
            />
          </div>
          <button type="submit" className="btn btn--primary" disabled={isSubmitting}>
            {isSubmitting ? <span className="spinner"></span> : 'Enroll Student on Blockchain'}
          </button>
        </form>
      </div>

      <div className="card" style={{ marginTop: '1.5rem' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '1rem' }}>
          <h2 className="card__title" style={{ margin: 0 }}>Bulk Enrollment (CSV)</h2>
          <button className="btn btn--secondary btn--small" onClick={downloadTemplate}>
            <Download size={14} /> Download Template CSV
          </button>
        </div>

        <div className="form-group">
          <label>Upload CSV File (columns: publicKey, rollNo, name, class)</label>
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
              All {parsedRows.length} rows passed validation.
            </div>
            <div className="table-container" style={{ maxHeight: '280px', overflowY: 'auto' }}>
              <table>
                <thead>
                  <tr>
                    <th>Row</th>
                    <th>Wallet Address</th>
                    <th>Roll Number</th>
                    <th>Name</th>
                    <th>Class</th>
                  </tr>
                </thead>
                <tbody>
                  {parsedRows.map((r, i) => (
                    <tr key={i}>
                      <td>{r.row}</td>
                      <td style={{ fontFamily: 'var(--font-mono)', fontSize: '0.8rem' }}>{r.wallet}</td>
                      <td>{r.rollNo}</td>
                      <td>{r.name}</td>
                      <td>{r.classCode}</td>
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
              {isSubmitting ? <span className="spinner"></span> : `Submit ${parsedRows.length} Students to Blockchain`}
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
