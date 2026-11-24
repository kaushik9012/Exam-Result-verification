import React, { useState } from 'react';
import { useWeb3 } from '../../context/Web3Context';
import { useAuth } from '../../context/AuthContext';
import { mapContractError } from '../../utils/crypto';
import { TxPanel, ErrorMessage, SuccessMessage } from '../../components/shared';
import Papa from 'papaparse';
import { Download, Send, RotateCw } from 'lucide-react';
import { ethers } from 'ethers';

export default function RegisterStudents() {
  const { contract, getReadContract, getWriteContract } = useWeb3();
  const { authFetch } = useAuth();

  const [wallet, setWallet] = useState('');
  const [rollNo, setRollNo] = useState('');
  const [name, setName] = useState('');
  const [classCode, setClassCode] = useState('');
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

      const cleanRoll = rollNo.trim();
      const cleanName = name.trim();
      const cleanClass = classCode.trim().toUpperCase();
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
      const tx = await contract.registerStudent(wallet.trim(), cleanRoll, cleanName, cleanClass);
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
            users: [{ id: cleanRoll, email: cleanEmail }],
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
          id: cleanRoll,
          name: cleanName,
          classCode: cleanClass,
          email: cleanEmail,
          wallet: wallet.trim(),
          status: deliveryStatus,
          failureReason,
        },
      ]);

      if (deliveryStatus === 'Sent') {
        setSuccess('Student registered on blockchain and activation invitation emailed successfully.');
      } else {
        setSuccess('Student registered on blockchain. Email invitation dispatch failed or requires SMTP configuration.');
      }

      setWallet('');
      setRollNo('');
      setName('');
      setClassCode('');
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
        const seenRolls = new Set();
        const seenEmails = new Set();
        const readC = contract || getReadContract();

        for (let i = 0; i < rows.length; i++) {
          const r = rows[i];
          const rowNum = i + 2;
          const rowWallet = (r.publicKey || r.wallet || '').trim();
          const rowRoll = (r.rollNo || r.rollno || r.id || '').trim();
          const rowName = (r.name || '').trim();
          const rowClass = (r.class || r.classCode || '').trim().toUpperCase();
          const rowEmail = (r.email || '').trim().toLowerCase();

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
          if (!rowEmail || !emailRegex.test(rowEmail)) {
            errors.push({ row: rowNum, reason: `Invalid email address format: ${rowEmail || '(empty)'}` });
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
          if (seenEmails.has(rowEmail)) {
            errors.push({ row: rowNum, reason: `Duplicate email in file: ${rowEmail}` });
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
          seenRolls.add(rowRoll.toLowerCase());
          seenEmails.add(rowEmail);
          valid.push({
            row: rowNum,
            wallet: rowWallet,
            rollNo: rowRoll,
            name: rowName,
            classCode: rowClass,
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
        const rollNos = batch.map((b) => b.rollNo);
        const names = batch.map((b) => b.name);
        const classesArr = batch.map((b) => b.classCode);

        // 1. Submit on-chain batch
        const tx = await contract.registerStudentBatch(wallets, rollNos, names, classesArr);
        const receipt = await tx.wait();

        setTxState({
          status: 'confirmed',
          hash: receipt.hash,
          blockNumber: receipt.blockNumber,
          gasUsed: receipt.gasUsed,
        });

        // 2. Dispatch invitations via backend
        try {
          const invUsers = batch.map((b) => ({ id: b.rollNo, email: b.email }));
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
              id: item.rollNo,
              name: item.name,
              classCode: item.classCode,
              email: item.email,
              wallet: item.wallet,
              status: resultsMap[item.rollNo]?.status || 'Pending',
              failureReason: resultsMap[item.rollNo]?.failureReason || null,
            });
          }
        } catch (invErr) {
          for (const item of batch) {
            allDispatched.push({
              id: item.rollNo,
              name: item.name,
              classCode: item.classCode,
              email: item.email,
              wallet: item.wallet,
              status: 'Failed',
              failureReason: invErr.message || 'SMTP invitation dispatch failed',
            });
          }
        }
      }

      setInvitationResults(allDispatched);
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
      setSuccess(`Invitation resent to ${id}. Status: ${data.status}`);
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

      setSuccess(`Processed pending invitations. Sent: ${data.sent}, Failed: ${data.failed}`);
    } catch (err) {
      setError(err.message || 'Failed to process pending invitations');
    }
  };

  const downloadTemplate = () => {
    const csvContent =
      'data:text/csv;charset=utf-8,publicKey,rollNo,name,class,email\n0x90F79bf6EB2c4f870365E785982E1f101E93b906,COMP2024001,Amit Patil,SE-COMP,amit.patil@example.com\n';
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

      {invitationResults && invitationResults.length > 0 && (
        <div className="card" style={{ borderLeft: '4px solid var(--color-primary)', marginTop: '1rem' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '1rem' }}>
            <h3 className="card__title" style={{ margin: 0 }}>
              Invitation Delivery Status
            </h3>
            <button className="btn btn--secondary btn--small" onClick={handleSendAllPending}>
              <Send size={14} /> Send all pending
            </button>
          </div>
          <p style={{ fontSize: '0.85rem', color: 'var(--color-text-secondary)', marginBottom: '1rem' }}>
            Account activation links are delivered to the registered email address. Users activate their account by signing with their registered wallet and setting their own password.
          </p>
          <div className="table-container">
            <table>
              <thead>
                <tr>
                  <th>Roll Number</th>
                  <th>Name</th>
                  <th>Class</th>
                  <th>Email</th>
                  <th>Registered Wallet</th>
                  <th>Delivery Status</th>
                  <th>Action</th>
                </tr>
              </thead>
              <tbody>
                {invitationResults.map((inv) => (
                  <tr key={inv.id}>
                    <td style={{ fontWeight: 600 }}>{inv.id}</td>
                    <td>{inv.name}</td>
                    <td>{inv.classCode}</td>
                    <td style={{ fontSize: '0.85rem' }}>{inv.email}</td>
                    <td style={{ fontFamily: 'var(--font-mono)', fontSize: '0.75rem' }}>
                      {inv.wallet ? `${inv.wallet.slice(0, 6)}...${inv.wallet.slice(-4)}` : '-'}
                    </td>
                    <td>
                      <span
                        className={`badge ${
                          inv.status === 'Sent'
                            ? 'badge--success'
                            : inv.status === 'Activated'
                            ? 'badge--info'
                            : inv.status === 'Failed'
                            ? 'badge--error'
                            : 'badge--warning'
                        }`}
                      >
                        {inv.status}
                      </span>
                      {inv.failureReason && (
                        <div style={{ fontSize: '0.75rem', color: 'var(--color-error)', marginTop: '4px' }}>
                          {inv.failureReason}
                        </div>
                      )}
                    </td>
                    <td>
                      <button
                        className="btn btn--secondary btn--small"
                        onClick={() => handleResendInvitation(inv.id)}
                        title="Generate a new token and resend invitation"
                      >
                        <RotateCw size={13} style={{ marginRight: '4px' }} /> Resend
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
        <h2 className="card__title">Manual Student Registration</h2>
        <form onSubmit={handleManualSubmit}>
          <div className="form-group">
            <label>Student Ethereum Wallet Address</label>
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
            <label>Roll Number</label>
            <input
              type="text"
              className="form-input"
              placeholder="e.g. COMP2024001"
              value={rollNo}
              onChange={(e) => setRollNo(e.target.value)}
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
              onChange={(e) => setName(e.target.value)}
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
              onChange={(e) => setClassCode(e.target.value)}
              required
              disabled={isSubmitting}
            />
          </div>
          <div className="form-group">
            <label>Email Address (Stored securely off-chain for account activation)</label>
            <input
              type="email"
              className="form-input"
              placeholder="e.g. amit.patil@example.com"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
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
          <h2 className="card__title" style={{ margin: 0 }}>
            Bulk Enrollment (CSV)
          </h2>
          <button className="btn btn--secondary btn--small" onClick={downloadTemplate}>
            <Download size={14} /> Download Template CSV
          </button>
        </div>

        <div className="form-group">
          <label>Upload CSV File (columns: publicKey, rollNo, name, class, email)</label>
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
                <li key={idx}>
                  Row {err.row}: {err.reason}
                </li>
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
                    <th>Email Address</th>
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
                      <td>{r.email}</td>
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
