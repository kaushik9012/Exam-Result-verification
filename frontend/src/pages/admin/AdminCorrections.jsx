import React, { useState, useEffect } from 'react';
import { useWeb3 } from '../../context/Web3Context';
import { mapContractError } from '../../utils/crypto';
import { TxPanel, ErrorMessage, SuccessMessage, Loading, EmptyState } from '../../components/shared';

export default function AdminCorrections() {
  const { contract, getReadContract, getWriteContract } = useWeb3();
  const [corrections, setCorrections] = useState([]);
  const [loading, setLoading] = useState(true);
  const [selectedReq, setSelectedReq] = useState(null);
  const [adminNote, setAdminNote] = useState('');
  const [txState, setTxState] = useState(null);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);

  const fetchCorrections = async () => {
    try {
      const c = contract || getReadContract();
      if (!c) return;

      const count = Number(await c.correctionRequestCount());
      const list = [];

      for (let i = 0; i < count; i++) {
        const req = await c.getCorrectionRequest(i);
        const statusNum = Number(req.status);

        // Fetch current result marks for comparison
        let currentMarks = null;
        let currentPassed = null;
        try {
          const res = await c.getResult(req.rollNo, req.examId);
          currentMarks = res[0];
          const out = await c.getOutcome(req.rollNo, req.examId, Number(res[0].version));
          currentPassed = Boolean(out[0]);
        } catch {}

        const passPct = currentMarks ? Number(currentMarks.passPercent) : 40;
        const proposedPassed = req.newMarks.length > 0 && req.newMarks.every((m, idx) => Number(m) > 0 && (Number(m) * 100 >= Number(req.newMaxMarks[idx]) * passPct));

        list.push({
          id: Number(req.id),
          resultKey: req.resultKey,
          requestedBy: req.requestedBy,
          rollNo: req.rollNo,
          examId: req.examId,
          newSubjects: req.newSubjects,
          newMarks: req.newMarks.map(m => Number(m)),
          newMaxMarks: req.newMaxMarks.map(m => Number(m)),
          reason: req.reason,
          status: statusNum === 0 ? 'Pending' : statusNum === 1 ? 'Approved' : 'Rejected',
          createdAt: new Date(Number(req.createdAt) * 1000).toLocaleString(),
          resolvedAt: Number(req.resolvedAt) > 0 ? new Date(Number(req.resolvedAt) * 1000).toLocaleString() : null,
          adminNote: req.adminNote,
          original: currentMarks,
          currentPassed,
          proposedPassed,
        });
      }

      list.sort((a, b) => b.id - a.id);
      setCorrections(list);
    } catch (err) {
      // Continue
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchCorrections();
  }, [contract, getReadContract]);

  const handleApprove = async (id) => {
    setError('');
    setSuccess('');
    setTxState({ status: 'pending' });
    setIsSubmitting(true);

    try {
      const c = contract || (getWriteContract ? await getWriteContract() : null);
      if (!c) throw new Error('Contract not connected. Please connect MetaMask to Hardhat Local network (Chain ID: 31337).');
      const tx = await c.approveCorrection(id);
      const receipt = await tx.wait();
      setTxState({
        status: 'confirmed',
        hash: receipt.hash,
        blockNumber: receipt.blockNumber,
        gasUsed: receipt.gasUsed,
      });
      setSuccess(`Correction request #${id} approved successfully on-chain.`);
      setSelectedReq(null);
      await fetchCorrections();
    } catch (err) {
      const msg = mapContractError(err);
      setError(msg);
      setTxState({ status: 'error', message: msg });
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleReject = async (id) => {
    if (!adminNote.trim()) {
      setError('Please provide a note or justification for rejection.');
      return;
    }

    setError('');
    setSuccess('');
    setTxState({ status: 'pending' });
    setIsSubmitting(true);

    try {
      const c = contract || (getWriteContract ? await getWriteContract() : null);
      if (!c) throw new Error('Contract not connected. Please connect MetaMask to Hardhat Local network (Chain ID: 31337).');
      const tx = await c.rejectCorrection(id, adminNote.trim());
      const receipt = await tx.wait();
      setTxState({
        status: 'confirmed',
        hash: receipt.hash,
        blockNumber: receipt.blockNumber,
        gasUsed: receipt.gasUsed,
      });
      setSuccess(`Correction request #${id} rejected on-chain.`);
      setSelectedReq(null);
      setAdminNote('');
      await fetchCorrections();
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
        Result Correction Requests
      </h1>

      <ErrorMessage error={error} />
      <SuccessMessage message={success} />
      <TxPanel tx={txState} />

      <div className="card">
        {corrections.length === 0 ? (
          <EmptyState message="No correction requests have been submitted." />
        ) : (
          <div className="table-container">
            <table>
              <thead>
                <tr>
                  <th>Req ID</th>
                  <th>Roll Number</th>
                  <th>Exam ID</th>
                  <th>Requested By</th>
                  <th>Reason</th>
                  <th>Created</th>
                  <th>Status</th>
                  <th>Action</th>
                </tr>
              </thead>
              <tbody>
                {corrections.map(c => (
                  <tr key={c.id}>
                    <td>#{c.id}</td>
                    <td style={{ fontWeight: 600 }}>{c.rollNo}</td>
                    <td>{c.examId}</td>
                    <td style={{ fontFamily: 'var(--font-mono)', fontSize: '0.75rem' }}>
                      {c.requestedBy.slice(0, 6)}...{c.requestedBy.slice(-4)}
                    </td>
                    <td>{c.reason}</td>
                    <td style={{ fontSize: '0.8rem' }}>{c.createdAt}</td>
                    <td>
                      <span className={`badge ${c.status === 'Approved' ? 'badge--success' : c.status === 'Rejected' ? 'badge--error' : 'badge--warning'}`}>
                        {c.status}
                      </span>
                    </td>
                    <td>
                      <button
                        className="btn btn--secondary btn--small"
                        onClick={() => { setSelectedReq(c); setAdminNote(''); }}
                      >
                        Review
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {selectedReq && (
        <div className="modal-overlay" onClick={() => setSelectedReq(null)}>
          <div className="modal" style={{ maxWidth: '750px' }} onClick={e => e.stopPropagation()}>
            <h3 className="modal__title">
              Review Correction Request #{selectedReq.id} ({selectedReq.rollNo} / {selectedReq.examId})
            </h3>

            <p style={{ fontSize: '0.9rem', marginBottom: '1rem' }}>
              <strong>Faculty Justification:</strong> {selectedReq.reason}
            </p>

            <div className="comparison-grid">
              <div className="comparison-grid__col comparison-grid__col--original">
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.5rem' }}>
                  <h4 style={{ fontSize: '0.9rem', margin: 0 }}>Current Published Marks</h4>
                  {selectedReq.currentPassed !== null && (
                    <span className={`badge ${selectedReq.currentPassed ? 'badge--success' : 'badge--error'}`}>
                      {selectedReq.currentPassed ? 'Pass' : 'Fail'}
                    </span>
                  )}
                </div>
                {selectedReq.original ? (
                  <table>
                    <thead>
                      <tr><th>Subject</th><th>Marks</th><th>Max</th></tr>
                    </thead>
                    <tbody>
                      {selectedReq.original.subjects.map((s, i) => (
                        <tr key={i}>
                          <td>{s}</td>
                          <td>{Number(selectedReq.original.marks[i])}</td>
                          <td>{Number(selectedReq.original.maxMarks[i])}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                ) : (
                  <p style={{ fontSize: '0.8rem', color: 'var(--color-text-secondary)' }}>Unable to load current marks</p>
                )}
              </div>

              <div className="comparison-grid__col comparison-grid__col--proposed">
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.5rem' }}>
                  <h4 style={{ fontSize: '0.9rem', margin: 0 }}>Proposed Corrected Marks</h4>
                  {selectedReq.proposedPassed !== null && (
                    <span className={`badge ${selectedReq.proposedPassed ? 'badge--success' : 'badge--error'}`}>
                      {selectedReq.proposedPassed ? 'Pass' : 'Fail'}
                    </span>
                  )}
                </div>
                <table>
                  <thead>
                    <tr><th>Subject</th><th>Marks</th><th>Max</th></tr>
                  </thead>
                  <tbody>
                    {selectedReq.newSubjects.map((s, i) => (
                      <tr key={i}>
                        <td>{s}</td>
                        <td style={{ fontWeight: 600 }}>{selectedReq.newMarks[i]}</td>
                        <td>{selectedReq.newMaxMarks[i]}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>

            {selectedReq.status === 'Pending' ? (
              <div style={{ marginTop: '1.5rem' }}>
                <div className="form-group">
                  <label>Admin Note (required for rejection):</label>
                  <input
                    type="text"
                    className="form-input"
                    placeholder="Enter reason if rejecting"
                    value={adminNote}
                    onChange={e => setAdminNote(e.target.value)}
                    disabled={isSubmitting}
                  />
                </div>
                <div className="modal__actions">
                  <button
                    className="btn btn--danger"
                    onClick={() => handleReject(selectedReq.id)}
                    disabled={isSubmitting}
                  >
                    Reject Correction
                  </button>
                  <button
                    className="btn btn--success"
                    onClick={() => handleApprove(selectedReq.id)}
                    disabled={isSubmitting}
                  >
                    Approve Correction
                  </button>
                </div>
              </div>
            ) : (
              <div style={{ marginTop: '1.5rem' }}>
                <div className="alert alert--info">
                  This request has already been <strong>{selectedReq.status}</strong> on {selectedReq.resolvedAt}.
                  {selectedReq.adminNote && <div>Note: {selectedReq.adminNote}</div>}
                </div>
                <div className="modal__actions">
                  <button className="btn btn--secondary" onClick={() => setSelectedReq(null)}>
                    Close
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
