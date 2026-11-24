import React, { useState, useEffect, useCallback } from 'react';
import { useWeb3 } from '../../context/Web3Context';
import { useAuth } from '../../context/AuthContext';
import { mapContractError } from '../../utils/crypto';
import { ErrorMessage } from '../../components/shared';

function shortenAddress(addr) {
  if (!addr) return '';
  return addr.slice(0, 6) + '...' + addr.slice(-4);
}

export default function ExaminerAudit() {
  const { contract, getReadContract, account } = useWeb3();
  const { user } = useAuth();

  const [logs, setLogs] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const loadAuditLogs = useCallback(async () => {
    try {
      setLoading(true);
      setError('');
      const c = contract || (getReadContract ? await getReadContract() : null);
      if (!c || !user) return;

      const examinerWallet = account || user.wallet;
      const allEvents = [];

      // 1. RevaluationScreened (indexed id, examiner, accepted, faculty)
      try {
        const filter = c.filters.RevaluationScreened(null, examinerWallet);
        const events = await c.queryFilter(filter, 0, 'latest');
        for (const ev of events) {
          const block = await ev.getBlock();
          allEvents.push({
            txHash: ev.transactionHash,
            blockNumber: ev.blockNumber,
            timestamp: block ? block.timestamp : 0,
            event: 'RevaluationScreened',
            requestId: Number(ev.args[0]),
            accepted: ev.args[2],
            actor: ev.args[1],
            details: `Screening completed: ${ev.args[2] ? 'Accepted & forwarded to faculty' : 'Rejected'}`,
          });
        }
      } catch {
        // Continue
      }

      // 2. RevaluationReturned (indexed id, examiner)
      try {
        const filter = c.filters.RevaluationReturned(null, examinerWallet);
        const events = await c.queryFilter(filter, 0, 'latest');
        for (const ev of events) {
          const block = await ev.getBlock();
          allEvents.push({
            txHash: ev.transactionHash,
            blockNumber: ev.blockNumber,
            timestamp: block ? block.timestamp : 0,
            event: 'RevaluationReturned',
            requestId: Number(ev.args[0]),
            actor: ev.args[1],
            details: 'Returned to faculty for reconsideration',
          });
        }
      } catch {
        // Continue
      }

      // 3. RevaluationFinalized (indexed id, examiner, approved, newVersion, newResultHash)
      try {
        const filter = c.filters.RevaluationFinalized(null, examinerWallet);
        const events = await c.queryFilter(filter, 0, 'latest');
        for (const ev of events) {
          const block = await ev.getBlock();
          allEvents.push({
            txHash: ev.transactionHash,
            blockNumber: ev.blockNumber,
            timestamp: block ? block.timestamp : 0,
            event: 'RevaluationFinalized',
            requestId: Number(ev.args[0]),
            approved: ev.args[2],
            newVersion: Number(ev.args[3]),
            actor: ev.args[1],
            details: `Finalized: ${ev.args[2] ? `Approved (Version ${ev.args[3]})` : 'Upheld original result'}`,
          });
        }
      } catch {
        // Continue
      }

      // Sort newest first
      allEvents.sort((a, b) => b.timestamp - a.timestamp);
      setLogs(allEvents);
    } catch (err) {
      setError(mapContractError(err));
    } finally {
      setLoading(false);
    }
  }, [contract, getReadContract, user, account]);

  useEffect(() => {
    loadAuditLogs();
  }, [loadAuditLogs]);

  const formatDate = (ts) => {
    if (!ts) return '-';
    return new Date(ts * 1000).toLocaleString();
  };

  return (
    <div className="page-content">
      <div className="section-header">
        <h1 className="page-title">Examiner Audit Trail</h1>
        <p className="section-description" style={{ color: 'var(--text-muted)', marginBottom: '20px' }}>
          Immutable ledger trail of all revaluation screenings, returns, and finalizations executed by your examiner account.
        </p>
      </div>

      <ErrorMessage message={error} />

      <div className="card">
        <div className="card__header" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <h3>On-Chain Revaluation Activity</h3>
          <button type="button" className="btn btn--secondary btn--small" onClick={loadAuditLogs}>
            Refresh
          </button>
        </div>

        {loading ? (
          <div className="empty-state"><span className="spinner"></span> Querying blockchain event logs...</div>
        ) : logs.length === 0 ? (
          <div className="empty-state">No on-chain revaluation activity found for this examiner account.</div>
        ) : (
          <div className="table-responsive">
            <table className="table">
              <thead>
                <tr>
                  <th>Event Type</th>
                  <th>Request ID</th>
                  <th>Details</th>
                  <th>Block</th>
                  <th>Timestamp</th>
                  <th>Transaction Hash</th>
                </tr>
              </thead>
              <tbody>
                {logs.map((log, i) => (
                  <tr key={i}>
                    <td>
                      <span className="badge badge--info">{log.event}</span>
                    </td>
                    <td><strong>#{log.requestId}</strong></td>
                    <td>{log.details}</td>
                    <td>{log.blockNumber}</td>
                    <td>{formatDate(log.timestamp)}</td>
                    <td>
                      <span style={{ fontFamily: 'var(--font-mono)', fontSize: '11px' }} title={log.txHash}>
                        {shortenAddress(log.txHash)}
                      </span>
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
