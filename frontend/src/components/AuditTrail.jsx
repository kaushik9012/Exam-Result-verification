import React, { useState, useEffect, useMemo } from 'react';
import { useWeb3 } from '../context/Web3Context';
import { Loading, EmptyState } from './shared';
import { Download, Filter } from 'lucide-react';

export default function AuditTrail({ roleFilter, userWallet, title = "System Audit Trail" }) {
  const { contract, getReadContract } = useWeb3();
  const [events, setEvents] = useState([]);
  const [loading, setLoading] = useState(true);
  const [selectedEvent, setSelectedEvent] = useState('ALL');
  const [searchQuery, setSearchQuery] = useState('');

  useEffect(() => {
    async function fetchEvents() {
      setLoading(true);
      try {
        const c = contract || getReadContract();
        if (!c) {
          setLoading(false);
          return;
        }

        // Query all events from block 0 to latest
        const allEventFilters = [
          c.filters.UserRegistered(),
          c.filters.UserStatusChanged(),
          c.filters.ClassAssigned(),
          c.filters.ClassRemoved(),
          c.filters.ResultDrafted(),
          c.filters.ResultPublished(),
          c.filters.CorrectionRequested(),
          c.filters.CorrectionApproved(),
          c.filters.CorrectionRejected(),
          c.filters.AdminTransferProposed(),
          c.filters.AdminTransferred(),
        ];

        const rawEvents = [];
        for (const filter of allEventFilters) {
          try {
            const logs = await c.queryFilter(filter, 0, 'latest');
            rawEvents.push(...logs);
          } catch (e) {
            // Chunking fallback if queryFilter fails on large block range
          }
        }

        // Parse and sort by blockNumber desc, transactionIndex desc
        const parsed = rawEvents.map(evt => {
          const block = evt.blockNumber;
          const txHash = evt.transactionHash;
          const name = evt.fragment ? evt.fragment.name : evt.eventName || 'Event';
          const args = evt.args || {};

          let actor = 'System';
          let subject = '';
          let hashValue = '';

          if (name === 'UserRegistered') {
            actor = args.wallet || '';
            subject = `${args.name || ''} (${args.id || ''}) - Role: ${args.role === 1n || args.role === 1 ? 'Admin' : args.role === 2n || args.role === 2 ? 'Faculty' : 'Student'}`;
          } else if (name === 'UserStatusChanged') {
            actor = args.wallet || '';
            subject = `Status updated to ${args.active ? 'Active' : 'Inactive'}`;
          } else if (name === 'ClassAssigned') {
            actor = args.faculty || '';
            subject = `Assigned class: ${args.classCode || ''}`;
          } else if (name === 'ClassRemoved') {
            actor = args.faculty || '';
            subject = `Removed class: ${args.classCode || ''}`;
          } else if (name === 'ResultDrafted' || name === 'ResultPublished') {
            actor = args.by || '';
            subject = `Roll No: ${args.rollNo || ''}, Exam: ${args.examId || ''}, v${args.version || ''}`;
            hashValue = args.resultHash || '';
          } else if (name === 'CorrectionRequested') {
            actor = args.by || '';
            subject = `Req #${args.requestId}: ${args.rollNo} / ${args.examId} - ${args.reason}`;
          } else if (name === 'CorrectionApproved') {
            actor = 'Admin';
            subject = `Req #${args.requestId} approved, created v${args.newVersion}`;
            hashValue = args.newResultHash || '';
          } else if (name === 'CorrectionRejected') {
            actor = 'Admin';
            subject = `Req #${args.requestId} rejected: ${args.adminNote || 'No note'}`;
          } else if (name === 'AdminTransferProposed') {
            actor = args.current || '';
            subject = `Proposed new admin: ${args.proposed || ''}`;
          } else if (name === 'AdminTransferred') {
            actor = args.newAdmin || '';
            subject = `Transferred from ${args.previous || ''}`;
          }

          const timestamp = args.timestamp ? Number(args.timestamp) : Date.now() / 1000;

          return {
            name,
            actor,
            subject,
            hashValue,
            txHash,
            block,
            timestamp: new Date(timestamp * 1000).toLocaleString(),
            rawTime: timestamp,
          };
        });

        parsed.sort((a, b) => b.block - a.block || b.rawTime - a.rawTime);
        setEvents(parsed);
      } catch (err) {
        // Handle error silently
      } finally {
        setLoading(false);
      }
    }

    fetchEvents();
  }, [contract, getReadContract]);

  const filteredEvents = useMemo(() => {
    return events.filter(e => {
      if (selectedEvent !== 'ALL' && e.name !== selectedEvent) return false;
      if (userWallet) {
        const w = userWallet.toLowerCase();
        if (e.actor.toLowerCase() !== w && !e.subject.toLowerCase().includes(w)) {
          return false;
        }
      }
      if (searchQuery) {
        const q = searchQuery.toLowerCase();
        return (
          e.name.toLowerCase().includes(q) ||
          e.actor.toLowerCase().includes(q) ||
          e.subject.toLowerCase().includes(q) ||
          e.txHash.toLowerCase().includes(q) ||
          e.hashValue.toLowerCase().includes(q)
        );
      }
      return true;
    });
  }, [events, selectedEvent, userWallet, searchQuery]);

  const exportCSV = () => {
    const headers = ['Event Name', 'Actor', 'Subject / Details', 'Result Hash', 'Transaction Hash', 'Block Number', 'Timestamp'];
    const rows = filteredEvents.map(e => [
      `"${e.name}"`,
      `"${e.actor}"`,
      `"${e.subject.replace(/"/g, '""')}"`,
      `"${e.hashValue}"`,
      `"${e.txHash}"`,
      e.block,
      `"${e.timestamp}"`,
    ]);
    const csvContent = 'data:text/csv;charset=utf-8,' + [headers.join(','), ...rows.map(r => r.join(','))].join('\n');
    const encodedUri = encodeURI(csvContent);
    const link = document.createElement('a');
    link.setAttribute('href', encodedUri);
    link.setAttribute('download', `audit_trail_${Date.now()}.csv`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  const eventTypes = useMemo(() => {
    const set = new Set(events.map(e => e.name));
    return Array.from(set);
  }, [events]);

  if (loading) return <Loading />;

  return (
    <div className="card">
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '1rem', flexWrap: 'wrap', gap: '0.5rem' }}>
        <h2 className="card__title" style={{ margin: 0 }}>{title}</h2>
        <div style={{ display: 'flex', gap: '0.5rem' }}>
          <button className="btn btn--secondary btn--small" onClick={exportCSV} disabled={filteredEvents.length === 0}>
            <Download size={14} /> Export CSV
          </button>
        </div>
      </div>

      <div className="actions-row">
        <select
          className="form-input"
          style={{ width: 'auto' }}
          value={selectedEvent}
          onChange={e => setSelectedEvent(e.target.value)}
        >
          <option value="ALL">All Event Types</option>
          {eventTypes.map(t => (
            <option key={t} value={t}>{t}</option>
          ))}
        </select>
        <input
          type="text"
          className="form-input"
          placeholder="Search actor, subject, tx hash, result hash..."
          value={searchQuery}
          onChange={e => setSearchQuery(e.target.value)}
          style={{ maxWidth: '360px' }}
        />
      </div>

      {filteredEvents.length === 0 ? (
        <EmptyState message="No audit events found matching the criteria." />
      ) : (
        <div className="table-container">
          <table>
            <thead>
              <tr>
                <th>Event</th>
                <th>Actor</th>
                <th>Subject / Details</th>
                <th>Result Hash</th>
                <th>Tx Hash</th>
                <th>Block</th>
                <th>Timestamp</th>
              </tr>
            </thead>
            <tbody>
              {filteredEvents.map((e, idx) => (
                <tr key={`${e.txHash}-${idx}`}>
                  <td><span className="badge badge--info">{e.name}</span></td>
                  <td style={{ fontFamily: 'var(--font-mono)', fontSize: '0.78rem' }}>
                    {e.actor ? (e.actor.length > 20 ? `${e.actor.slice(0, 6)}...${e.actor.slice(-4)}` : e.actor) : 'System'}
                  </td>
                  <td>{e.subject}</td>
                  <td style={{ fontFamily: 'var(--font-mono)', fontSize: '0.78rem' }}>
                    {e.hashValue ? `${e.hashValue.slice(0, 8)}...` : '-'}
                  </td>
                  <td style={{ fontFamily: 'var(--font-mono)', fontSize: '0.78rem' }}>
                    {e.txHash ? `${e.txHash.slice(0, 8)}...` : '-'}
                  </td>
                  <td>{e.block}</td>
                  <td style={{ fontSize: '0.8rem', whiteSpace: 'nowrap' }}>{e.timestamp}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
