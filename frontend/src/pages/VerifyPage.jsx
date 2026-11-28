import React, { useState } from 'react';
import { Link } from 'react-router-dom';
import { useWeb3 } from '../context/Web3Context';
import { computeResultHash } from '../utils/crypto';
import { ErrorMessage } from '../components/shared';
import Papa from 'papaparse';

export default function VerifyPage() {
  const { getReadContract } = useWeb3();
  const [tab, setTab] = useState('hash'); // 'hash' | 'slip'
  const [rollNo, setRollNo] = useState('');
  const [examId, setExamId] = useState('');
  const [inputHash, setInputHash] = useState('');

  // Slip fields
  const [subjectsText, setSubjectsText] = useState('');
  const [marksText, setMarksText] = useState('');
  const [maxMarksText, setMaxMarksText] = useState('');
  const [passPercent, setPassPercent] = useState(40);

  const [loading, setLoading] = useState(false);
  const [result, setResult] = useState(null);
  const [error, setError] = useState('');

  const handleVerify = async (e) => {
    e.preventDefault();
    setError('');
    setResult(null);
    setLoading(true);

    try {
      let hashToVerify = inputHash.trim();

      if (tab === 'slip') {
        const subjects = subjectsText.split(',').map((s) => s.trim());
        const marks = marksText.split(',').map((m) => parseInt(m.trim(), 10));
        const maxMarks = maxMarksText.split(',').map((m) => parseInt(m.trim(), 10));

        if (subjects.length === 0 || marks.length !== subjects.length || maxMarks.length !== subjects.length) {
          throw new Error('Subjects, marks, and maxMarks count must match.');
        }

        hashToVerify = computeResultHash(rollNo.trim(), examId.trim(), subjects, marks, maxMarks, passPercent);
      }

      if (!hashToVerify.startsWith('0x') || hashToVerify.length !== 66) {
        throw new Error('Invalid 32-byte cryptographic hash format. Must be 66 characters starting with 0x.');
      }

      const contract = getReadContract();
      if (!contract) {
        throw new Error('Unable to connect to blockchain node at http://127.0.0.1:8545');
      }

      const verification = await contract.verifyResult(rollNo.trim(), examId.trim(), hashToVerify);
      const isValid = Boolean(verification[0]);
      const statusNum = Number(verification[1]);
      const currentVersion = Number(verification[2]);
      const timestamp = Number(verification[3]);

      setResult({
        valid: isValid,
        status: statusNum === 1 ? 'Published' : 'Draft',
        version: currentVersion,
        timestamp: timestamp > 0 ? new Date(timestamp * 1000).toLocaleString() : 'N/A',
        hash: hashToVerify,
      });
    } catch (err) {
      setError(err.message || 'Verification call failed');
    } finally {
      setLoading(false);
    }
  };

  const handleFileUpload = (e) => {
    const file = e.target.files[0];
    if (!file) return;

    Papa.parse(file, {
      header: true,
      skipEmptyLines: true,
      complete: (results) => {
        if (results.data && results.data.length > 0) {
          const first = results.data[0];
          if (first.rollNo) setRollNo(first.rollNo);
          if (first.examId) setExamId(first.examId);
          if (first.resultHash) setInputHash(first.resultHash);
          if (first.passPercent) setPassPercent(parseInt(first.passPercent, 10) || 40);

          const subjects = [];
          const marks = [];
          const maxMarks = [];
          for (const row of results.data) {
            if (row.subjectCode) subjects.push(row.subjectCode);
            if (row.marks) marks.push(row.marks);
            if (row.maxMarks) maxMarks.push(row.maxMarks);
          }
          if (subjects.length > 0) {
            setSubjectsText(subjects.join(','));
            setMarksText(marks.join(','));
            setMaxMarksText(maxMarks.join(','));
          }
        }
      },
    });
  };

  return (
    <div className="verify-container">
      <div className="verify-card">
        <div style={{ textAlign: 'center', marginBottom: '1.5rem' }}>
          <div style={{ fontSize: '13px', fontWeight: 500, color: 'var(--text-muted)', marginBottom: '4px', textTransform: 'uppercase', letterSpacing: '0.05em' }}>
            Examledger
          </div>
          <h1 className="card__title" style={{ textAlign: 'center', fontSize: '1.35rem', marginBottom: '0.5rem' }}>
            Public Result Verification
          </h1>
          <p style={{ textAlign: 'center', color: 'var(--text-muted)', fontSize: '0.875rem' }}>
            Verify the authenticity of any published examination result directly against the Ethereum blockchain without logging in.
          </p>
        </div>

        <ErrorMessage error={error} />

        <div className="segmented-track" style={{ marginBottom: '1.5rem', width: '100%', display: 'flex' }}>
          <button
            type="button"
            className={`segmented-btn ${tab === 'hash' ? 'segmented-btn--active' : ''}`}
            onClick={() => setTab('hash')}
            style={{ flex: 1 }}
          >
            Verify with Result Hash
          </button>
          <button
            type="button"
            className={`segmented-btn ${tab === 'slip' ? 'segmented-btn--active' : ''}`}
            onClick={() => setTab('slip')}
            style={{ flex: 1 }}
          >
            Verify with Result Slip Data
          </button>
        </div>

        <form onSubmit={handleVerify}>
          <div className="form-group">
            <label htmlFor="vRollNo">Student Roll Number</label>
            <input
              id="vRollNo"
              type="text"
              className="form-input"
              placeholder="e.g. COMP2024001"
              value={rollNo}
              onChange={(e) => setRollNo(e.target.value)}
              required
            />
          </div>

          <div className="form-group">
            <label htmlFor="vExamId">Examination ID</label>
            <input
              id="vExamId"
              type="text"
              className="form-input"
              placeholder="e.g. SEM3-DEC2025"
              value={examId}
              onChange={(e) => setExamId(e.target.value)}
              required
            />
          </div>

          {tab === 'hash' ? (
            <div className="form-group">
              <label htmlFor="vHash">Cryptographic Result Hash (bytes32)</label>
              <input
                id="vHash"
                type="text"
                className="form-input"
                placeholder="0x..."
                value={inputHash}
                onChange={(e) => setInputHash(e.target.value)}
                required
                style={{ fontFamily: 'var(--font-mono)' }}
              />
            </div>
          ) : (
            <>
              <div className="form-group">
                <label>Subjects (comma separated)</label>
                <input
                  type="text"
                  className="form-input"
                  value={subjectsText}
                  onChange={(e) => setSubjectsText(e.target.value)}
                  placeholder="DSA,OS,DBMS,DM"
                  required
                />
              </div>
              <div className="form-group">
                <label>Marks Obtained (comma separated)</label>
                <input
                  type="text"
                  className="form-input"
                  value={marksText}
                  onChange={(e) => setMarksText(e.target.value)}
                  placeholder="82,74,88,91"
                  required
                />
              </div>
              <div className="form-group">
                <label>Maximum Marks (comma separated)</label>
                <input
                  type="text"
                  className="form-input"
                  value={maxMarksText}
                  onChange={(e) => setMaxMarksText(e.target.value)}
                  placeholder="100,100,100,100"
                  required
                />
              </div>
              <div className="form-group">
                <label>Pass Percentage</label>
                <input
                  type="number"
                  className="form-input"
                  value={passPercent}
                  onChange={(e) => setPassPercent(parseInt(e.target.value, 10) || 40)}
                  min="1"
                  max="100"
                  required
                />
              </div>
              <div className="form-group">
                <label>Upload Result CSV to Autofill</label>
                <input
                  type="file"
                  accept=".csv"
                  className="form-input"
                  onChange={handleFileUpload}
                />
              </div>
            </>
          )}

          <button
            type="submit"
            className="btn btn--primary"
            style={{ width: '100%', justifyContent: 'center', marginTop: '1rem' }}
            disabled={loading}
          >
            {loading ? <span className="spinner"></span> : 'Verify Authenticity on Blockchain'}
          </button>
        </form>

        {result && (
          <div className={`verify-result ${result.valid ? 'verify-result--valid' : 'verify-result--invalid'}`}>
            <h3 className="verify-result__title" style={{ color: result.valid ? 'var(--color-success)' : 'var(--color-error)' }}>
              {result.valid ? 'Authentic Result Verified' : 'Result Not Valid / Hash Mismatch'}
            </h3>
            <p style={{ marginTop: '0.5rem', fontSize: '0.9rem' }}>
              {result.valid
                ? 'The provided result data strictly matches the tamper-proof cryptographic fingerprint permanently anchored on the Ethereum blockchain.'
                : 'The cryptographic hash does not match the on-chain record for this student and exam, indicating possible tampering or unpublished data.'}
            </p>

            <div style={{ textAlign: 'left', marginTop: '1rem', fontSize: '0.85rem' }}>
              <div className="tx-panel__row">
                <span className="tx-panel__label">Status</span>
                <span className={`badge ${result.status === 'Published' ? 'badge--success' : 'badge--warning'}`}>
                  {result.status}
                </span>
              </div>
              <div className="tx-panel__row">
                <span className="tx-panel__label">Current On-chain Version</span>
                <span>{result.version > 0 ? `Version ${result.version}` : 'None'}</span>
              </div>
              <div className="tx-panel__row">
                <span className="tx-panel__label">Last Updated</span>
                <span>{result.timestamp}</span>
              </div>
              <div className="tx-panel__row">
                <span className="tx-panel__label">Evaluated Hash</span>
                <span style={{ fontFamily: 'var(--font-mono)', fontSize: '0.75rem', wordBreak: 'break-all' }}>
                  {result.hash}
                </span>
              </div>
            </div>
          </div>
        )}

        <div style={{ marginTop: '1.5rem', textAlign: 'center', fontSize: '0.85rem' }}>
          <Link to="/login" style={{ color: 'var(--color-accent)' }}>
            Go to Portal Login
          </Link>
        </div>
      </div>
    </div>
  );
}
