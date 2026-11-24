import React, { useState, useEffect, useCallback } from 'react';
import { useWeb3 } from '../../context/Web3Context';
import { useAuth } from '../../context/AuthContext';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { mapContractError } from '../../utils/crypto';
import { ErrorMessage } from '../../components/shared';

function shortenAddress(addr) {
  if (!addr || addr === '0x0000000000000000000000000000000000000000') return '-';
  return addr.slice(0, 6) + '...' + addr.slice(-4);
}

export default function ExaminerQueue() {
  const { contract, getReadContract, account } = useWeb3();
  const { user } = useAuth();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();

  const activeTab = searchParams.get('tab') === 'reviewed' ? 'reviewed' : 'submitted';

  const [submittedList, setSubmittedList] = useState([]);
  const [reviewedList, setReviewedList] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const loadQueues = useCallback(async () => {
    try {
      setLoading(true);
      setError('');
      const readContract = contract || (getReadContract ? await getReadContract() : null);
      if (!readContract || !user) return;

      const examinerWallet = account || user.wallet;

      // 1. Fetch Submitted queue (status 0)
      const sub = [];
      try {
        const [subIds] = await readContract.getExaminerQueue(examinerWallet, 0, 0, 25);
        for (const idBn of subIds) {
          const req = await readContract.getRevaluation(idBn);
          const studentUser = await readContract.getUser(req.student);
          sub.push({
            id: Number(req.id),
            studentWallet: req.student,
            studentRollNo: studentUser.id || shortenAddress(req.student),
            studentName: studentUser.name || 'Student',
            version: Number(req.resultVersion),
            subjectCount: req.subjectIndexes.length,
            reason: req.reason,
            createdAt: Number(req.createdAt),
          });
        }
      } catch {
        // Fallback
      }
      setSubmittedList(sub);

      // 2. Fetch FacultyReviewed queue (status 3)
      const rev = [];
      try {
        const [revIds] = await readContract.getExaminerQueue(examinerWallet, 3, 0, 25);
        for (const idBn of revIds) {
          const req = await readContract.getRevaluation(idBn);
          const studentUser = await readContract.getUser(req.student);
          rev.push({
            id: Number(req.id),
            studentWallet: req.student,
            studentRollNo: studentUser.id || shortenAddress(req.student),
            studentName: studentUser.name || 'Student',
            version: Number(req.resultVersion),
            subjectCount: req.subjectIndexes.length,
            proposedChange: req.proposedHash !== '0x0000000000000000000000000000000000000000000000000000000000000000',
            facultyRemarks: req.facultyRemarks,
            updatedAt: Number(req.updatedAt),
          });
        }
      } catch {
        // Fallback
      }
      setReviewedList(rev);
    } catch (err) {
      setError(mapContractError(err));
    } finally {
      setLoading(false);
    }
  }, [contract, getReadContract, user, account]);

  useEffect(() => {
    loadQueues();
  }, [loadQueues]);

  const setTab = (tab) => {
    setSearchParams({ tab });
  };

  const formatDate = (ts) => {
    if (!ts) return '-';
    return new Date(ts * 1000).toLocaleString();
  };

  return (
    <div className="page-content">
      <div className="section-header">
        <h2>Examiner Review Queues</h2>
        <p className="section-description">
          Process requests awaiting initial screening or review and finalize completed faculty assessments.
        </p>
      </div>

      <ErrorMessage message={error} />

      {/* Tab Switcher */}
      <div style={{ display: 'flex', gap: '8px', borderBottom: '1px solid #e2e8f0', marginBottom: '24px' }}>
        <button
          type="button"
          onClick={() => setTab('submitted')}
          style={{
            padding: '10px 20px',
            border: 'none',
            background: 'none',
            borderBottom: activeTab === 'submitted' ? '2px solid #2563eb' : '2px solid transparent',
            color: activeTab === 'submitted' ? '#2563eb' : '#64748b',
            fontWeight: activeTab === 'submitted' ? 600 : 500,
            cursor: 'pointer',
            fontSize: '14px',
          }}
        >
          Awaiting Screening ({submittedList.length})
        </button>
        <button
          type="button"
          onClick={() => setTab('reviewed')}
          style={{
            padding: '10px 20px',
            border: 'none',
            background: 'none',
            borderBottom: activeTab === 'reviewed' ? '2px solid #2563eb' : '2px solid transparent',
            color: activeTab === 'reviewed' ? '#2563eb' : '#64748b',
            fontWeight: activeTab === 'reviewed' ? 600 : 500,
            cursor: 'pointer',
            fontSize: '14px',
          }}
        >
          Awaiting Finalization ({reviewedList.length})
        </button>
      </div>

      {/* Queue Tables */}
      <div className="card">
        {loading ? (
          <div className="empty-state"><span className="spinner"></span> Loading queue records...</div>
        ) : activeTab === 'submitted' ? (
          submittedList.length === 0 ? (
            <div className="empty-state">No requests currently awaiting screening.</div>
          ) : (
            <div className="table-responsive">
              <table className="table">
                <thead>
                  <tr>
                    <th>Req ID</th>
                    <th>Student Roll No</th>
                    <th>Name</th>
                    <th>Version</th>
                    <th>Requested Subjects</th>
                    <th>Submitted At</th>
                    <th>Action</th>
                  </tr>
                </thead>
                <tbody>
                  {submittedList.map((r) => (
                    <tr key={r.id}>
                      <td><strong>#{r.id}</strong></td>
                      <td><strong>{r.studentRollNo}</strong></td>
                      <td>{r.studentName}</td>
                      <td>v{r.version}</td>
                      <td>{r.subjectCount} subject(s)</td>
                      <td>{formatDate(r.createdAt)}</td>
                      <td>
                        <button
                          type="button"
                          className="btn btn--primary btn--small"
                          onClick={() => navigate(`/examiner/request/${r.id}`)}
                        >
                          Screen Request
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )
        ) : reviewedList.length === 0 ? (
          <div className="empty-state">No faculty reviews currently awaiting finalization.</div>
        ) : (
          <div className="table-responsive">
            <table className="table">
              <thead>
                <tr>
                  <th>Req ID</th>
                  <th>Student Roll No</th>
                  <th>Name</th>
                  <th>Faculty Recommendation</th>
                  <th>Reviewed At</th>
                  <th>Action</th>
                </tr>
              </thead>
              <tbody>
                {reviewedList.map((r) => (
                  <tr key={r.id}>
                    <td><strong>#{r.id}</strong></td>
                    <td><strong>{r.studentRollNo}</strong></td>
                    <td>{r.studentName}</td>
                    <td>
                      <span className={`badge ${r.proposedChange ? 'badge--warning' : 'badge--secondary'}`}>
                        {r.proposedChange ? 'Mark Change Recommended' : 'No Change Recommended'}
                      </span>
                    </td>
                    <td>{formatDate(r.updatedAt)}</td>
                    <td>
                      <button
                        type="button"
                        className="btn btn--primary btn--small"
                        onClick={() => navigate(`/examiner/request/${r.id}`)}
                      >
                        Finalize Request
                      </button>
                    </td>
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
