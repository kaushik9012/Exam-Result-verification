import React, { useState, useEffect, useCallback } from 'react';
import { useWeb3 } from '../../context/Web3Context';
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
  if (!addr || addr === '0x0000000000000000000000000000000000000000') return 'Unassigned';
  return addr.slice(0, 6) + '...' + addr.slice(-4);
}

export default function AdminRevaluations() {
  const { contract, getReadContract, getWriteContract } = useWeb3();

  const [windowDays, setWindowDays] = useState(7);
  const [newWindow, setNewWindow] = useState(7);
  const [passPercent, setPassPercent] = useState(40);
  const [newPassPercent, setNewPassPercent] = useState(40);
  const [revaluations, setRevaluations] = useState([]);
  const [totalCount, setTotalCount] = useState(0);
  const [openCount, setOpenCount] = useState(0);
  const [loading, setLoading] = useState(true);

  const [selectedReq, setSelectedReq] = useState(null);
  const [reqHistory, setReqHistory] = useState([]);
  const [historyLoading, setHistoryLoading] = useState(false);

  const [txState, setTxState] = useState(null);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');
  const [isUpdatingWindow, setIsUpdatingWindow] = useState(false);
  const [isUpdatingPassPercent, setIsUpdatingPassPercent] = useState(false);

  const loadData = useCallback(async () => {
    try {
      setLoading(true);
      const readContract = contract || (getReadContract ? await getReadContract() : null);
      if (!readContract) return;

      const wDays = await readContract.revaluationWindowDays();
      setWindowDays(Number(wDays));
      setNewWindow(Number(wDays));

      try {
        const pPct = await readContract.passPercent();
        setPassPercent(Number(pPct));
        setNewPassPercent(Number(pPct));
      } catch {}

      const countBn = await readContract.revaluationCount();
      const count = Number(countBn);
      setTotalCount(count);

      let open = 0;
      const list = [];
      for (let i = 0; i < count; i++) {
        try {
          const req = await readContract.getRevaluation(i);
          const statusNum = Number(req.status);
          const statusStr = STATUS_LABELS[statusNum] || 'Unknown';
          if ([0, 2, 3, 4].includes(statusNum)) {
            open++;
          }
          list.push({
            id: Number(req.id),
            student: req.student,
            examiner: req.examiner,
            faculty: req.faculty,
            status: statusStr,
            statusCode: statusNum,
            version: Number(req.resultVersion),
            reason: req.reason,
            createdAt: Number(req.createdAt),
            updatedAt: Number(req.updatedAt),
          });
        } catch {
          // Continue
        }
      }

      setOpenCount(open);
      setRevaluations(list.reverse());
    } catch (err) {
      setError(mapContractError(err));
    } finally {
      setLoading(false);
    }
  }, [contract, getReadContract]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  const handleUpdateWindow = async (e) => {
    e.preventDefault();
    setError('');
    setSuccess('');
    setTxState({ status: 'pending' });
    setIsUpdatingWindow(true);

    try {
      const days = parseInt(newWindow, 10);
      if (isNaN(days) || days < 1 || days > 30) {
        throw new Error('Revaluation window must be between 1 and 30 days.');
      }

      const c = contract || (getWriteContract ? await getWriteContract() : null);
      if (!c) throw new Error('Contract not connected.');

      const tx = await c.setRevaluationWindow(days);
      const receipt = await tx.wait();

      setTxState({
        status: 'confirmed',
        hash: receipt.hash,
        blockNumber: receipt.blockNumber,
        gasUsed: receipt.gasUsed,
      });

      setWindowDays(days);
      setSuccess(`Revaluation window updated to ${days} days.`);
    } catch (err) {
      setTxState(null);
      setError(mapContractError(err));
    } finally {
      setIsUpdatingWindow(false);
    }
  };

  const handleUpdatePassPercent = async (e) => {
    e.preventDefault();
    setError('');
    setSuccess('');
    setTxState({ status: 'pending' });
    setIsUpdatingPassPercent(true);

    try {
      const pct = parseInt(newPassPercent, 10);
      if (isNaN(pct) || pct < 1 || pct > 100) {
        throw new Error('Pass percentage must be between 1 and 100.');
      }

      const c = contract || (getWriteContract ? await getWriteContract() : null);
      if (!c) throw new Error('Contract not connected.');

      const tx = await c.setPassPercent(pct);
      const receipt = await tx.wait();

      setTxState({
        status: 'confirmed',
        hash: receipt.hash,
        blockNumber: receipt.blockNumber,
        gasUsed: receipt.gasUsed,
      });

      setPassPercent(pct);
      setSuccess(`Pass percentage updated to ${pct}% on-chain.`);
    } catch (err) {
      setTxState(null);
      setError(mapContractError(err));
    } finally {
      setIsUpdatingPassPercent(false);
    }
  };

  const handleViewDetails = async (req) => {
    setSelectedReq(req);
    setReqHistory([]);
    setHistoryLoading(true);

    try {
      const readContract = contract || (getReadContract ? await getReadContract() : null);
      if (readContract) {
        const hist = await readContract.getRevaluationHistory(req.id);
        setReqHistory(
          hist.map((h) => ({
            status: STATUS_LABELS[Number(h.status)],
            actor: h.actor,
            timestamp: Number(h.timestamp),
          }))
        );
      }
    } catch (err) {
      setError(mapContractError(err));
    } finally {
      setHistoryLoading(false);
    }
  };

  const formatDate = (ts) => {
    if (!ts) return '-';
    return new Date(ts * 1000).toLocaleString();
  };

  return (
    <div className="page-content">
      <div className="section-header">
        <h1 className="page-title">Revaluation Management</h1>
        <p className="section-description" style={{ color: 'var(--text-muted)', marginBottom: '20px' }}>
          Review all student revaluation requests and configure the institution-wide revaluation window.
          The administrator view is strictly read-only for individual requests to maintain academic integrity.
        </p>
      </div>

      <ErrorMessage message={error} />
      <SuccessMessage message={success} />
      <TxPanel txState={txState} />

      {/* Summary Cards */}
      <div className="stats-grid">
        <div className="stat-card">
          <div className="stat-card__label">Total Revaluation Requests</div>
          <div className="stat-card__value">{totalCount}</div>
        </div>
        <div className="stat-card">
          <div className="stat-card__label">Open Requests in Pipeline</div>
          <div className="stat-card__value" style={{ color: 'var(--warning)' }}>{openCount}</div>
        </div>
        <div className="stat-card">
          <div className="stat-card__label">Current Request Window</div>
          <div className="stat-card__value" style={{ color: 'var(--primary)' }}>{windowDays} Days</div>
        </div>
        <div className="stat-card">
          <div className="stat-card__label">Pass Percentage</div>
          <div className="stat-card__value" style={{ color: 'var(--primary)' }}>{passPercent}%</div>
        </div>
      </div>

      {/* Window Setting */}
      <div className="card" style={{ marginBottom: '24px' }}>
        <div className="card__header">
          <h3>Revaluation Window Configuration</h3>
        </div>
        <form onSubmit={handleUpdateWindow} style={{ display: 'flex', gap: '12px', alignItems: 'flex-end', flexWrap: 'wrap' }}>
          <div className="form-group" style={{ marginBottom: 0, minWidth: '220px' }}>
            <label>Request Window Duration (1 to 30 days)</label>
            <input
              type="number"
              min="1"
              max="30"
              value={newWindow}
              onChange={(e) => setNewWindow(e.target.value)}
              required
              disabled={isUpdatingWindow}
            />
          </div>
          <button type="submit" className="btn btn--primary" disabled={isUpdatingWindow}>
            {isUpdatingWindow ? 'Updating...' : 'Save Window Setting'}
          </button>
        </form>
        <p style={{ fontSize: '12px', color: '#64748b', marginTop: '8px' }}>
          Students can only request revaluation within this number of days after their result version is published.
        </p>
      </div>

      {/* Pass Percentage Setting */}
      <div className="card" style={{ marginBottom: '24px' }}>
        <div className="card__header">
          <h3>Pass Percentage Configuration</h3>
        </div>
        <form onSubmit={handleUpdatePassPercent} style={{ display: 'flex', gap: '12px', alignItems: 'flex-end', flexWrap: 'wrap' }}>
          <div className="form-group" style={{ marginBottom: 0, minWidth: '220px' }}>
            <label>Pass Percentage (1 to 100)</label>
            <input
              type="number"
              min="1"
              max="100"
              value={newPassPercent}
              onChange={(e) => setNewPassPercent(e.target.value)}
              required
              disabled={isUpdatingPassPercent}
            />
          </div>
          <button type="submit" className="btn btn--primary" disabled={isUpdatingPassPercent}>
            {isUpdatingPassPercent ? 'Updating...' : 'Save Pass Percentage'}
          </button>
        </form>
        <p style={{ fontSize: '12px', color: '#64748b', marginTop: '8px' }}>
          Applies to results published after the change.
        </p>
      </div>

      {/* Revaluations Table */}
      <div className="card">
        <div className="card__header" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <h3>All Revaluation Requests</h3>
          <button type="button" className="btn btn--secondary btn--small" onClick={loadData}>
            Refresh
          </button>
        </div>

        {loading ? (
          <div className="empty-state"><span className="spinner"></span> Loading requests...</div>
        ) : revaluations.length === 0 ? (
          <div className="empty-state">No revaluation requests submitted yet.</div>
        ) : (
          <div className="table-responsive">
            <table className="table">
              <thead>
                <tr>
                  <th>Req ID</th>
                  <th>Student Wallet</th>
                  <th>Result Version</th>
                  <th>Assigned Examiner</th>
                  <th>Assigned Faculty</th>
                  <th>Status</th>
                  <th>Submitted At</th>
                  <th>Action</th>
                </tr>
              </thead>
              <tbody>
                {revaluations.map((r) => (
                  <tr key={r.id}>
                    <td><strong>#{r.id}</strong></td>
                    <td title={r.student}>{shortenAddress(r.student)}</td>
                    <td>v{r.version}</td>
                    <td title={r.examiner}>{shortenAddress(r.examiner)}</td>
                    <td title={r.faculty}>{shortenAddress(r.faculty)}</td>
                    <td>
                      <span className={`badge ${STATUS_BADGE_CLASSES[r.status] || 'badge--secondary'}`}>
                        {r.status}
                      </span>
                    </td>
                    <td>{formatDate(r.createdAt)}</td>
                    <td>
                      <button
                        type="button"
                        className="btn btn--secondary btn--small"
                        onClick={() => handleViewDetails(r)}
                      >
                        View Chain of Custody
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Details & History Modal */}
      {selectedReq && (
        <div className="modal-backdrop" onClick={() => setSelectedReq(null)}>
          <div className="modal" onClick={(e) => e.stopPropagation()} style={{ maxWidth: '640px' }}>
            <div className="modal__header" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <h3>Revaluation Request #{selectedReq.id}</h3>
              <button
                type="button"
                className="btn btn--small btn--secondary"
                onClick={() => setSelectedReq(null)}
              >
                Close
              </button>
            </div>
            <div className="modal__body" style={{ marginTop: '16px' }}>
              <div style={{ marginBottom: '16px', display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '12px', fontSize: '13px' }}>
                <div><strong>Current Status:</strong> {selectedReq.status}</div>
                <div><strong>Result Version:</strong> v{selectedReq.version}</div>
                <div><strong>Student:</strong> {shortenAddress(selectedReq.student)}</div>
                <div><strong>Examiner:</strong> {shortenAddress(selectedReq.examiner)}</div>
                <div><strong>Faculty:</strong> {shortenAddress(selectedReq.faculty)}</div>
                <div><strong>Submitted:</strong> {formatDate(selectedReq.createdAt)}</div>
              </div>

              <div style={{ marginBottom: '20px' }}>
                <div style={{ fontSize: '12px', fontWeight: 600, color: '#475569', marginBottom: '4px' }}>
                  Student Reason:
                </div>
                <div style={{ background: '#f8fafc', padding: '10px 12px', borderRadius: '6px', fontSize: '13px', border: '1px solid #e2e8f0' }}>
                  {selectedReq.reason}
                </div>
              </div>

              <h4>Chain of Custody Timeline</h4>
              {historyLoading ? (
                <div style={{ padding: '16px 0', textAlign: 'center', color: '#64748b' }}>Loading timeline...</div>
              ) : reqHistory.length === 0 ? (
                <div style={{ padding: '16px 0', color: '#64748b' }}>No history records found.</div>
              ) : (
                <div className="timeline" style={{ marginTop: '12px' }}>
                  {reqHistory.map((h, i) => (
                    <div key={i} style={{ display: 'flex', gap: '12px', marginBottom: '12px', alignItems: 'flex-start' }}>
                      <span className={`badge ${STATUS_BADGE_CLASSES[h.status] || 'badge--secondary'}`} style={{ minWidth: '130px', textAlign: 'center' }}>
                        {h.status}
                      </span>
                      <div style={{ fontSize: '13px' }}>
                        <div><strong>Actor:</strong> {shortenAddress(h.actor)}</div>
                        <div style={{ fontSize: '11px', color: '#64748b' }}>{formatDate(h.timestamp)}</div>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
            <div className="modal__footer" style={{ marginTop: '20px', textAlign: 'right' }}>
              <button type="button" className="btn btn--secondary" onClick={() => setSelectedReq(null)}>
                Close
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
