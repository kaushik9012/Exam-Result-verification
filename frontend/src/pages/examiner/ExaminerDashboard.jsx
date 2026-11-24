import React, { useState, useEffect, useCallback } from 'react';
import { useWeb3 } from '../../context/Web3Context';
import { useAuth } from '../../context/AuthContext';
import { Link } from 'react-router-dom';
import { mapContractError } from '../../utils/crypto';
import { ErrorMessage } from '../../components/shared';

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

export default function ExaminerDashboard() {
  const { contract, getReadContract, account } = useWeb3();
  const { user } = useAuth();

  const [classes, setClasses] = useState([]);
  const [counts, setCounts] = useState({
    submitted: 0,
    withFaculty: 0,
    facultyReviewed: 0,
    returnedToFaculty: 0,
    approved: 0,
    upheld: 0,
    rejected: 0,
    withdrawn: 0,
  });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const loadData = useCallback(async () => {
    try {
      setLoading(true);
      setError('');
      const readContract = contract || (getReadContract ? await getReadContract() : null);
      if (!readContract || !user) return;

      const examinerWallet = account || user.wallet;

      // 1. Get assigned classes
      try {
        const [, labels] = await readContract.getExaminerClasses(examinerWallet);
        setClasses(labels || []);
      } catch {
        setClasses([]);
      }

      // 2. Count requests
      const cBn = await readContract.revaluationCount();
      const total = Number(cBn);

      const statusCounts = {
        submitted: 0,
        withFaculty: 0,
        facultyReviewed: 0,
        returnedToFaculty: 0,
        approved: 0,
        upheld: 0,
        rejected: 0,
        withdrawn: 0,
      };

      for (let i = 0; i < total; i++) {
        try {
          const req = await readContract.getRevaluation(i);
          const statusNum = Number(req.status);
          const statusStr = STATUS_LABELS[statusNum];

          if (statusStr === 'Submitted') statusCounts.submitted++;
          else if (statusStr === 'WithFaculty') statusCounts.withFaculty++;
          else if (statusStr === 'FacultyReviewed') statusCounts.facultyReviewed++;
          else if (statusStr === 'ReturnedToFaculty') statusCounts.returnedToFaculty++;
          else if (statusStr === 'Approved') statusCounts.approved++;
          else if (statusStr === 'Upheld') statusCounts.upheld++;
          else if (statusStr === 'Rejected') statusCounts.rejected++;
          else if (statusStr === 'Withdrawn') statusCounts.withdrawn++;
        } catch {
          // Request not accessible to this examiner
        }
      }

      setCounts(statusCounts);
    } catch (err) {
      setError(mapContractError(err));
    } finally {
      setLoading(false);
    }
  }, [contract, getReadContract, user, account]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  return (
    <div className="page-content">
      <div className="section-header">
        <h1 className="page-title--overview">Examiner Overview</h1>
        <p className="section-description" style={{ color: 'var(--text-muted)', marginBottom: '20px' }}>
          Monitor revaluation queues, screen student submissions, and finalize faculty evaluations with full audit accountability.
        </p>
      </div>

      <ErrorMessage message={error} />

      {/* Assigned Classes Card */}
      <div className="card" style={{ marginBottom: '24px' }}>
        <div className="card__header">
          <h3>My Assigned Classes</h3>
        </div>
        {classes.length === 0 ? (
          <p style={{ color: '#64748b', fontSize: '13px' }}>
            No classes currently assigned to your examiner wallet. Contact the administrator.
          </p>
        ) : (
          <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
            {classes.map((cls, i) => (
              <span key={i} className="badge badge--info" style={{ fontSize: '13px', padding: '6px 12px' }}>
                {cls}
              </span>
            ))}
          </div>
        )}
      </div>

      {/* Actionable Queues Section */}
      <div className="grid grid--2" style={{ marginBottom: '24px' }}>
        <div className="card" style={{ borderLeft: '4px solid #f59e0b' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <div>
              <div style={{ fontSize: '28px', fontWeight: 700, color: '#b45309' }}>
                {loading ? '-' : counts.submitted}
              </div>
              <div style={{ fontWeight: 600, fontSize: '15px', color: '#1e293b', marginTop: '4px' }}>
                Awaiting Initial Screening
              </div>
              <p style={{ fontSize: '12px', color: '#64748b', marginTop: '4px' }}>
                New student requests in your assigned classes requiring screening and forwarding to faculty.
              </p>
            </div>
            <Link to="/examiner/queue?tab=submitted" className="btn btn--primary btn--small">
              Open Queue
            </Link>
          </div>
        </div>

        <div className="card" style={{ borderLeft: '4px solid #3b82f6' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <div>
              <div style={{ fontSize: '28px', fontWeight: 700, color: '#1d4ed8' }}>
                {loading ? '-' : counts.facultyReviewed}
              </div>
              <div style={{ fontWeight: 600, fontSize: '15px', color: '#1e293b', marginTop: '4px' }}>
                Awaiting Finalization
              </div>
              <p style={{ fontSize: '12px', color: '#64748b', marginTop: '4px' }}>
                Faculty assessments completed. Ready for approval, upholding, or return to faculty.
              </p>
            </div>
            <Link to="/examiner/queue?tab=reviewed" className="btn btn--primary btn--small">
              Open Queue
            </Link>
          </div>
        </div>
      </div>

      {/* Pipeline Status Breakdown */}
      <div className="card">
        <div className="card__header">
          <h3>Full Pipeline Breakdown</h3>
        </div>
        <div className="grid grid--4" style={{ marginTop: '12px' }}>
          <div className="stat-card" style={{ background: '#f8fafc', padding: '16px', borderRadius: '8px' }}>
            <div className="stat-card__value" style={{ color: '#0284c7' }}>{counts.withFaculty}</div>
            <div className="stat-card__label">With Faculty for Review</div>
          </div>
          <div className="stat-card" style={{ background: '#f8fafc', padding: '16px', borderRadius: '8px' }}>
            <div className="stat-card__value" style={{ color: '#ea580c' }}>{counts.returnedToFaculty}</div>
            <div className="stat-card__label">Returned to Faculty</div>
          </div>
          <div className="stat-card" style={{ background: '#f8fafc', padding: '16px', borderRadius: '8px' }}>
            <div className="stat-card__value" style={{ color: '#16a34a' }}>{counts.approved}</div>
            <div className="stat-card__label">Approved (New Version)</div>
          </div>
          <div className="stat-card" style={{ background: '#f8fafc', padding: '16px', borderRadius: '8px' }}>
            <div className="stat-card__value" style={{ color: '#475569' }}>{counts.upheld}</div>
            <div className="stat-card__label">Upheld (Original Kept)</div>
          </div>
          <div className="stat-card" style={{ background: '#f8fafc', padding: '16px', borderRadius: '8px' }}>
            <div className="stat-card__value" style={{ color: '#dc2626' }}>{counts.rejected}</div>
            <div className="stat-card__label">Screening Rejected</div>
          </div>
          <div className="stat-card" style={{ background: '#f8fafc', padding: '16px', borderRadius: '8px' }}>
            <div className="stat-card__value" style={{ color: '#64748b' }}>{counts.withdrawn}</div>
            <div className="stat-card__label">Withdrawn by Student</div>
          </div>
        </div>
      </div>
    </div>
  );
}
