import React, { useState, useEffect } from 'react';
import { useWeb3 } from '../../context/Web3Context';
import { mapContractError } from '../../utils/crypto';
import { TxPanel, ErrorMessage, SuccessMessage, Loading, EmptyState } from '../../components/shared';
import { Plus, Trash2 } from 'lucide-react';

export default function FacultyCorrections() {
  const { contract, getReadContract, getWriteContract, account } = useWeb3();

  const [rollNo, setRollNo] = useState('');
  const [examId, setExamId] = useState('');
  const [reason, setReason] = useState('');
  const [subjects, setSubjects] = useState([
    { code: '', marks: '', maxMarks: 100 },
  ]);

  const [myCorrections, setMyCorrections] = useState([]);
  const [currentOutcome, setCurrentOutcome] = useState(null);
  const [passPercent, setPassPercent] = useState(40);
  const [txState, setTxState] = useState(null);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');
  const [loading, setLoading] = useState(true);
  const [isSubmitting, setIsSubmitting] = useState(false);

  const fetchMyCorrections = async () => {
    try {
      const c = contract || getReadContract();
      if (!c || !account) return;

      const total = Number(await c.correctionRequestCount());
      const list = [];

      for (let i = 0; i < total; i++) {
        const req = await c.getCorrectionRequest(i);
        if (req.requestedBy.toLowerCase() === account.toLowerCase()) {
          const statusNum = Number(req.status);
          list.push({
            id: Number(req.id),
            rollNo: req.rollNo,
            examId: req.examId,
            reason: req.reason,
            status: statusNum === 0 ? 'Pending' : statusNum === 1 ? 'Approved' : 'Rejected',
            adminNote: req.adminNote,
            createdAt: new Date(Number(req.createdAt) * 1000).toLocaleString(),
            resolvedAt: Number(req.resolvedAt) > 0 ? new Date(Number(req.resolvedAt) * 1000).toLocaleString() : null,
          });
        }
      }

      list.sort((a, b) => b.id - a.id);
      setMyCorrections(list);
    } catch (err) {
      // Continue
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchMyCorrections();
  }, [contract, getReadContract, account]);

  useEffect(() => {
    async function checkCurrentOutcome() {
      if (!rollNo.trim() || !examId.trim()) {
        setCurrentOutcome(null);
        return;
      }
      try {
        const c = contract || getReadContract();
        if (!c) return;
        const res = await c.getResult(rollNo.trim(), examId.trim());
        const rv = res[0];
        setPassPercent(Number(rv.passPercent));
        const out = await c.getOutcome(rollNo.trim(), examId.trim(), Number(rv.version));
        setCurrentOutcome(Boolean(out[0]));
      } catch {
        setCurrentOutcome(null);
      }
    }
    checkCurrentOutcome();
  }, [rollNo, examId, contract, getReadContract]);

  const addSubjectRow = () => {
    if (subjects.length >= 12) return;
    setSubjects([...subjects, { code: '', marks: 0, maxMarks: 100 }]);
  };

  const removeSubjectRow = (index) => {
    if (subjects.length <= 1) return;
    setSubjects(subjects.filter((_, i) => i !== index));
  };

  const updateSubject = (index, field, value) => {
    const updated = [...subjects];
    updated[index][field] = field === 'code' ? value.toUpperCase() : parseInt(value, 10) || 0;
    setSubjects(updated);
  };

  const handleSubmitCorrection = async (e) => {
    e.preventDefault();
    if (!reason.trim()) {
      setError('Please provide a detailed justification for the correction.');
      return;
    }

    setError('');
    setSuccess('');
    setTxState({ status: 'pending' });
    setIsSubmitting(true);

    try {
      const c = contract || (getWriteContract ? await getWriteContract() : null);
      if (!c) throw new Error('Contract not connected. Please connect MetaMask to Hardhat Local network (Chain ID: 31337).');

      const codes = subjects.map(s => s.code.trim());
      const marksArr = subjects.map(s => s.marks);
      const maxMarksArr = subjects.map(s => s.maxMarks);

      const tx = await c.requestCorrection(
        rollNo.trim(),
        examId.trim(),
        codes,
        marksArr,
        maxMarksArr,
        reason.trim()
      );
      const receipt = await tx.wait();

      setTxState({
        status: 'confirmed',
        hash: receipt.hash,
        blockNumber: receipt.blockNumber,
        gasUsed: receipt.gasUsed,
      });
      setSuccess(`Correction request submitted on-chain for ${rollNo} (${examId}). Awaiting Admin approval.`);
      setReason('');
      await fetchMyCorrections();
    } catch (err) {
      const msg = mapContractError(err);
      setError(msg);
      setTxState({ status: 'error', message: msg });
    } finally {
      setIsSubmitting(false);
    }
  };

  if (loading) return <Loading />;

  return (
    <div>
      <h1 className="page-title">
        Request Result Correction
      </h1>

      <ErrorMessage error={error} />
      <SuccessMessage message={success} />
      <TxPanel tx={txState} />

      <div className="card">
        <h2 className="card__title">Submit Formal Correction Request</h2>
        <p style={{ fontSize: '0.85rem', color: 'var(--color-text-secondary)', marginBottom: '1.5rem' }}>
          Corrections apply only to PUBLISHED results. Once approved by the Admin, a new immutable version is appended while the previous version is preserved in the audit log.
        </p>

        <form onSubmit={handleSubmitCorrection}>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '1rem', marginBottom: '1rem' }}>
            <div className="form-group">
              <label>Student Roll Number</label>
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
              <label>Examination ID</label>
              <input
                type="text"
                className="form-input"
                placeholder="e.g. SEM3-DEC2025"
                value={examId}
                onChange={e => setExamId(e.target.value)}
                required
                disabled={isSubmitting}
              />
            </div>
          </div>

          <div className="form-group">
            <label>Detailed Reason / Justification (max 200 chars)</label>
            <input
              type="text"
              className="form-input"
              maxLength={200}
              placeholder="e.g. DSA marks corrected from 82 to 85 due to revaluation"
              value={reason}
              onChange={e => setReason(e.target.value)}
              required
              disabled={isSubmitting}
            />
          </div>

          <div style={{ display: 'flex', gap: '2rem', padding: '0.85rem 1rem', background: '#FAFAFB', borderRadius: 'var(--radius-control)', margin: '1rem 0' }}>
            <div>
              <span style={{ fontSize: '0.85rem', color: 'var(--text-muted)', marginRight: '0.5rem' }}>Current Outcome:</span>
              {currentOutcome !== null ? (
                <span className={`badge ${currentOutcome ? 'badge--success' : 'badge--error'}`}>
                  {currentOutcome ? 'Pass' : 'Fail'}
                </span>
              ) : (
                <span style={{ fontSize: '0.85rem', color: 'var(--text-muted)' }}>-</span>
              )}
            </div>
            <div>
              <span style={{ fontSize: '0.85rem', color: 'var(--text-muted)', marginRight: '0.5rem' }}>Proposed Outcome:</span>
              <span className={`badge ${subjects.length > 0 && subjects.every(s => s.marks > 0 && (s.marks * 100 >= s.maxMarks * passPercent)) ? 'badge--success' : 'badge--error'}`}>
                {subjects.length > 0 && subjects.every(s => s.marks > 0 && (s.marks * 100 >= s.maxMarks * passPercent)) ? 'Pass' : 'Fail'}
              </span>
            </div>
          </div>

          <h3 style={{ fontSize: '1rem', marginTop: '1rem', marginBottom: '0.5rem' }}>Corrected Marks</h3>
          <div className="table-container" style={{ marginBottom: '1rem' }}>
            <table>
              <thead>
                <tr>
                  <th>Subject Code</th>
                  <th>New Marks</th>
                  <th>Max Marks</th>
                  <th>Proposed Result</th>
                  <th>Action</th>
                </tr>
              </thead>
              <tbody>
                {subjects.map((s, idx) => {
                  const isPassed = s.marks > 0 && (s.marks * 100 >= s.maxMarks * passPercent);
                  return (
                    <tr key={idx}>
                      <td>
                        <input
                          type="text"
                          className="form-input"
                          value={s.code}
                          onChange={e => updateSubject(idx, 'code', e.target.value)}
                          placeholder="e.g. DSA"
                          disabled={isSubmitting}
                        />
                      </td>
                      <td>
                        <input
                          type="number"
                          className="form-input"
                          value={s.marks}
                          onChange={e => updateSubject(idx, 'marks', e.target.value)}
                          min="0"
                          max="1000"
                          disabled={isSubmitting}
                        />
                      </td>
                      <td>
                        <input
                          type="number"
                          className="form-input"
                          value={s.maxMarks}
                          onChange={e => updateSubject(idx, 'maxMarks', e.target.value)}
                          min="1"
                          max="1000"
                          disabled={isSubmitting}
                        />
                      </td>
                      <td>
                        <span className={`badge ${isPassed ? 'badge--success' : 'badge--error'}`}>
                          {isPassed ? 'Pass' : 'Fail'}
                        </span>
                      </td>
                      <td>
                        <button
                          type="button"
                          className="btn btn--danger btn--small"
                          onClick={() => removeSubjectRow(idx)}
                          disabled={isSubmitting}
                        >
                          <Trash2 size={14} />
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          <button
            type="button"
            className="btn btn--secondary btn--small"
            onClick={addSubjectRow}
            disabled={isSubmitting || subjects.length >= 12}
            style={{ marginBottom: '1.5rem' }}
          >
            <Plus size={14} /> Add Subject
          </button>

          <div>
            <button type="submit" className="btn btn--primary" disabled={isSubmitting}>
              {isSubmitting ? <span className="spinner"></span> : 'Submit Correction to Blockchain'}
            </button>
          </div>
        </form>
      </div>

      <div className="card" style={{ marginTop: '1.5rem' }}>
        <h2 className="card__title">My Correction Requests</h2>
        {myCorrections.length === 0 ? (
          <EmptyState message="You have not submitted any correction requests." />
        ) : (
          <div className="table-container">
            <table>
              <thead>
                <tr>
                  <th>Req ID</th>
                  <th>Roll No</th>
                  <th>Exam ID</th>
                  <th>Reason</th>
                  <th>Status</th>
                  <th>Admin Note</th>
                  <th>Created</th>
                </tr>
              </thead>
              <tbody>
                {myCorrections.map(c => (
                  <tr key={c.id}>
                    <td>#{c.id}</td>
                    <td style={{ fontWeight: 600 }}>{c.rollNo}</td>
                    <td>{c.examId}</td>
                    <td>{c.reason}</td>
                    <td>
                      <span className={`badge ${c.status === 'Approved' ? 'badge--success' : c.status === 'Rejected' ? 'badge--error' : 'badge--warning'}`}>
                        {c.status}
                      </span>
                    </td>
                    <td>{c.adminNote || '-'}</td>
                    <td style={{ fontSize: '0.8rem' }}>{c.createdAt}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
