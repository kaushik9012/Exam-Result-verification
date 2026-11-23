import React, { useState, useEffect } from 'react';
import { useWeb3 } from '../../context/Web3Context';
import { useAuth } from '../../context/AuthContext';
import { Loading, EmptyState } from '../../components/shared';

export default function StudentHistory() {
  const { contract, getReadContract, account } = useWeb3();
  const { user } = useAuth();

  const [examId, setExamId] = useState('SEM3-DEC2025');
  const [versions, setVersions] = useState([]);
  const [loading, setLoading] = useState(true);

  const fetchHistory = async () => {
    setLoading(true);
    try {
      const c = contract || getReadContract();
      if (!c || !user) return;

      const rollNo = user.id;
      const count = Number(await c.getVersionCount(rollNo, examId.trim()));
      const list = [];

      for (let ver = 1; ver <= count; ver++) {
        try {
          const v = await c.getVersion(rollNo, examId.trim(), ver);
          list.push({
            version: Number(v.version),
            subjects: v.subjects,
            marks: v.marks.map(m => Number(m)),
            maxMarks: v.maxMarks.map(m => Number(m)),
            resultHash: v.resultHash,
            timestamp: new Date(Number(v.timestamp) * 1000).toLocaleString(),
            reason: v.reason || 'Initial Publication',
            enteredBy: v.enteredBy,
          });
        } catch {}
      }

      setVersions(list);
    } catch (err) {
      setVersions([]);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchHistory();
  }, [contract, getReadContract, account, user]);

  return (
    <div>
      <h1 className="card__title" style={{ fontSize: '1.4rem', marginBottom: '1.5rem' }}>
        Complete Result Version History & Audit
      </h1>

      <div className="card" style={{ marginBottom: '1.5rem' }}>
        <div style={{ display: 'flex', gap: '1rem', alignItems: 'flex-end', flexWrap: 'wrap' }}>
          <div className="form-group" style={{ margin: 0, minWidth: '240px' }}>
            <label>Examination ID</label>
            <input
              type="text"
              className="form-input"
              value={examId}
              onChange={e => setExamId(e.target.value)}
              placeholder="e.g. SEM3-DEC2025"
            />
          </div>
          <button className="btn btn--secondary" onClick={fetchHistory}>
            Inspect History
          </button>
        </div>
      </div>

      {loading ? (
        <Loading />
      ) : versions.length === 0 ? (
        <EmptyState message="No result history found for this examination." />
      ) : (
        versions.map((ver, idx) => (
          <div key={ver.version} className="card" style={{ marginBottom: '1.5rem' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '1rem', flexWrap: 'wrap', gap: '0.5rem' }}>
              <div>
                <span className="badge badge--info" style={{ marginRight: '0.5rem' }}>
                  Version {ver.version} {idx === versions.length - 1 ? '(Current)' : ''}
                </span>
                <span style={{ fontSize: '0.85rem', color: 'var(--color-text-secondary)' }}>
                  Recorded on {ver.timestamp}
                </span>
              </div>
              <span style={{ fontFamily: 'var(--font-mono)', fontSize: '0.75rem' }}>
                Hash: {ver.resultHash.slice(0, 10)}...{ver.resultHash.slice(-8)}
              </span>
            </div>

            <p style={{ fontSize: '0.9rem', marginBottom: '1rem' }}>
              <strong>Correction Reason / Note:</strong> {ver.reason}
            </p>

            <div className="table-container">
              <table>
                <thead>
                  <tr>
                    <th>Subject Code</th>
                    <th>Marks Obtained</th>
                    <th>Maximum Marks</th>
                  </tr>
                </thead>
                <tbody>
                  {ver.subjects.map((sub, i) => (
                    <tr key={i}>
                      <td>{sub}</td>
                      <td style={{ fontWeight: 600 }}>{ver.marks[i]}</td>
                      <td>{ver.maxMarks[i]}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        ))
      )}
    </div>
  );
}
