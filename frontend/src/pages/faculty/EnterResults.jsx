import React, { useState, useEffect } from 'react';
import { useWeb3 } from '../../context/Web3Context';
import { mapContractError } from '../../utils/crypto';
import { TxPanel, ErrorMessage, SuccessMessage, Loading } from '../../components/shared';
import Papa from 'papaparse';
import { Download, Plus, Trash2 } from 'lucide-react';

export default function EnterResults() {
  const { contract, getReadContract, getWriteContract, account } = useWeb3();

  const [classes, setClasses] = useState([]);
  const [studentsInClass, setStudentsInClass] = useState([]);
  const [selectedClass, setSelectedClass] = useState('');
  const [selectedStudent, setSelectedStudent] = useState('');
  const [examId, setExamId] = useState('');
  const [passPercent, setPassPercent] = useState(40);

  const [subjects, setSubjects] = useState([
    { code: '', marks: '', maxMarks: 100 },
  ]);

  const [txState, setTxState] = useState(null);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');
  const [loading, setLoading] = useState(true);
  const [isSubmitting, setIsSubmitting] = useState(false);

  // Bulk CSV state
  const [bulkRows, setBulkRows] = useState([]);
  const [bulkErrors, setBulkErrors] = useState([]);

  useEffect(() => {
    async function loadFacultyClasses() {
      try {
        const c = contract || getReadContract();
        if (!c || !account) return;

        const fClasses = await c.getFacultyClasses(account);
        const labels = fClasses[1] || [];
        setClasses(labels);
        if (labels.length > 0) {
          setSelectedClass(labels[0]);
        }
        try {
          const pp = await c.passPercent();
          setPassPercent(Number(pp));
        } catch {}
      } catch (err) {
        // Continue
      } finally {
        setLoading(false);
      }
    }
    loadFacultyClasses();
  }, [contract, getReadContract, account]);

  useEffect(() => {
    async function loadStudentsForClass() {
      if (!selectedClass) return;
      try {
        const c = contract || getReadContract();
        if (!c) return;

        const regLogs = await c.queryFilter(c.filters.UserRegistered(), 0, 'latest');
        const list = [];

        for (const log of regLogs) {
          if (Number(log.args.role) === 3) {
            const w = log.args.wallet;
            try {
              const sClass = await c.getStudentClass(w);
              if (sClass[1] === selectedClass) {
                list.push({ rollNo: log.args.id, name: log.args.name });
              }
            } catch {}
          }
        }
        setStudentsInClass(list);
        if (list.length > 0) {
          setSelectedStudent(list[0].rollNo);
        } else {
          setSelectedStudent('');
        }
      } catch {}
    }
    loadStudentsForClass();
  }, [selectedClass, contract, getReadContract]);

  const addSubjectRow = () => {
    if (subjects.length >= 12) {
      setError('Maximum 12 subjects allowed per result.');
      return;
    }
    setSubjects([...subjects, { code: '', marks: 0, maxMarks: 100 }]);
  };

  const removeSubjectRow = (index) => {
    if (subjects.length <= 1) {
      setError('At least one subject is required.');
      return;
    }
    setSubjects(subjects.filter((_, i) => i !== index));
  };

  const updateSubject = (index, field, value) => {
    const updated = [...subjects];
    updated[index][field] = field === 'code' ? value.toUpperCase() : parseInt(value, 10) || 0;
    setSubjects(updated);
  };

  const handleSaveDraft = async () => {
    if (!selectedStudent || !examId.trim()) {
      setError('Please select student and enter Exam ID.');
      return;
    }

    setError('');
    setSuccess('');
    setTxState({ status: 'pending' });
    setIsSubmitting(true);

    try {
      const c = contract || (getWriteContract ? await getWriteContract() : null);
      if (!c) throw new Error('Contract not connected. Please connect MetaMask to Hardhat Local network (Chain ID: 31337).');

      const codes = subjects.map(s => s.code.trim());
      const marksArr = subjects.map(s => s.marks);
      const maxMarksArr = subjects.map(s => s.maxMarks);

      const tx = await c.uploadResult(
        selectedStudent,
        examId.trim(),
        codes,
        marksArr,
        maxMarksArr
      );
      const receipt = await tx.wait();

      setTxState({
        status: 'confirmed',
        hash: receipt.hash,
        blockNumber: receipt.blockNumber,
        gasUsed: receipt.gasUsed,
      });
      setSuccess(`Draft result saved for ${selectedStudent} (${examId}).`);
    } catch (err) {
      const msg = mapContractError(err);
      setError(msg);
      setTxState(null);
    } finally {
      setIsSubmitting(false);
    }
  };

  const handlePublish = async () => {
    if (!selectedStudent || !examId.trim()) {
      setError('Please select student and enter Exam ID.');
      return;
    }

    setError('');
    setSuccess('');
    setTxState({ status: 'pending' });
    setIsSubmitting(true);

    try {
      const c = contract || (getWriteContract ? await getWriteContract() : null);
      if (!c) throw new Error('Contract not connected. Please connect MetaMask to Hardhat Local network (Chain ID: 31337).');

      // Check if result already exists on-chain
      const statusRes = await c.getResultStatus(selectedStudent, examId.trim());
      const exists = Boolean(statusRes[0]);
      const statusNum = Number(statusRes[1]);

      if (statusNum === 1) {
        throw new Error('This result has already been published. Any changes require a formal correction request.');
      }

      if (!exists) {
        // Automatically save as draft first so faculty does not get ResultNotFound
        const codes = subjects.map(s => s.code.trim().toUpperCase());
        const marksArr = subjects.map(s => s.marks);
        const maxMarksArr = subjects.map(s => s.maxMarks);

        if (codes.length === 0) throw new Error('Provide at least one subject.');
        for (let i = 0; i < codes.length; i++) {
          if (!codes[i]) throw new Error(`Subject #${i + 1} code cannot be empty.`);
          if (marksArr[i] > maxMarksArr[i]) {
            throw new Error(`Marks for ${codes[i]} cannot exceed maximum marks.`);
          }
        }

        const draftTx = await c.uploadResult(
          selectedStudent,
          examId.trim(),
          codes,
          marksArr,
          maxMarksArr
        );
        await draftTx.wait();
      }

      const tx = await c.publishResult(selectedStudent, examId.trim());
      const receipt = await tx.wait();

      setTxState({
        status: 'confirmed',
        hash: receipt.hash,
        blockNumber: receipt.blockNumber,
        gasUsed: receipt.gasUsed,
      });
      setSuccess(`Result permanently published on-chain for ${selectedStudent} (${examId}).`);
    } catch (err) {
      const msg = mapContractError(err);
      setError(msg);
      setTxState(null);
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleBulkUpload = (e) => {
    const file = e.target.files[0];
    if (!file) return;

    setError('');
    setBulkErrors([]);
    setBulkRows([]);

    Papa.parse(file, {
      header: true,
      skipEmptyLines: true,
      complete: (results) => {
        const rows = results.data;
        const studentMap = {};
        const errors = [];

        for (let i = 0; i < rows.length; i++) {
          const r = rows[i];
          const rowNum = i + 2;
          const roll = (r.rollNo || '').trim();
          const eId = (r.examId || '').trim();
          const sub = (r.subjectCode || '').trim();
          const m = parseInt(r.marks, 10);
          const mm = parseInt(r.maxMarks, 10);

          if (!roll) { errors.push({ row: rowNum, reason: 'Missing roll number' }); continue; }
          if (!eId) { errors.push({ row: rowNum, reason: 'Missing exam ID' }); continue; }
          if (!sub) { errors.push({ row: rowNum, reason: 'Missing subject code' }); continue; }
          if (isNaN(m) || isNaN(mm) || mm === 0 || m > mm) {
            errors.push({ row: rowNum, reason: `Invalid marks: ${m}/${mm}` });
            continue;
          }

          const key = `${roll}__${eId}`;
          if (!studentMap[key]) {
            studentMap[key] = { rollNo: roll, examId: eId, subjects: [], marks: [], maxMarks: [] };
          }
          studentMap[key].subjects.push(sub);
          studentMap[key].marks.push(m);
          studentMap[key].maxMarks.push(mm);
        }

        const grouped = Object.values(studentMap);
        for (const g of grouped) {
          if (g.subjects.length > 12) {
            errors.push({ row: '-', reason: `Student ${g.rollNo} exceeds 12 subjects` });
          }
        }

        setBulkErrors(errors);
        setBulkRows(grouped);
      },
    });
  };

  const submitBulkDrafts = async () => {
    if (bulkRows.length === 0 || bulkErrors.length > 0) return;

    setError('');
    setSuccess('');
    setTxState({ status: 'pending' });
    setIsSubmitting(true);

    try {
      if (!contract) throw new Error('Contract not connected');

      for (const row of bulkRows) {
        const tx = await contract.uploadResult(
          row.rollNo,
          row.examId,
          row.subjects,
          row.marks,
          row.maxMarks
        );
        await tx.wait();
      }

      setSuccess(`Uploaded ${bulkRows.length} results as drafts.`);
      setBulkRows([]);
    } catch (err) {
      const msg = mapContractError(err);
      setError(msg);
      setTxState(null);
    } finally {
      setIsSubmitting(false);
    }
  };

  const downloadResultsTemplate = () => {
    const csv = 'rollNo,examId,subjectCode,marks,maxMarks\nCOMP2024001,SEM3-DEC2025,DSA,82,100\nCOMP2024001,SEM3-DEC2025,OS,74,100\n';
    const link = document.createElement('a');
    link.setAttribute('href', encodeURI('data:text/csv;charset=utf-8,' + csv));
    link.setAttribute('download', 'results_template.csv');
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  if (loading) return <Loading />;

  return (
    <div>
      <h1 className="page-title">
        Enter & Publish Examination Results
      </h1>

      <ErrorMessage error={error} />
      <SuccessMessage message={success} />
      <TxPanel tx={txState} />

      <div className="card">
        <h2 className="card__title">Direct Result Entry</h2>

        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: '1rem', marginBottom: '1rem' }}>
          <div className="form-group">
            <label>Assigned Class</label>
            <select
              className="form-input"
              value={selectedClass}
              onChange={e => setSelectedClass(e.target.value)}
              disabled={isSubmitting}
            >
              {classes.map(c => (
                <option key={c} value={c}>{c}</option>
              ))}
            </select>
          </div>

          <div className="form-group">
            <label>Student</label>
            <select
              className="form-input"
              value={selectedStudent}
              onChange={e => setSelectedStudent(e.target.value)}
              disabled={isSubmitting || studentsInClass.length === 0}
            >
              {studentsInClass.length === 0 ? (
                <option value="">No students in this class</option>
              ) : (
                studentsInClass.map(s => (
                  <option key={s.rollNo} value={s.rollNo}>{s.rollNo} - {s.name}</option>
                ))
              )}
            </select>
          </div>

          <div className="form-group">
            <label>Examination ID</label>
            <input
              type="text"
              className="form-input"
              value={examId}
              onChange={e => setExamId(e.target.value)}
              placeholder="e.g. SEM3-DEC2025"
              disabled={isSubmitting}
            />
          </div>
        </div>

        <h3 style={{ fontSize: '1rem', marginBottom: '0.25rem' }}>Subject Marks (Maximum 12)</h3>
        <p style={{ fontSize: '0.9rem', color: 'var(--text-muted)', marginBottom: '0.75rem' }}>
          Pass mark: {passPercent} percent of the maximum in each subject
        </p>
        <div className="table-container" style={{ marginBottom: '1rem' }}>
          <table>
            <thead>
              <tr>
                <th>Subject Code</th>
                <th>Marks Obtained</th>
                <th>Maximum Marks</th>
                <th>Result</th>
                <th>Action</th>
              </tr>
            </thead>
            <tbody>
              {subjects.map((s, idx) => {
                const isPassed = s.marks > 0 && (s.marks * 100 >= s.maxMarks * passPercent);
                return (
                  <tr key={idx}>
                    <td>
                      <input
                        type="text"
                        className="form-input"
                        value={s.code}
                        onChange={e => updateSubject(idx, 'code', e.target.value)}
                        placeholder="e.g. DSA"
                        disabled={isSubmitting}
                      />
                    </td>
                    <td>
                      <input
                        type="number"
                        className="form-input"
                        value={s.marks}
                        onChange={e => updateSubject(idx, 'marks', e.target.value)}
                        min="0"
                        max="1000"
                        disabled={isSubmitting}
                      />
                    </td>
                    <td>
                      <input
                        type="number"
                        className="form-input"
                        value={s.maxMarks}
                        onChange={e => updateSubject(idx, 'maxMarks', e.target.value)}
                        min="1"
                        max="1000"
                        disabled={isSubmitting}
                      />
                    </td>
                    <td>
                      <span className={`badge ${isPassed ? 'badge--success' : 'badge--error'}`}>
                        {isPassed ? 'Pass' : 'Fail'}
                      </span>
                    </td>
                    <td>
                      <button
                        className="btn btn--danger btn--small"
                        onClick={() => removeSubjectRow(idx)}
                        disabled={isSubmitting}
                      >
                        <Trash2 size={14} />
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>

        <button
          className="btn btn--secondary btn--small"
          onClick={addSubjectRow}
          disabled={isSubmitting || subjects.length >= 12}
          style={{ marginBottom: '1.5rem' }}
        >
          <Plus size={14} /> Add Subject
        </button>

        {subjects.length > 0 && (
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '1rem', background: '#FAFAFB', borderRadius: 'var(--radius-control)', marginBottom: '1.5rem' }}>
            <div>
              <span style={{ fontSize: '0.9rem', color: 'var(--text-muted)', marginRight: '0.5rem' }}>Projected Overall Result:</span>
              <span className={`badge ${subjects.every(s => s.marks > 0 && (s.marks * 100 >= s.maxMarks * passPercent)) ? 'badge--success' : 'badge--error'}`} style={{ fontSize: '0.9rem' }}>
                {subjects.every(s => s.marks > 0 && (s.marks * 100 >= s.maxMarks * passPercent)) ? 'Pass' : 'Fail'}
              </span>
            </div>
            <span style={{ fontSize: '0.85rem', color: 'var(--text-muted)' }}>
              {subjects.every(s => s.marks > 0 && (s.marks * 100 >= s.maxMarks * passPercent))
                ? 'All subjects meet or exceed passing threshold.'
                : 'One or more subjects below passing threshold.'}
            </span>
          </div>
        )}

        <div style={{ display: 'flex', gap: '0.75rem' }}>
          <button
            className="btn btn--secondary"
            onClick={handleSaveDraft}
            disabled={isSubmitting || !selectedStudent}
          >
            {isSubmitting ? <span className="spinner"></span> : 'Save as Draft'}
          </button>
          <button
            className="btn btn--primary"
            onClick={handlePublish}
            disabled={isSubmitting || !selectedStudent}
          >
            {isSubmitting ? <span className="spinner"></span> : 'Publish Result to Blockchain'}
          </button>
        </div>
      </div>

      <div className="card" style={{ marginTop: '1.5rem' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '1rem' }}>
          <h2 className="card__title" style={{ margin: 0 }}>Bulk Upload Results (CSV)</h2>
          <button className="btn btn--secondary btn--small" onClick={downloadResultsTemplate}>
            <Download size={14} /> Download CSV Template
          </button>
        </div>

        <div className="form-group">
          <label>Select CSV file (columns: rollNo, examId, subjectCode, marks, maxMarks)</label>
          <input
            type="file"
            accept=".csv"
            className="form-input"
            onChange={handleBulkUpload}
            disabled={isSubmitting}
          />
        </div>

        {bulkErrors.length > 0 && (
          <div className="alert alert--error">
            <strong>Validation errors found:</strong>
            <ul style={{ marginTop: '0.5rem', paddingLeft: '1.2rem', fontSize: '0.85rem' }}>
              {bulkErrors.map((err, idx) => (
                <li key={idx}>Row {err.row}: {err.reason}</li>
              ))}
            </ul>
          </div>
        )}

        {bulkRows.length > 0 && bulkErrors.length === 0 && (
          <div>
            <div className="alert alert--success">
              Validated {bulkRows.length} student result records.
            </div>
            <button
              className="btn btn--primary"
              onClick={submitBulkDrafts}
              disabled={isSubmitting}
            >
              Upload All as Drafts
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
