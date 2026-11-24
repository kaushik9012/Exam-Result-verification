import React, { useState, useEffect, useCallback } from 'react';
import { useWeb3 } from '../../context/Web3Context';
import { useAuth } from '../../context/AuthContext';
import { mapContractError } from '../../utils/crypto';
import { TxPanel, ErrorMessage, SuccessMessage } from '../../components/shared';

const STATUS_LABELS = [
  'Submitted',
  'Rejected',
  'WithFaculty',
  'FacultyReviewed',
  'ReturnedToFaculty',
  'Approved',
  'Upheld',
  'Withdrawn',
];

const STATUS_BADGE_CLASSES = {
  Submitted: 'badge--warning',
  Rejected: 'badge--error',
  WithFaculty: 'badge--info',
  FacultyReviewed: 'badge--warning',
  ReturnedToFaculty: 'badge--warning',
  Approved: 'badge--success',
  Upheld: 'badge--secondary',
  Withdrawn: 'badge--secondary',
};

function shortenAddress(addr) {
  if (!addr || addr === '0x0000000000000000000000000000000000000000') return '-';
  return addr.slice(0, 6) + '...' + addr.slice(-4);
}

export default function StudentRevaluation() {
  const { contract, getReadContract, getWriteContract, account } = useWeb3();
  const { user } = useAuth();

  const [examId, setExamId] = useState('SEM3-DEC2025');
  const [publishedResult, setPublishedResult] = useState(null);
  const [windowDeadline, setWindowDeadline] = useState(null);
  const [isWindowOpen, setIsWindowOpen] = useState(true);
  const [selectedSubjects, setSelectedSubjects] = useState([]);
  const [reason, setReason] = useState('');

  const [myRequests, setMyRequests] = useState([]);
  const [loadingRequests, setLoadingRequests] = useState(true);
  const [historyMap, setHistoryMap] = useState({});
  const [activeHistoryId, setActiveHistoryId] = useState(null);

  const [txState, setTxState] = useState(null);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);

  // Load published result & window status
  const loadPublishedResult = useCallback(async () => {
    if (!user || !user.id || !examId) return;
    try {
      const readContract = contract || (getReadContract ? await getReadContract() : null);
      if (!readContract) return;

      const rollNo = user.id;
      const res = await readContract.getResult(rollNo, examId.trim());
      const rv = res[0];
      const statusNum = Number(res[1]);

      if (statusNum === 1) {
        // Published
        const wDaysBn = await readContract.revaluationWindowDays();
        const wDays = Number(wDaysBn);
        const publishTs = Number(rv.timestamp);
        const deadlineSec = publishTs + wDays * 86400;
        const deadlineDate = new Date(deadlineSec * 1000);

        setPublishedResult({
          subjects: rv.subjects,
          marks: rv.marks.map((m) => Number(m)),
          maxMarks: rv.maxMarks.map((m) => Number(m)),
          version: Number(rv.version),
          timestamp: publishTs,
        });
        setWindowDeadline(deadlineDate);
        setIsWindowOpen(Date.now() <= deadlineDate.getTime());
      } else {
        setPublishedResult(null);
        setWindowDeadline(null);
      }
    } catch {
      setPublishedResult(null);
      setWindowDeadline(null);
    }
  }, [contract, getReadContract, user, examId]);

  // Load student's revaluation requests
  const loadMyRequests = useCallback(async () => {
    if (!user) return;
    try {
      setLoadingRequests(true);
      const readContract = contract || (getReadContract ? await getReadContract() : null);
      if (!readContract) return;

      const studentWallet = account || user.wallet;
      const ids = await readContract.getStudentRevaluations(studentWallet);

      const list = [];
      for (const idBn of ids) {
        const id = Number(idBn);
        const req = await readContract.getRevaluation(id);
        const statusNum = Number(req.status);
        list.push({
          id,
          version: Number(req.resultVersion),
          subjectIndexes: req.subjectIndexes.map((x) => Number(x)),
          reason: req.reason,
          status: STATUS_LABELS[statusNum] || 'Unknown',
          statusCode: statusNum,
          examiner: req.examiner,
          faculty: req.faculty,
          createdAt: Number(req.createdAt),
          updatedAt: Number(req.updatedAt),
        });
      }
      setMyRequests(list.reverse());
    } catch {
      // Continue
    } finally {
      setLoadingRequests(false);
    }
  }, [contract, getReadContract, user, account]);

  useEffect(() => {
    loadPublishedResult();
    loadMyRequests();
  }, [loadPublishedResult, loadMyRequests]);

  const handleToggleSubject = (idx) => {
    setSelectedSubjects((prev) =>
      prev.includes(idx) ? prev.filter((i) => i !== idx) : [...prev, idx].sort((a, b) => a - b)
    );
  };

  const handleSubmitRequest = async (e) => {
    e.preventDefault();
    setError('');
    setSuccess('');
    setTxState({ status: 'pending' });
    setIsSubmitting(true);

    try {
      if (selectedSubjects.length === 0) {
        throw new Error('Please select at least one subject for revaluation.');
      }
      if (reason.trim().length < 10 || reason.trim().length > 200) {
        throw new Error('Reason must be between 10 and 200 characters.');
      }
      if (!isWindowOpen) {
        throw new Error('The revaluation window for this exam result has closed.');
      }

      const c = contract || (getWriteContract ? await getWriteContract() : null);
      if (!c) throw new Error('Contract not connected.');

      const tx = await c.requestRevaluation(examId.trim(), selectedSubjects, reason.trim());
      const receipt = await tx.wait();

      setTxState({
        status: 'confirmed',
        hash: receipt.hash,
        blockNumber: receipt.blockNumber,
        gasUsed: receipt.gasUsed,
      });

      setSuccess('Revaluation request submitted successfully. It is now awaiting examiner screening.');
      setReason('');
      setSelectedSubjects([]);
      await loadMyRequests();
    } catch (err) {
      setTxState(null);
      setError(mapContractError(err));
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleWithdraw = async (id) => {
    setError('');
    setSuccess('');
    setTxState({ status: 'pending' });
    setIsSubmitting(true);

    try {
      const c = contract || (getWriteContract ? await getWriteContract() : null);
      if (!c) throw new Error('Contract not connected.');

      const tx = await c.withdrawRevaluation(id);
      const receipt = await tx.wait();

      setTxState({
        status: 'confirmed',
        hash: receipt.hash,
        blockNumber: receipt.blockNumber,
        gasUsed: receipt.gasUsed,
      });

      setSuccess(`Revaluation request #${id} withdrawn successfully.`);
      await loadMyRequests();
    } catch (err) {
      setTxState(null);
      setError(mapContractError(err));
    } finally {
      setIsSubmitting(false);
    }
  };

  const loadHistory = async (id) => {
    if (activeHistoryId === id) {
      setActiveHistoryId(null);
      return;
    }
    setActiveHistoryId(id);
    if (historyMap[id]) return;

    try {
      const readContract = contract || (getReadContract ? await getReadContract() : null);
      if (!readContract) return;

      const hist = await readContract.getRevaluationHistory(id);
      setHistoryMap((prev) => ({
        ...prev,
        [id]: hist.map((h) => ({
          status: STATUS_LABELS[Number(h.status)],
          actor: h.actor,
          timestamp: Number(h.timestamp),
        })),
      }));
    } catch {
      // Continue
    }
  };

  const formatDate = (ts) => {
    if (!ts) return '-';
    return new Date(ts * 1000).toLocaleString();
  };

  return (
    <div className="page-content">
      <div className="section-header">
        <h1 className="page-title">Exam Result Revaluation</h1>
        <p className="section-description" style={{ color: 'var(--text-muted)', marginBottom: '20px' }}>
          Submit and track subject revaluation requests for published examination results within the authorized window.
        </p>
      </div>

      <ErrorMessage message={error} />
      <SuccessMessage message={success} />
      <TxPanel txState={txState} />

      {/* Submission Form Card */}
      <div className="card" style={{ marginBottom: '24px' }}>
        <div className="card__header">
          <h3>Request Revaluation</h3>
        </div>

        <div style={{ display: 'flex', gap: '12px', alignItems: 'flex-end', marginBottom: '20px' }}>
          <div className="form-group" style={{ marginBottom: 0, minWidth: '220px' }}>
            <label>Examination ID</label>
            <input
              type="text"
              value={examId}
              onChange={(e) => setExamId(e.target.value)}
              placeholder="e.g. SEM3-DEC2025"
            />
          </div>
          <button type="button" className="btn btn--secondary" onClick={loadPublishedResult}>
            Check Eligibility
          </button>
        </div>

        {!publishedResult ? (
          <div className="empty-state" style={{ padding: '20px' }}>
            No published examination result found for <strong>{examId}</strong>.
          </div>
        ) : (
          <div>
            {/* Window Banner */}
            <div
              style={{
                padding: '12px 16px',
                borderRadius: '6px',
                marginBottom: '20px',
                background: isWindowOpen ? '#f0fdf4' : '#fef2f2',
                border: `1px solid ${isWindowOpen ? '#bbf7d0' : '#fecaca'}`,
                color: isWindowOpen ? '#166534' : '#991b1b',
                fontSize: '13px',
              }}
            >
              <strong>Revaluation Window: </strong>
              {isWindowOpen ? (
                <span>Open until {windowDeadline ? windowDeadline.toLocaleString() : 'N/A'}.</span>
              ) : (
                <span>Closed on {windowDeadline ? windowDeadline.toLocaleString() : 'N/A'}. New requests are blocked.</span>
              )}
            </div>

            <form onSubmit={handleSubmitRequest} className="form">
              <div className="form-group">
                <label>Select Subjects for Revaluation *</label>
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(220px, 1fr))', gap: '10px', marginTop: '6px' }}>
                  {publishedResult.subjects.map((sub, idx) => (
                    <label
                      key={idx}
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        gap: '8px',
                        padding: '10px 12px',
                        border: '1px solid #e2e8f0',
                        borderRadius: '6px',
                        background: selectedSubjects.includes(idx) ? '#f8fafc' : '#ffffff',
                        cursor: isWindowOpen ? 'pointer' : 'not-allowed',
                      }}
                    >
                      <input
                        type="checkbox"
                        checked={selectedSubjects.includes(idx)}
                        onChange={() => handleToggleSubject(idx)}
                        disabled={!isWindowOpen || isSubmitting}
                      />
                      <span style={{ fontSize: '13px', fontWeight: 500 }}>
                        {sub} ({publishedResult.marks[idx]} / {publishedResult.maxMarks[idx]})
                      </span>
                    </label>
                  ))}
                </div>
              </div>

              <div className="form-group">
                <label style={{ display: 'flex', justifyContent: 'space-between' }}>
                  <span>Reason for Revaluation (10 to 200 characters) *</span>
                  <span style={{ fontSize: '11px', color: '#64748b' }}>{reason.length} / 200</span>
                </label>
                <textarea
                  rows="3"
                  placeholder="Specify question numbers or calculation discrepancy requiring academic review..."
                  value={reason}
                  onChange={(e) => setReason(e.target.value)}
                  maxLength={200}
                  required
                  disabled={!isWindowOpen || isSubmitting}
                />
              </div>

              <button
                type="submit"
                className="btn btn--primary"
                disabled={!isWindowOpen || isSubmitting || selectedSubjects.length === 0}
              >
                {isSubmitting ? 'Submitting...' : 'Submit Revaluation Request'}
              </button>
            </form>
          </div>
        )}
      </div>

      {/* My Requests Section */}
      <div className="card">
        <div className="card__header" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <h3>My Revaluation Requests</h3>
          <button type="button" className="btn btn--secondary btn--small" onClick={loadMyRequests}>
            Refresh
          </button>
        </div>

        {loadingRequests ? (
          <div className="empty-state"><span className="spinner"></span> Loading requests...</div>
        ) : myRequests.length === 0 ? (
          <div className="empty-state">You have not submitted any revaluation requests yet.</div>
        ) : (
          <div className="table-responsive">
            <table className="table">
              <thead>
                <tr>
                  <th>Req ID</th>
                  <th>Version</th>
                  <th>Subjects</th>
                  <th>Status</th>
                  <th>Submitted At</th>
                  <th>Timeline</th>
                  <th>Action</th>
                </tr>
              </thead>
              <tbody>
                {myRequests.map((req) => (
                  <React.Fragment key={req.id}>
                    <tr>
                      <td><strong>#{req.id}</strong></td>
                      <td>v{req.version}</td>
                      <td>
                        {req.subjectIndexes && publishedResult?.subjects
                          ? req.subjectIndexes.map((i) => publishedResult.subjects[i] || `Subject ${i}`).join(', ')
                          : `${req.subjectIndexes?.length || 0} subjects`}
                      </td>
                      <td>
                        <span className={`badge ${STATUS_BADGE_CLASSES[req.status] || 'badge--secondary'}`}>
                          {req.status}
                        </span>
                      </td>
                      <td>{formatDate(req.createdAt)}</td>
                      <td>
                        <button
                          type="button"
                          className="btn btn--secondary btn--small"
                          onClick={() => loadHistory(req.id)}
                        >
                          {activeHistoryId === req.id ? 'Hide Timeline' : 'View Timeline'}
                        </button>
                      </td>
                      <td>
                        {req.statusCode === 0 ? (
                          <button
                            type="button"
                            className="btn btn--danger btn--small"
                            onClick={() => handleWithdraw(req.id)}
                            disabled={isSubmitting}
                          >
                            Withdraw
                          </button>
                        ) : (
                          <span style={{ fontSize: '12px', color: '#94a3b8' }}>-</span>
                        )}
                      </td>
                    </tr>
                    {activeHistoryId === req.id && (
                      <tr>
                        <td colSpan="7" style={{ background: '#f8fafc', padding: '16px' }}>
                          <div style={{ fontWeight: 600, fontSize: '13px', marginBottom: '8px' }}>
                            Chain of Custody Timeline for Request #{req.id}
                          </div>
                          {!historyMap[req.id] ? (
                            <div style={{ color: '#64748b', fontSize: '12px' }}>Loading timeline...</div>
                          ) : historyMap[req.id].length === 0 ? (
                            <div style={{ color: '#64748b', fontSize: '12px' }}>No events recorded.</div>
                          ) : (
                            <div className="timeline">
                              {historyMap[req.id].map((h, i) => (
                                <div key={i} style={{ display: 'flex', gap: '12px', marginBottom: '8px', alignItems: 'center' }}>
                                  <span className={`badge ${STATUS_BADGE_CLASSES[h.status] || 'badge--secondary'}`} style={{ minWidth: '120px', textAlign: 'center' }}>
                                    {h.status}
                                  </span>
                                  <span style={{ fontSize: '12px' }}>
                                    <strong>Actor:</strong> {shortenAddress(h.actor)}
                                  </span>
                                  <span style={{ fontSize: '11px', color: '#64748b' }}>
                                    {formatDate(h.timestamp)}
                                  </span>
                                </div>
                              ))}
                            </div>
                          )}
                        </td>
                      </tr>
                    )}
                  </React.Fragment>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
