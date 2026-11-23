import React, { useState, useEffect } from 'react';
import { useWeb3 } from '../../context/Web3Context';
import { useAuth } from '../../context/AuthContext';
import { Loading, EmptyState } from '../../components/shared';

export default function FacultyClasses() {
  const { contract, getReadContract, account } = useWeb3();
  const { user } = useAuth();
  const [classes, setClasses] = useState([]);
  const [studentsByClass, setStudentsByClass] = useState({});
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    async function loadClassesAndStudents() {
      try {
        const c = contract || getReadContract();
        if (!c || !account) return;

        // Fetch faculty classes
        const fClasses = await c.getFacultyClasses(account);
        const classLabels = fClasses[1] || [];
        setClasses(classLabels);

        // Fetch students and group by class
        const regLogs = await c.queryFilter(c.filters.UserRegistered(), 0, 'latest');
        const mapping = {};
        for (const cls of classLabels) {
          mapping[cls] = [];
        }

        for (const log of regLogs) {
          const role = Number(log.args.role);
          if (role === 3) { // Student
            const studentWallet = log.args.wallet;
            try {
              const sClass = await c.getStudentClass(studentWallet);
              const label = sClass[1];
              if (mapping[label]) {
                mapping[label].push({
                  rollNo: log.args.id,
                  name: log.args.name,
                  wallet: studentWallet,
                });
              }
            } catch {}
          }
        }

        setStudentsByClass(mapping);
      } catch (err) {
        // Continue
      } finally {
        setLoading(false);
      }
    }

    loadClassesAndStudents();
  }, [contract, getReadContract, account]);

  if (loading) return <Loading />;

  return (
    <div>
      <h1 className="card__title" style={{ fontSize: '1.4rem', marginBottom: '1.5rem' }}>
        My Assigned Classes & Enrolled Students
      </h1>

      {classes.length === 0 ? (
        <EmptyState message="No classes have been assigned to your faculty wallet." />
      ) : (
        classes.map(cls => {
          const students = studentsByClass[cls] || [];
          return (
            <div key={cls} className="card" style={{ marginBottom: '1.5rem' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '1rem' }}>
                <h2 className="card__title" style={{ margin: 0 }}>Class: {cls}</h2>
                <span className="badge badge--info">{students.length} Students</span>
              </div>

              {students.length === 0 ? (
                <EmptyState message="No students currently registered in this class." />
              ) : (
                <div className="table-container">
                  <table>
                    <thead>
                      <tr>
                        <th>Roll Number</th>
                        <th>Student Name</th>
                        <th>Wallet Address</th>
                      </tr>
                    </thead>
                    <tbody>
                      {students.map(s => (
                        <tr key={s.rollNo}>
                          <td style={{ fontWeight: 600 }}>{s.rollNo}</td>
                          <td>{s.name}</td>
                          <td style={{ fontFamily: 'var(--font-mono)', fontSize: '0.8rem' }}>
                            {s.wallet}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          );
        })
      )}
    </div>
  );
}
