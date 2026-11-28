import React, { useState, useEffect, useCallback } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import { useWeb3 } from '../../context/Web3Context';
import { useAuth } from '../../context/AuthContext';
import { mapContractError } from '../../utils/crypto';
import { TxPanel, ErrorMessage, SuccessMessage } from '../../components/shared';
import { ArrowLeft, CheckCircle, XCircle, Undo2, ShieldCheck } from 'lucide-react';
import { ethers } from 'ethers';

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
  if (!addr || addr === '0x0000000000000000000000000000000000000000') return 'None';
  return addr.slice(0, 6) + '...' + addr.slice(-4);
}

export default function ExaminerRequestDetail() {
  const { id } = useParams();
  const reqId = parseInt(id, 10);
  const navigate = useNavigate();

  const { contract, getReadContract, getWriteContract, account } = useWeb3();
  const { user, authFetch } = useAuth();

  const [reqData, setReqData] = useState(null);
  const [studentInfo, setStudentInfo] = useState(null);
  const [classInfo, setClassInfo] = useState({ hash: '', label: '' });
  const [marksData, setMarksData] = useState({ subjects: [], currentMarks: [], maxMarks: [], proposedMarks: [] });
  const [passPercent, setPassPercent] = useState(40);
  const [history, setHistory] = useState([]);
  const [facultyList, setFacultyList] = useState([]);
  const [loading, setLoading] = useState(true);

  // Form states
  const [actionNote, setActionNote] = useState('');
  const [selectedFaculty, setSelectedFaculty] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [txState, setTxState] = useState(null);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');

  const loadDetails = useCallback(async () => {
    try {
      setLoading(true);
      setError('');
      const readContract = contract || (getReadContract ? await getReadContract() : null);
      if (!readContract) return;

      const req = await readContract.getRevaluation(reqId);
      const sNum = Number(req.status);
      const sStr = STATUS_LABELS[sNum];

      setReqData({
        id: Number(req.id),
        student: req.student,
        examiner: req.examiner,
        faculty: req.faculty,
        subjectIndexes: req.subjectIndexes.map((x) => Number(x)),
        reason: req.reason,
        status: sStr,
        statusCode: sNum,
        proposedHash: req.proposedHash,
        examinerNote: req.examinerNote,
        facultyRemarks: req.facultyRemarks,
        returnCount: Number(req.returnCount),
        version: Number(req.resultVersion),
        createdAt: Number(req.createdAt),
        updatedAt: Number(req.updatedAt),
      });

      // Student info
      const sUser = await readContract.getUser(req.student);
      setStudentInfo(sUser);

      // Student class
      const sClass = await readContract.getStudentClass(req.student);
      setClassInfo({ hash: sClass[0], label: sClass[1] });

      // Marks
      try {
        const m = await readContract.getRevaluationMarks(reqId);
        setMarksData({
          subjects: m.subjects,
          currentMarks: m.currentMarks.map((x) => Number(x)),
          maxMarks: m.maxMarks.map((x) => Number(x)),
          proposedMarks: m.proposedMarks.map((x) => Number(x)),
        });
        try {
          const pp = await readContract.passPercent();
          setPassPercent(Number(pp));
        } catch {}
      } catch {
        // Continue
      }

      // History
      const hist = await readContract.getRevaluationHistory(reqId);
      setHistory(
        hist.map((h) => ({
          status: STATUS_LABELS[Number(h.status)],
          actor: h.actor,
          timestamp: Number(h.timestamp),
        }))
      );

      // Load faculty list for screening dropdown
      try {
        const facRes = await authFetch(`/api/auth/faculty?classHash=${sClass[0]}`);
        if (facRes.ok) {
          const facData = await facRes.json();
          setFacultyList(facData.faculty || []);
          if (facData.faculty && facData.faculty.length > 0) {
            setSelectedFaculty(facData.faculty[0].wallet);
          }
        }
      } catch {
        // Fallback
      }
    } catch (err) {
      setError(mapContractError(err));
    } finally {
      setLoading(false);
    }
  }, [contract, getReadContract, reqId, authFetch]);

  useEffect(() => {
    loadDetails();
  }, [loadDetails]);

  // Screening: Accept & Forward
  const handleScreenAccept = async () => {
    setError('');
    setSuccess('');
    setTxState({ status: 'pending' });
    setIsSubmitting(true);

    try {
      if (!selectedFaculty || selectedFaculty === ethers.ZeroAddress) {
        throw new Error('Please select an active faculty member assigned to this class.');
      }
      if (actionNote.trim().length > 0 && (actionNote.trim().length < 10 || actionNote.trim().length > 200)) {
        throw new Error('Note must be between 10 and 200 characters if provided.');
      }

      const c = contract || (getWriteContract ? await getWriteContract() : null);
      if (!c) throw new Error('Contract not connected.');

      const tx = await c.screenRevaluation(reqId, true, selectedFaculty, actionNote.trim());
      const receipt = await tx.wait();

      setTxState({
        status: 'confirmed',
        hash: receipt.hash,
        blockNumber: receipt.blockNumber,
        gasUsed: receipt.gasUsed,
      });

      setSuccess(`Request #${reqId} screened and forwarded to faculty for review.`);
      setActionNote('');
      await loadDetails();
    } catch (err) {
      setTxState(null);
      setError(mapContractError(err));
    } finally {
      setIsSubmitting(false);
    }
  };

  // Screening: Reject
  const handleScreenReject = async () => {
    setError('');
    setSuccess('');
    setTxState({ status: 'pending' });
    setIsSubmitting(true);

    try {
      if (actionNote.trim().length < 10 || actionNote.trim().length > 200) {
        throw new Error('Rejection note is mandatory and must be between 10 and 200 characters.');
      }

      const c = contract || (getWriteContract ? await getWriteContract() : null);
      if (!c) throw new Error('Contract not connected.');

      const tx = await c.screenRevaluation(reqId, false, ethers.ZeroAddress, actionNote.trim());
      const receipt = await tx.wait();

      setTxState({
        status: 'confirmed',
        hash: receipt.hash,
        blockNumber: receipt.blockNumber,
        gasUsed: receipt.gasUsed,
      });

      setSuccess(`Request #${reqId} has been rejected.`);
      setActionNote('');
      await loadDetails();
    } catch (err) {
      setTxState(null);
      setError(mapContractError(err));
    } finally {
      setIsSubmitting(false);
    }
  };

  // Return to Faculty
  const handleReturnToFaculty = async () => {
    setError('');
    setSuccess('');
    setTxState({ status: 'pending' });
    setIsSubmitting(true);

    try {
      if (actionNote.trim().length < 10 || actionNote.trim().length > 200) {
        throw new Error('Return note is mandatory and must be between 10 and 200 characters.');
      }

      const c = contract || (getWriteContract ? await getWriteContract() : null);
      if (!c) throw new Error('Contract not connected.');

      const tx = await c.returnToFaculty(reqId, actionNote.trim());
      const receipt = await tx.wait();

      setTxState({
        status: 'confirmed',
        hash: receipt.hash,
        blockNumber: receipt.blockNumber,
        gasUsed: receipt.gasUsed,
      });

      setSuccess(`Request #${reqId} returned to faculty for reconsideration.`);
      setActionNote('');
      await loadDetails();
    } catch (err) {
      setTxState(null);
      setError(mapContractError(err));
    } finally {
      setIsSubmitting(false);
    }
  };

  // Finalize: Approve
  const handleFinalizeApprove = async () => {
    setError('');
    setSuccess('');
    setTxState({ status: 'pending' });
    setIsSubmitting(true);

    try {
      if (actionNote.trim().length < 10 || actionNote.trim().length > 200) {
        throw new Error('Finalization note is mandatory and must be between 10 and 200 characters.');
      }

      const c = contract || (getWriteContract ? await getWriteContract() : null);
      if (!c) throw new Error('Contract not connected.');

      const tx = await c.finalizeRevaluation(reqId, true, actionNote.trim());
      const receipt = await tx.wait();

      setTxState({
        status: 'confirmed',
        hash: receipt.hash,
        blockNumber: receipt.blockNumber,
        gasUsed: receipt.gasUsed,
      });

      setSuccess(`Request #${reqId} approved. A new version of the examination result has been published.`);
      setActionNote('');
      await loadDetails();
    } catch (err) {
      setTxState(null);
      setError(mapContractError(err));
    } finally {
      setIsSubmitting(false);
    }
  };

  // Finalize: Uphold
  const handleFinalizeUphold = async () => {
    setError('');
    setSuccess('');
    setTxState({ status: 'pending' });
    setIsSubmitting(true);

    try {
      if (actionNote.trim().length < 10 || actionNote.trim().length > 200) {
        throw new Error('Finalization note is mandatory and must be between 10 and 200 characters.');
      }

      const c = contract || (getWriteContract ? await getWriteContract() : null);
      if (!c) throw new Error('Contract not connected.');

      const tx = await c.finalizeRevaluation(reqId, false, actionNote.trim());
      const receipt = await tx.wait();

      setTxState({
        status: 'confirmed',
        hash: receipt.hash,
        blockNumber: receipt.blockNumber,
        gasUsed: receipt.gasUsed,
      });

      setSuccess(`Request #${reqId} finalized as Upheld. Current marks remain unchanged.`);
      setActionNote('');
      await loadDetails();
    } catch (err) {
      setTxState(null);
      setError(mapContractError(err));
    } finally {
      setIsSubmitting(false);
    }
  };

  const formatDate = (ts) => {
    if (!ts) return '-';
    return new Date(ts * 1000).toLocaleString();
  };

  if (loading) {
    return <div className="page-content"><div className="empty-state"><span className="spinner"></span> Loading request details...</div></div>;
  }

  if (!reqData) {
    return (
      <div className="page-content">
        <ErrorMessage message={error || 'Request not found or access denied.'} />
        <button type="button" className="btn btn--secondary" onClick={() => navigate('/examiner/queue')}>
          Back to Queues
        </button>
      </div>
    );
  }

  const isChangeRecommended = reqData.proposedHash !== ethers.ZeroHash;

  return (
    <div className="page-content">
      <div style={{ marginBottom: '16px' }}>
        <button
          type="button"
          className="btn btn--secondary btn--small"
          onClick={() => navigate('/examiner/queue')}
          style={{ display: 'inline-flex', alignItems: 'center', gap: '6px' }}
        >
          <ArrowLeft size={14} /> Back to Queues
        </button>
      </div>

      <div className="section-header" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start' }}>
        <div>
          <h1 className="page-title" style={{ margin: 0, marginBottom: '6px' }}>Revaluation Request #{reqData.id}</h1>
          <p className="section-description">
            Class: <strong>{classInfo.label || 'N/A'}</strong> | Student Roll No: <strong>{studentInfo?.id || shortenAddress(reqData.student)}</strong> ({studentInfo?.name || 'Student'})
          </p>
        </div>
        <span className={`badge ${STATUS_BADGE_CLASSES[reqData.status] || 'badge--secondary'}`} style={{ fontSize: '14px', padding: '6px 14px' }}>
          {reqData.status}
        </span>
      </div>

      <ErrorMessage message={error} />
      <SuccessMessage message={success} />
      <TxPanel txState={txState} />

      {/* Overview Cards */}
      <div className="grid grid--2" style={{ marginBottom: '24px' }}>
        <div className="card">
          <div className="card__header">
            <h3>Request Metadata</h3>
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '12px', fontSize: '13px' }}>
            <div><strong>Version:</strong> v{reqData.version}</div>
            <div><strong>Assigned Faculty:</strong> {shortenAddress(reqData.faculty)}</div>
            <div><strong>Assigned Examiner:</strong> {shortenAddress(reqData.examiner)}</div>
            <div><strong>Return Count:</strong> {reqData.returnCount} / 1</div>
            <div><strong>Submitted:</strong> {formatDate(reqData.createdAt)}</div>
            <div><strong>Last Updated:</strong> {formatDate(reqData.updatedAt)}</div>
          </div>

          <div style={{ marginTop: '16px' }}>
            <div style={{ fontSize: '12px', fontWeight: 600, color: '#475569', marginBottom: '4px' }}>
              Student Reason:
            </div>
            <div style={{ background: '#f8fafc', padding: '10px 12px', borderRadius: '6px', fontSize: '13px', border: '1px solid #e2e8f0' }}>
              {reqData.reason}
            </div>
          </div>
        </div>

        {/* Faculty Review Findings (if available) */}
        <div className="card">
          <div className="card__header">
            <h3>Faculty Academic Assessment</h3>
          </div>
          {reqData.statusCode < 3 ? (
            <p style={{ color: '#64748b', fontSize: '13px' }}>
              Faculty evaluation has not been submitted yet.
            </p>
          ) : (
            <div>
              <div style={{ marginBottom: '12px' }}>
                <span className={`badge ${isChangeRecommended ? 'badge--warning' : 'badge--secondary'}`} style={{ fontSize: '13px' }}>
                  {isChangeRecommended ? 'Change Recommended' : 'No Change Recommended'}
                </span>
              </div>
              <div>
                <div style={{ fontSize: '12px', fontWeight: 600, color: '#475569', marginBottom: '4px' }}>
                  Faculty Remarks:
                </div>
                <div style={{ background: '#f8fafc', padding: '10px 12px', borderRadius: '6px', fontSize: '13px', border: '1px solid #e2e8f0' }}>
                  {reqData.facultyRemarks || 'No remarks provided.'}
                </div>
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Marks Comparison Table */}
      <div className="card" style={{ marginBottom: '24px' }}>
        <div className="card__header">
          <h3>Subject Marks Comparison</h3>
        </div>
        <p style={{ fontSize: '12px', color: '#64748b', marginBottom: '12px' }}>
          Architectural Notice: In accordance with least-privilege student privacy rules, underlying marks are accessed strictly in the context of this assigned revaluation request.
        </p>

        {marksData.currentMarks.length > 0 && (
          <div style={{ display: 'flex', gap: '20px', padding: '10px 14px', background: '#f8fafc', borderRadius: '6px', marginBottom: '16px', fontSize: '13px' }}>
            <div>
              <span style={{ color: '#64748b', marginRight: '6px' }}>Current Outcome:</span>
              <span className={`badge ${marksData.currentMarks.every((m, i) => m > 0 && (m * 100 >= marksData.maxMarks[i] * passPercent)) ? 'badge--success' : 'badge--error'}`}>
                {marksData.currentMarks.every((m, i) => m > 0 && (m * 100 >= marksData.maxMarks[i] * passPercent)) ? 'Pass' : 'Fail'}
              </span>
            </div>
            <div>
              <span style={{ color: '#64748b', marginRight: '6px' }}>Proposed Outcome:</span>
              <span className={`badge ${marksData.currentMarks.map((m, i) => { const pIdx = reqData.subjectIndexes.indexOf(i); return pIdx >= 0 && marksData.proposedMarks.length > pIdx ? marksData.proposedMarks[pIdx] : m; }).every((m, i) => m > 0 && (m * 100 >= marksData.maxMarks[i] * passPercent)) ? 'badge--success' : 'badge--error'}`}>
                {marksData.currentMarks.map((m, i) => { const pIdx = reqData.subjectIndexes.indexOf(i); return pIdx >= 0 && marksData.proposedMarks.length > pIdx ? marksData.proposedMarks[pIdx] : m; }).every((m, i) => m > 0 && (m * 100 >= marksData.maxMarks[i] * passPercent)) ? 'Pass' : 'Fail'}
              </span>
            </div>
          </div>
        )}

        <div className="table-responsive">
          <table className="table">
            <thead>
              <tr>
                <th>Subject Name</th>
                <th>Under Review?</th>
                <th>Current Mark</th>
                <th>Current Result</th>
                <th>Max Mark</th>
                <th>Faculty Proposed Mark</th>
                <th>Proposed Result</th>
              </tr>
            </thead>
            <tbody>
              {marksData.subjects.map((sub, idx) => {
                const isUnderReview = reqData.subjectIndexes.includes(idx);
                const pIdx = reqData.subjectIndexes.indexOf(idx);
                const proposedVal = pIdx >= 0 && marksData.proposedMarks.length > pIdx ? marksData.proposedMarks[pIdx] : null;
                const isDifferent = proposedVal !== null && proposedVal !== marksData.currentMarks[idx];
                const curSubPass = marksData.currentMarks[idx] > 0 && (marksData.currentMarks[idx] * 100 >= marksData.maxMarks[idx] * passPercent);
                const propSubPass = proposedVal !== null ? proposedVal > 0 && (proposedVal * 100 >= marksData.maxMarks[idx] * passPercent) : curSubPass;

                return (
                  <tr key={idx} style={{ background: isUnderReview ? '#f8fafc' : 'transparent' }}>
                    <td><strong>{sub}</strong></td>
                    <td>
                      {isUnderReview ? (
                        <span className="badge badge--warning">Requested</span>
                      ) : (
                        <span style={{ color: '#94a3b8', fontSize: '12px' }}>Not in scope</span>
                      )}
                    </td>
                    <td>{marksData.currentMarks[idx]}</td>
                    <td>
                      <span className={`badge ${curSubPass ? 'badge--success' : 'badge--error'}`}>
                        {curSubPass ? 'Pass' : 'Fail'}
                      </span>
                    </td>
                    <td>{marksData.maxMarks[idx]}</td>
                    <td>
                      {proposedVal !== null ? (
                        <span style={{ fontWeight: isDifferent ? 700 : 400, color: isDifferent ? '#16a34a' : '#1e293b' }}>
                          {proposedVal} {isDifferent && '(Revised)'}
                        </span>
                      ) : (
                        <span style={{ color: '#94a3b8' }}>-</span>
                      )}
                    </td>
                    <td>
                      {proposedVal !== null ? (
                        <span className={`badge ${propSubPass ? 'badge--success' : 'badge--error'}`}>
                          {propSubPass ? 'Pass' : 'Fail'}
                        </span>
                      ) : (
                        <span style={{ color: '#94a3b8' }}>-</span>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      {/* Examiner Action Panels */}
      {reqData.statusCode === 0 && (
        <div className="card" style={{ marginBottom: '24px', borderLeft: '4px solid #f59e0b' }}>
          <div className="card__header">
            <h3>Initial Screening Decision</h3>
          </div>
          <p style={{ fontSize: '13px', color: '#475569', marginBottom: '16px' }}>
            Screen this request. You can either accept and forward it to an assigned faculty member for academic review, or reject it with a mandatory note.
          </p>

          <div className="form">
            <div className="form-group">
              <label>Assign to Faculty Member (for Accept & Forward) *</label>
              {facultyList.length === 0 ? (
                <div style={{ color: '#ef4444', fontSize: '13px' }}>
                  No active faculty found assigned to class {classInfo.label}. Please verify faculty assignments with administrator.
                </div>
              ) : (
                <select
                  value={selectedFaculty}
                  onChange={(e) => setSelectedFaculty(e.target.value)}
                  disabled={isSubmitting}
                >
                  {facultyList.map((f, i) => (
                    <option key={i} value={f.wallet}>
                      {f.name} ({f.id}) - {shortenAddress(f.wallet)}
                    </option>
                  ))}
                </select>
              )}
            </div>

            <div className="form-group">
              <label style={{ display: 'flex', justifyContent: 'space-between' }}>
                <span>Screening Note (Mandatory for rejection, 10 to 200 characters) *</span>
                <span style={{ fontSize: '11px', color: '#64748b' }}>{actionNote.length} / 200</span>
              </label>
              <textarea
                rows="3"
                placeholder="Enter justification for screening decision..."
                value={actionNote}
                onChange={(e) => setActionNote(e.target.value)}
                maxLength={200}
                disabled={isSubmitting}
              />
            </div>

            <div style={{ display: 'flex', gap: '12px' }}>
              <button
                type="button"
                className="btn btn--primary"
                onClick={handleScreenAccept}
                disabled={isSubmitting || facultyList.length === 0}
              >
                Accept and Forward to Faculty
              </button>
              <button
                type="button"
                className="btn btn--danger"
                onClick={handleScreenReject}
                disabled={isSubmitting || actionNote.trim().length < 10}
              >
                Reject Request
              </button>
            </div>
          </div>
        </div>
      )}

      {reqData.statusCode === 3 && (
        <div className="card" style={{ marginBottom: '24px', borderLeft: '4px solid #3b82f6' }}>
          <div className="card__header">
            <h3>Finalization Decision</h3>
          </div>
          <p style={{ fontSize: '13px', color: '#475569', marginBottom: '16px' }}>
            Faculty evaluation complete. Choose to approve the proposed marks (appending a new result version), uphold original marks, or return to faculty for clarification.
          </p>

          <div className="form">
            <div className="form-group">
              <label style={{ display: 'flex', justifyContent: 'space-between' }}>
                <span>Examiner Note (Mandatory for all finalization decisions, 10 to 200 characters) *</span>
                <span style={{ fontSize: '11px', color: '#64748b' }}>{actionNote.length} / 200</span>
              </label>
              <textarea
                rows="3"
                placeholder="Enter formal note documenting final evaluation outcome..."
                value={actionNote}
                onChange={(e) => setActionNote(e.target.value)}
                maxLength={200}
                disabled={isSubmitting}
              />
            </div>

            <div style={{ display: 'flex', gap: '12px', flexWrap: 'wrap' }}>
              <button
                type="button"
                className="btn btn--success"
                onClick={handleFinalizeApprove}
                disabled={isSubmitting || !isChangeRecommended || actionNote.trim().length < 10}
                title={!isChangeRecommended ? 'Change must be recommended by faculty to approve' : ''}
              >
                Approve & Publish Version
              </button>
              <button
                type="button"
                className="btn btn--secondary"
                onClick={handleFinalizeUphold}
                disabled={isSubmitting || actionNote.trim().length < 10}
              >
                Uphold Original Marks
              </button>
              {reqData.returnCount === 0 && (
                <button
                  type="button"
                  className="btn btn--warning"
                  onClick={handleReturnToFaculty}
                  disabled={isSubmitting || actionNote.trim().length < 10}
                >
                  Return to Faculty
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Chain of Custody History */}
      <div className="card">
        <div className="card__header">
          <h3>Chain of Custody Timeline</h3>
        </div>
        <div className="timeline" style={{ marginTop: '12px' }}>
          {history.map((h, i) => (
            <div key={i} style={{ display: 'flex', gap: '12px', marginBottom: '12px', alignItems: 'center' }}>
              <span className={`badge ${STATUS_BADGE_CLASSES[h.status] || 'badge--secondary'}`} style={{ minWidth: '130px', textAlign: 'center' }}>
                {h.status}
              </span>
              <span style={{ fontSize: '13px' }}>
                <strong>Actor:</strong> {shortenAddress(h.actor)}
              </span>
              <span style={{ fontSize: '12px', color: '#64748b' }}>
                {formatDate(h.timestamp)}
              </span>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
