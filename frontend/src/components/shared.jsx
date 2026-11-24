import React, { useState } from 'react';
import { Copy, Check } from 'lucide-react';

export function TxPanel({ tx }) {
  const [copied, setCopied] = useState(false);

  if (!tx) return null;

  const copyHash = async () => {
    if (tx.hash) {
      await navigator.clipboard.writeText(tx.hash);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    }
  };

  if (tx.status === 'pending') {
    return (
      <div className="tx-panel tx-panel--pending">
        <div className="tx-panel__row">
          <span className="tx-panel__label">Status</span>
          <span><span className="spinner"></span> Transaction pending</span>
        </div>
      </div>
    );
  }

  if (tx.status === 'error') {
    return (
      <div className="tx-panel tx-panel--error">
        <div className="tx-panel__row">
          <span className="tx-panel__label">Error</span>
          <span>{tx.message}</span>
        </div>
      </div>
    );
  }

  return (
    <div className="tx-panel tx-panel--confirmed">
      <div className="tx-panel__row">
        <span className="tx-panel__label">Status</span>
        <span className="badge badge--success">Confirmed</span>
      </div>
      <div className="tx-panel__row">
        <span className="tx-panel__label">Transaction Hash</span>
        <span className="tx-panel__value">
          {tx.hash?.slice(0, 10)}...{tx.hash?.slice(-8)}
          <button className="copy-btn" onClick={copyHash} title="Copy hash">
            {copied ? <Check size={14} /> : <Copy size={14} />}
          </button>
        </span>
      </div>
      {tx.blockNumber && (
        <div className="tx-panel__row">
          <span className="tx-panel__label">Block Number</span>
          <span className="tx-panel__value">{tx.blockNumber}</span>
        </div>
      )}
      {tx.gasUsed && (
        <div className="tx-panel__row">
          <span className="tx-panel__label">Gas Used</span>
          <span className="tx-panel__value">{tx.gasUsed.toString()}</span>
        </div>
      )}
    </div>
  );
}

export function ErrorMessage({ error }) {
  if (!error) return null;
  return <div className="alert alert--error">{error}</div>;
}

export function SuccessMessage({ message }) {
  if (!message) return null;
  return <div className="alert alert--success">{message}</div>;
}

export function Loading() {
  return <div className="empty-state"><span className="spinner"></span></div>;
}

export function EmptyState({ message }) {
  return <div className="empty-state">{message}</div>;
}

export function StatusPill({ status }) {
  if (!status) return null;
  const s = String(status).trim();
  let tone = 'neutral';

  const positive = ['Published', 'Approved', 'Active', 'Valid', 'Sent', 'Activated', 'Confirmed', 'Pass'];
  const inProgress = ['Draft', 'Pending', 'Submitted', 'WithFaculty', 'FacultyReviewed', 'ReturnedToFaculty', 'Not activated'];
  const negative = ['Rejected', 'Failed', 'Not valid', 'Fail', 'Inactive'];

  if (positive.some(p => p.toLowerCase() === s.toLowerCase())) {
    tone = 'positive';
  } else if (inProgress.some(p => p.toLowerCase() === s.toLowerCase())) {
    tone = 'progress';
  } else if (negative.some(p => p.toLowerCase() === s.toLowerCase())) {
    tone = 'negative';
  }

  return (
    <span className={`status-pill status-pill--${tone}`}>
      <span className={`status-dot status-dot--${tone}`} />
      <span>{status}</span>
    </span>
  );
}
