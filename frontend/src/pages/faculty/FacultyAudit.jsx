import React from 'react';
import AuditTrail from '../../components/AuditTrail';
import { useWeb3 } from '../../context/Web3Context';

export default function FacultyAudit() {
  const { account } = useWeb3();
  return (
    <div>
      <h1 className="page-title">
        Faculty Activity Audit Trail
      </h1>
      <AuditTrail
        userWallet={account}
        title="Actions Performed By / Relevant To Your Account"
      />
    </div>
  );
}
