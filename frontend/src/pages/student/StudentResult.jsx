import React, { useState, useEffect } from 'react';
import { useWeb3 } from '../../context/Web3Context';
import { useAuth } from '../../context/AuthContext';
import { Loading, EmptyState, ErrorMessage } from '../../components/shared';
import { Printer, Copy, Check } from 'lucide-react';

export default function StudentResult() {
  const { contract, getReadContract, account } = useWeb3();
  const { user } = useAuth();

  const [examId, setExamId] = useState('SEM3-DEC2025');
  const [resultData, setResultData] = useState(null);
  const [studentInfo, setStudentInfo] = useState(null);
  const [className, setClassName] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [copiedHash, setCopiedHash] = useState(false);

  const fetchResult = async () => {
    setError('');
    setResultData(null);
    setLoading(true);

    try {
      const c = contract || getReadContract();
      if (!c || !user) return;

      const rollNo = user.id;

      // Fetch student details
      const u = await c.getUser(account || user.wallet);
      setStudentInfo(u);

      const sClass = await c.getStudentClass(account || user.wallet);
      setClassName(sClass[1] || '');

      // Check if result is published
      const res = await c.getResult(rollNo, examId.trim());
      const rv = res[0];
      const statusNum = Number(res[1]);

      if (statusNum !== 1) { // 1 = Published
        setError('No published result found for this examination.');
        setLoading(false);
        return;
      }

      // Fetch transaction hash from ResultPublished event
      let txHash = '';
      try {
        const pubFilter = c.filters.ResultPublished(null, rollNo, examId.trim());
        const pubLogs = await c.queryFilter(pubFilter, 0, 'latest');
        if (pubLogs.length > 0) {
          txHash = pubLogs[pubLogs.length - 1].transactionHash;
        }
      } catch {}

      const subjects = rv.subjects;
      const marks = rv.marks.map(m => Number(m));
      const maxMarks = rv.maxMarks.map(m => Number(m));

      const totalObtained = marks.reduce((acc, curr) => acc + curr, 0);
      const totalMax = maxMarks.reduce((acc, curr) => acc + curr, 0);
      const percentage = totalMax > 0 ? ((totalObtained / totalMax) * 100).toFixed(2) : 0;

      setResultData({
        rollNo,
        examId: examId.trim(),
        subjects,
        marks,
        maxMarks,
        totalObtained,
        totalMax,
        percentage,
        version: Number(rv.version),
        resultHash: rv.resultHash,
        timestamp: new Date(Number(rv.timestamp) * 1000).toLocaleString(),
        enteredBy: rv.enteredBy,
        txHash,
      });
    } catch (err) {
      setError('No published examination result found for this exam ID.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchResult();
  }, [contract, getReadContract, account, user]);

  const handlePrint = () => {
    window.print();
  };

  const copyToClipboard = (text) => {
    navigator.clipboard.writeText(text);
    setCopiedHash(true);
    setTimeout(() => setCopiedHash(false), 2000);
  };

  return (
    <div>
      <div className="print-header">
        <h1>UNIVERSITY EXAMINATION RESULT MANAGEMENT SYSTEM</h1>
        <p>OFFICIAL PROVISIONAL STATEMENT OF MARKS</p>
        <p style={{ fontSize: '0.85rem' }}>Secured by Ethereum Smart Contract Technology</p>
        <hr style={{ margin: '1rem 0' }} />
      </div>

      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '1.5rem', flexWrap: 'wrap', gap: '1rem' }}>
        <h1 className="card__title" style={{ margin: 0, fontSize: '1.4rem' }}>
          My Official Examination Result
        </h1>
        {resultData && (
          <button className="btn btn--primary" onClick={handlePrint}>
            <Printer size={16} /> Print Result Slip
          </button>
        )}
      </div>

      <div className="card" style={{ marginBottom: '1.5rem' }}>
        <div style={{ display: 'flex', gap: '1rem', alignItems: 'flex-end', flexWrap: 'wrap' }}>
          <div className="form-group" style={{ margin: 0, minWidth: '240px' }}>
            <label>Select Examination</label>
            <input
              type="text"
              className="form-input"
              value={examId}
              onChange={e => setExamId(e.target.value)}
              placeholder="e.g. SEM3-DEC2025"
            />
          </div>
          <button className="btn btn--secondary" onClick={fetchResult}>
            Search Result
          </button>
        </div>
      </div>

      <ErrorMessage error={error} />

      {loading ? (
        <Loading />
      ) : resultData ? (
        <>
          <div className="hero-summary-card">
            <div className="hero-summary-card__grid">
              <div className="hero-summary-card__col">
                <span className="hero-summary-card__label">Total Marks</span>
                <span className="hero-summary-card__value">{resultData.totalObtained} / {resultData.totalMax}</span>
              </div>
              <div className="hero-summary-card__col">
                <span className="hero-summary-card__label">Percentage</span>
                <span className="hero-summary-card__value">{resultData.percentage}%</span>
              </div>
              <div className="hero-summary-card__col">
                <span className="hero-summary-card__label">On-chain Version</span>
                <span className="hero-summary-card__value">Version {resultData.version}</span>
              </div>
            </div>
          </div>

          <div className="card">
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: '1rem', paddingBottom: '1rem', borderBottom: '1px solid var(--border)' }}>
              <div>
                <span className="tx-panel__label">Student Name</span>
                <div style={{ fontWeight: 600 }}>{studentInfo?.name || '-'}</div>
              </div>
              <div>
                <span className="tx-panel__label">Roll Number</span>
                <div style={{ fontWeight: 600 }}>{resultData.rollNo}</div>
              </div>
              <div>
                <span className="tx-panel__label">Class / Division</span>
                <div>{className || '-'}</div>
              </div>
              <div>
                <span className="tx-panel__label">Examination ID</span>
                <div>{resultData.examId}</div>
              </div>
              <div>
                <span className="tx-panel__label">Publish Date</span>
                <div>{resultData.timestamp}</div>
              </div>
            </div>

            <h3 style={{ fontSize: '1.1rem', margin: '1.5rem 0 1rem 0' }}>Subject-wise Statement of Marks</h3>
            <div className="table-container">
              <table>
                <thead>
                  <tr>
                    <th>Subject Code</th>
                    <th>Maximum Marks</th>
                    <th>Marks Obtained</th>
                    <th>Status</th>
                  </tr>
                </thead>
                <tbody>
                  {resultData.subjects.map((sub, idx) => (
                    <tr key={idx}>
                      <td style={{ fontWeight: 600 }}>{sub}</td>
                      <td>{resultData.maxMarks[idx]}</td>
                      <td style={{ fontWeight: 600 }}>{resultData.marks[idx]}</td>
                      <td>
                        <span className={`badge ${resultData.marks[idx] >= resultData.maxMarks[idx] * 0.4 ? 'badge--success' : 'badge--error'}`}>
                          {resultData.marks[idx] >= resultData.maxMarks[idx] * 0.4 ? 'PASS' : 'FAIL'}
                        </span>
                      </td>
                    </tr>
                  ))}
                  <tr style={{ fontWeight: 700 }}>
                    <td>TOTAL</td>
                    <td>{resultData.totalMax}</td>
                    <td>{resultData.totalObtained}</td>
                    <td>{resultData.percentage}%</td>
                  </tr>
                </tbody>
              </table>
            </div>

            <div style={{ marginTop: '1.5rem', padding: '1.25rem', background: '#FAFAFB', borderRadius: 'var(--radius-control)', fontSize: '0.85rem' }}>
              <h4 style={{ fontSize: '0.9rem', marginBottom: '0.75rem', color: 'var(--text)' }}>
                Cryptographic Authenticity Fingerprint
              </h4>
              <div className="tx-panel__row">
                <span className="tx-panel__label">Tamper-Proof Result Hash</span>
                <span className="tx-panel__value">
                  {resultData.resultHash}
                  <button className="copy-btn" onClick={() => copyToClipboard(resultData.resultHash)} title="Copy Hash">
                    {copiedHash ? <Check size={14} /> : <Copy size={14} />}
                  </button>
                </span>
              </div>
              {resultData.txHash && (
                <div className="tx-panel__row">
                  <span className="tx-panel__label">Publication Transaction</span>
                  <span className="tx-panel__value">{resultData.txHash}</span>
                </div>
              )}
              <div className="tx-panel__row">
                <span className="tx-panel__label">Verification Status</span>
                <span className="badge badge--success">Authentic & Verified on Blockchain</span>
              </div>
            </div>
          </div>
        </>
      ) : (
        <EmptyState message="No results have been published." />
      )}
    </div>
  );
}
