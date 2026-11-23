import React from 'react';
import AuditTrail from '../../components/AuditTrail';
import { useWeb3 } from '../../context/Web3Context';

export default function FacultyAudit() {
  const { account } = useWeb3();
  return (
    <div>
      <h1 className="card__title" style={{ fontSize: '1.4rem', marginBottom: '1.5rem' }}>
        Faculty Activity Audit Trail
      </h1>
      <AuditTrail
        userWallet={account}
        title="Actions Performed By / Relevant To Your Account"
      />
    </div>
  );
}
