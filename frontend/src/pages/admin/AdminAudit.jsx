import React from 'react';
import AuditTrail from '../../components/AuditTrail';

export default function AdminAudit() {
  return (
    <div>
      <h1 className="page-title">
        Complete System Audit Trail
      </h1>
      <AuditTrail title="Global On-Chain Event Log" />
    </div>
  );
}
