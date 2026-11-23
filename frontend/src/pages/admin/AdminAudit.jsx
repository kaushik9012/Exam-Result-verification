import React from 'react';
import AuditTrail from '../../components/AuditTrail';

export default function AdminAudit() {
  return (
    <div>
      <h1 className="card__title" style={{ fontSize: '1.4rem', marginBottom: '1.5rem' }}>
        Complete System Audit Trail
      </h1>
      <AuditTrail title="Global On-Chain Event Log" />
    </div>
  );
}
