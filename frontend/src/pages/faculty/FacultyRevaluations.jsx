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
  WithFaculty: 'badge--info',
  ReturnedToFaculty: 'badge--warning',
};

function shortenAddress(addr) {
  if (!addr) return '';
  return addr.slice(0, 6) + '...' + addr.slice(-4);
}

export default function FacultyRevaluations() {
  const { contract, getReadContract, getWriteContract, account } = useWeb3();
  const { user } = useAuth();

  const [assignedRequests, setAssignedRequests] = useState([]);
  const [selectedReq, setSelectedReq] = useState(null);
  const [reqMarks, setReqMarks] = useState({ subjects: [], currentMarks: [], maxMarks: [] });
  const [reqPassPercent, setReqPassPercent] = useState(40);
  const [revisedMarks, setRevisedMarks] = useState({});
  const [changeRecommended, setChangeRecommended] = useState(false);
  const [remarks, setRemarks] = useState('');

  const [loading, setLoading] = useState(true);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [txState, setTxState] = useState(null);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');

  const loadRequests = useCallback(async () => {
    try {
      setLoading(true);
      setError('');
      const readContract = contract || (getReadContract ? await getReadContract() : null);
      if (!readContract || !user) return;

      const facultyWallet = user.wallet || account;
      const list = [];

      // Fetch WithFaculty (status 2) and ReturnedToFaculty (status 4)
      for (const st of [2, 4]) {
        try {
          const [ids] = await readContract.getFacultyQueue(facultyWallet, st, 0, 25);
          for (const idBn of ids) {
            const req = await readContract.getRevaluation(idBn);
            const studentUser = await readContract.getUser(req.student);
            const sClass = await readContract.getStudentClass(req.student);

            list.push({
              id: Number(req.id),
              studentWallet: req.student,
              studentRollNo: studentUser.id || shortenAddress(req.student),
              studentName: studentUser.name || 'Student',
              className: sClass[1] || '',
              subjectIndexes: req.subjectIndexes.map((x) => Number(x)),
              reason: req.reason,
              examinerNote: req.examinerNote,
              returnCount: Number(req.returnCount),
              status: STATUS_LABELS[Number(req.status)],
              statusCode: Number(req.status),
              createdAt: Number(req.createdAt),
              updatedAt: Number(req.updatedAt),
            });
          }
        } catch {
          // Continue
        }
      }

      setAssignedRequests(list);
    } catch (err) {
      setError(mapContractError(err));
    } finally {
      setLoading(false);
    }
  }, [contract, getReadContract, user, account]);

  useEffect(() => {
    loadRequests();
  }, [loadRequests]);

  const handleSelectRequest = async (req) => {
    setSelectedReq(req);
    setError('');
    setSuccess('');
    setRemarks('');
    setChangeRecommended(false);
    setRevisedMarks({});

    try {
      const readContract = contract || (getReadContract ? await getReadContract() : null);
      if (readContract) {
        const m = await readContract.getRevaluationMarks(req.id);
        const marksObj = {
          subjects: m.subjects,
          currentMarks: m.currentMarks.map((x) => Number(x)),
          maxMarks: m.maxMarks.map((x) => Number(x)),
        };
        setReqMarks(marksObj);

        try {
          const pp = await readContract.passPercent();
          setReqPassPercent(Number(pp));
        } catch {}

        // Pre-fill revised marks with current marks
        const initial = {};
        req.subjectIndexes.forEach((idx) => {
          initial[idx] = marksObj.currentMarks[idx];
        });
        setRevisedMarks(initial);
      }
    } catch (err) {
      setError(mapContractError(err));
    }
  };

  const handleMarkChange = (idx, value) => {
    const val = parseInt(value, 10);
    setRevisedMarks((prev) => ({
      ...prev,
      [idx]: isNaN(val) ? '' : val,
    }));
  };

  const handleSubmitReview = async (e) => {
    e.preventDefault();
    if (!selectedReq) return;

    setError('');
    setSuccess('');
    setTxState({ status: 'pending' });
    setIsSubmitting(true);

    try {
      if (remarks.trim().length < 10 || remarks.trim().length > 200) {
        throw new Error('Remarks must be between 10 and 200 characters.');
      }

      let proposedArray = [];
      if (changeRecommended) {
        let hasAnyDifference = false;
        for (const idx of selectedReq.subjectIndexes) {
          const proposed = revisedMarks[idx];
          const max = reqMarks.maxMarks[idx];
          const curr = reqMarks.currentMarks[idx];

          if (proposed === '' || proposed === undefined || proposed === null) {
            throw new Error(`Please enter revised marks for ${reqMarks.subjects[idx]}.`);
          }
          if (proposed < 0 || proposed > max) {
            throw new Error(`Marks for ${reqMarks.subjects[idx]} must be between 0 and ${max}.`);
          }
          if (proposed !== curr) {
            hasAnyDifference = true;
          }
          proposedArray.push(proposed);
        }

        if (!hasAnyDifference) {
          throw new Error('You selected "Recommend Change", but all proposed marks match the current marks. If no marks changed, select "No Change Recommended".');
        }
      } else {
        proposedArray = [];
      }

      const c = contract || (getWriteContract ? await getWriteContract() : null);
      if (!c) throw new Error('Contract not connected.');

      const tx = await c.submitFacultyReview(
        selectedReq.id,
        changeRecommended,
        proposedArray,
        remarks.trim()
      );
      const receipt = await tx.wait();

      setTxState({
        status: 'confirmed',
        hash: receipt.hash,
        blockNumber: receipt.blockNumber,
        gasUsed: receipt.gasUsed,
      });

      setSuccess(`Faculty evaluation for Request #${selectedReq.id} submitted successfully.`);
      setSelectedReq(null);
      await loadRequests();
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

  return (
    <div className="page-content">
      <div className="section-header">
        <h1 className="page-title">Revaluation Reviews</h1>
        <p className="section-description" style={{ color: 'var(--text-muted)', marginBottom: '20px' }}>
          Review examination answer scripts assigned to you for revaluation. Propose mark revisions or confirm existing marks with formal remarks.
        </p>
      </div>

      <ErrorMessage error={error} />
      <SuccessMessage message={success} />
      <TxPanel tx={txState} />

      <div className="grid grid--2">
        {/* Left: Queue List */}
        <div className="card">
          <div className="card__header" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <h3>Assigned Requests ({assignedRequests.length})</h3>
            <button type="button" className="btn btn--secondary btn--small" onClick={loadRequests}>
              Refresh
            </button>
          </div>

          {loading ? (
            <div className="empty-state"><span className="spinner"></span> Loading assigned requests...</div>
          ) : assignedRequests.length === 0 ? (
            <div className="empty-state">No revaluation requests currently assigned to you.</div>
          ) : (
            <div className="table-responsive">
              <table className="table">
                <thead>
                  <tr>
                    <th>Req ID</th>
                    <th>Student Roll No</th>
                    <th>Class</th>
                    <th>Status</th>
                    <th>Action</th>
                  </tr>
                </thead>
                <tbody>
                  {assignedRequests.map((r) => {
                    const isSelected = selectedReq?.id === r.id;
                    return (
                      <tr key={r.id} style={{ background: isSelected ? '#f1f5f9' : 'transparent' }}>
                        <td><strong>#{r.id}</strong></td>
                        <td><strong>{r.studentRollNo}</strong></td>
                        <td>{r.className}</td>
                        <td>
                          <span className={`badge ${STATUS_BADGE_CLASSES[r.status] || 'badge--secondary'}`}>
                            {r.status}
                          </span>
                        </td>
                        <td>
                          <button
                            type="button"
                            className="btn btn--primary btn--small"
                            onClick={() => handleSelectRequest(r)}
                          >
                            Review
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>

        {/* Right: Review Form */}
        <div className="card">
          <div className="card__header">
            <h3>{selectedReq ? `Evaluating Request #${selectedReq.id}` : 'Evaluation Form'}</h3>
          </div>

          {!selectedReq ? (
            <div className="empty-state" style={{ padding: '32px' }}>
              Select a revaluation request from the left to view answer script details and submit marks.
            </div>
          ) : (
            <form onSubmit={handleSubmitReview} className="form">
              <div style={{ background: '#f8fafc', padding: '12px', borderRadius: '6px', marginBottom: '16px', fontSize: '13px' }}>
                <div><strong>Student:</strong> {selectedReq.studentName} ({selectedReq.studentRollNo})</div>
                <div><strong>Class:</strong> {selectedReq.className}</div>
                {selectedReq.returnCount > 0 && selectedReq.examinerNote && (
                  <div style={{ marginTop: '8px', color: '#b45309', background: '#fef3c7', padding: '8px 10px', borderRadius: '4px' }}>
                    <strong>Examiner Clarification Note:</strong> {selectedReq.examinerNote}
                  </div>
                )}
                <div style={{ marginTop: '8px' }}>
                  <strong>Student Reason:</strong> {selectedReq.reason}
                </div>
              </div>

              {/* Decision Toggle */}
              <div className="form-group">
                <label>Academic Recommendation *</label>
                <div style={{ display: 'flex', gap: '16px', marginTop: '6px' }}>
                  <label style={{ display: 'flex', alignItems: 'center', gap: '6px', cursor: 'pointer' }}>
                    <input
                      type="radio"
                      name="decision"
                      checked={!changeRecommended}
                      onChange={() => setChangeRecommended(false)}
                      disabled={isSubmitting}
                    />
                    <span style={{ fontSize: '13px', fontWeight: 500 }}>No Change Recommended (Confirm Original)</span>
                  </label>
                  <label style={{ display: 'flex', alignItems: 'center', gap: '6px', cursor: 'pointer' }}>
                    <input
                      type="radio"
                      name="decision"
                      checked={changeRecommended}
                      onChange={() => setChangeRecommended(true)}
                      disabled={isSubmitting}
                    />
                    <span style={{ fontSize: '13px', fontWeight: 500 }}>Recommend Change (Submit Revised Marks)</span>
                  </label>
                </div>
              </div>

              {/* Marks Inputs */}
              <div style={{ marginBottom: '16px' }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '8px' }}>
                  <label style={{ fontSize: '13px', fontWeight: 600, margin: 0 }}>
                    Requested Subjects & Marks
                  </label>
                  {reqMarks.currentMarks.length > 0 && (
                    <div style={{ display: 'flex', gap: '12px', fontSize: '12px' }}>
                      <span>Current: <strong className={`badge ${reqMarks.currentMarks.every((m, i) => m > 0 && (m * 100 >= reqMarks.maxMarks[i] * reqPassPercent)) ? 'badge--success' : 'badge--error'}`}>{reqMarks.currentMarks.every((m, i) => m > 0 && (m * 100 >= reqMarks.maxMarks[i] * reqPassPercent)) ? 'Pass' : 'Fail'}</strong></span>
                      <span>Proposed: <strong className={`badge ${reqMarks.currentMarks.map((m, i) => changeRecommended && revisedMarks[i] !== undefined && revisedMarks[i] !== '' ? Number(revisedMarks[i]) : m).every((m, i) => m > 0 && (m * 100 >= reqMarks.maxMarks[i] * reqPassPercent)) ? 'badge--success' : 'badge--error'}`}>{reqMarks.currentMarks.map((m, i) => changeRecommended && revisedMarks[i] !== undefined && revisedMarks[i] !== '' ? Number(revisedMarks[i]) : m).every((m, i) => m > 0 && (m * 100 >= reqMarks.maxMarks[i] * reqPassPercent)) ? 'Pass' : 'Fail'}</strong></span>
                    </div>
                  )}
                </div>
                {selectedReq.subjectIndexes.map((subIdx) => {
                  const subName = reqMarks.subjects[subIdx] || `Subject ${subIdx}`;
                  const currentM = reqMarks.currentMarks[subIdx];
                  const maxM = reqMarks.maxMarks[subIdx];
                  const revM = revisedMarks[subIdx] !== undefined ? revisedMarks[subIdx] : currentM;
                  const curSubPass = currentM > 0 && (currentM * 100 >= maxM * reqPassPercent);
                  const revSubPass = revM > 0 && (Number(revM) * 100 >= maxM * reqPassPercent);

                  return (
                    <div
                      key={subIdx}
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        padding: '10px 12px',
                        border: '1px solid #e2e8f0',
                        borderRadius: '6px',
                        marginBottom: '8px',
                        background: '#ffffff',
                      }}
                    >
                      <div>
                        <div style={{ fontWeight: 600, fontSize: '13px' }}>{subName}</div>
                        <div style={{ fontSize: '12px', color: '#64748b' }}>
                          Current Mark: <strong>{currentM}</strong> / {maxM} ({curSubPass ? 'Pass' : 'Fail'})
                        </div>
                      </div>

                      {changeRecommended ? (
                        <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                          <label style={{ fontSize: '12px', color: '#475569' }}>Revised Mark:</label>
                          <input
                            type="number"
                            min="0"
                            max={maxM}
                            value={revisedMarks[subIdx] !== undefined ? revisedMarks[subIdx] : ''}
                            onChange={(e) => handleMarkChange(subIdx, e.target.value)}
                            style={{ width: '80px', padding: '6px 8px', fontSize: '13px' }}
                            required
                            disabled={isSubmitting}
                          />
                          <span className={`badge ${revSubPass ? 'badge--success' : 'badge--error'}`}>
                            {revSubPass ? 'Pass' : 'Fail'}
                          </span>
                        </div>
                      ) : (
                        <div style={{ fontSize: '12px', color: '#64748b' }}>Retaining: {currentM} ({curSubPass ? 'Pass' : 'Fail'})</div>
                      )}
                    </div>
                  );
                })}
              </div>

              {/* Remarks */}
              <div className="form-group">
                <label style={{ display: 'flex', justifyContent: 'space-between' }}>
                  <span>Faculty Remarks (10 to 200 characters) *</span>
                  <span style={{ fontSize: '11px', color: '#64748b' }}>{remarks.length} / 200</span>
                </label>
                <textarea
                  rows="3"
                  placeholder="Document specific questions re-evaluated, recount details, or reasons for no change..."
                  value={remarks}
                  onChange={(e) => setRemarks(e.target.value)}
                  maxLength={200}
                  required
                  disabled={isSubmitting}
                />
              </div>

              <div style={{ display: 'flex', gap: '10px' }}>
                <button
                  type="submit"
                  className="btn btn--primary"
                  disabled={isSubmitting || remarks.trim().length < 10}
                >
                  {isSubmitting ? 'Submitting Review...' : 'Submit Faculty Review'}
                </button>
                <button
                  type="button"
                  className="btn btn--secondary"
                  onClick={() => setSelectedReq(null)}
                  disabled={isSubmitting}
                >
                  Cancel
                </button>
              </div>
            </form>
          )}
        </div>
      </div>
    </div>
  );
}
