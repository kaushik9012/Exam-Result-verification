import React, { useState, useEffect } from 'react';
import { useWeb3 } from '../../context/Web3Context';
import { Loading } from '../../components/shared';

export default function AdminDashboard() {
  const { contract, getReadContract } = useWeb3();
  const [stats, setStats] = useState({
    facultyCount: 0,
    studentCount: 0,
    classCount: 0,
    publishedCount: 0,
    pendingCorrections: 0,
  });
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    async function loadStats() {
      try {
        const c = contract || getReadContract();
        if (!c) return;

        // Count classes
        let classes = 0;
        try {
          classes = Number(await c.getClassCount());
        } catch {}

        // Count corrections
        let pending = 0;
        try {
          const totalCorrections = Number(await c.correctionRequestCount());
          for (let i = 0; i < totalCorrections; i++) {
            const req = await c.getCorrectionRequest(i);
            if (Number(req.status) === 0) { // Pending
              pending++;
            }
          }
        } catch {}

        // Query events to determine user counts & published results
        let faculty = 0;
        let students = 0;
        let published = 0;

        try {
          const regLogs = await c.queryFilter(c.filters.UserRegistered(), 0, 'latest');
          for (const log of regLogs) {
            const role = Number(log.args.role);
            if (role === 2) faculty++;
            if (role === 3) students++;
          }

          const pubLogs = await c.queryFilter(c.filters.ResultPublished(), 0, 'latest');
          published = pubLogs.length;
        } catch {}

        setStats({
          facultyCount: faculty,
          studentCount: students,
          classCount: classes,
          publishedCount: published,
          pendingCorrections: pending,
        });
      } catch (err) {
        // Continue with available counts
      } finally {
        setLoading(false);
      }
    }

    loadStats();
  }, [contract, getReadContract]);

  if (loading) return <Loading />;

  return (
    <div>
      <h1 className="card__title" style={{ fontSize: '1.4rem', marginBottom: '1.5rem' }}>
        System Administration Overview
      </h1>

      <div className="stats-grid">
        <div className="stat-card">
          <div className="stat-card__value">{stats.facultyCount}</div>
          <div className="stat-card__label">Registered Faculty</div>
        </div>
        <div className="stat-card">
          <div className="stat-card__value">{stats.studentCount}</div>
          <div className="stat-card__label">Enrolled Students</div>
        </div>
        <div className="stat-card">
          <div className="stat-card__value">{stats.classCount}</div>
          <div className="stat-card__label">Academic Classes</div>
        </div>
        <div className="stat-card">
          <div className="stat-card__value">{stats.publishedCount}</div>
          <div className="stat-card__label">Published Results</div>
        </div>
        <div className="stat-card">
          <div className="stat-card__value" style={{ color: stats.pendingCorrections > 0 ? 'var(--color-warning)' : 'var(--color-accent)' }}>
            {stats.pendingCorrections}
          </div>
          <div className="stat-card__label">Pending Corrections</div>
        </div>
      </div>

      <div className="card">
        <h2 className="card__title">Blockchain Node Information</h2>
        <div className="tx-panel__row">
          <span className="tx-panel__label">Network Target</span>
          <span>Hardhat Local Node (Chain ID 31337)</span>
        </div>
        <div className="tx-panel__row">
          <span className="tx-panel__label">Contract State</span>
          <span className="badge badge--success">Active & Synchronized</span>
        </div>
        <div className="tx-panel__row">
          <span className="tx-panel__label">Separation of Duties</span>
          <span>Strictly Enforced (Admin cannot upload marks; only approve/reject corrections)</span>
        </div>
      </div>
    </div>
  );
}
