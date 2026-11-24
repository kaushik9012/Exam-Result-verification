'use strict';

const db = require('./db');
const { getContract, getProvider } = require('./contract');
const { sendRevaluationNotificationEmail, isSmtpConfigured } = require('./mailer');
const logger = require('./logger');

const insertNotification = db.prepare(`
  INSERT INTO notifications (user_id, request_id, type, created_at)
  VALUES (?, ?, ?, ?)
`);

const isEventProcessed = db.prepare(`
  SELECT 1 FROM processed_events WHERE event_id = ?
`);

const markEventProcessed = db.prepare(`
  INSERT INTO processed_events (event_id, processed_at)
  VALUES (?, ?)
`);

const getSyncState = db.prepare(`
  SELECT last_block FROM event_sync_state WHERE key = 'revaluation_events'
`);

const updateSyncState = db.prepare(`
  INSERT INTO event_sync_state (key, last_block)
  VALUES ('revaluation_events', ?)
  ON CONFLICT(key) DO UPDATE SET last_block = excluded.last_block
`);

let isListening = false;

async function safeSendEmail(params) {
  if (!isSmtpConfigured() || !params.email) {
    return;
  }
  try {
    await sendRevaluationNotificationEmail(params);
  } catch (err) {
    logger.warn('Failed to send revaluation notification email', {
      recipient: params.email,
      requestId: params.requestId,
      error: err.message,
    });
  }
}

async function handleRevaluationRequested(idBn, resultKey, studentWallet, version, event) {
  const reqId = Number(idBn);
  const now = Math.floor(Date.now() / 1000);

  // 1. Notify Student
  const student = db.prepare('SELECT id, email FROM users WHERE LOWER(wallet) = LOWER(?)').get(studentWallet);
  if (student) {
    insertNotification.run(student.id, reqId, 'RevaluationRequested', now);
    await safeSendEmail({
      email: student.email,
      name: student.id,
      requestId: reqId,
      status: 'Submitted',
      message: 'Your revaluation request has been submitted and is awaiting screening.',
    });
  }

  // 2. Notify assigned examiners for the student's class
  try {
    const contract = getContract();
    const [classHash, classLabel] = await contract.getStudentClass(studentWallet);
    const examiners = db.prepare("SELECT id, email, wallet FROM users WHERE role = 'examiner' AND status = 'Activated'").all();

    for (const examiner of examiners) {
      if (!examiner.wallet) continue;
      const isAssigned = await contract.examinerClasses(examiner.wallet, classHash);
      if (isAssigned) {
        insertNotification.run(examiner.id, reqId, 'RevaluationRequested', now);
        await safeSendEmail({
          email: examiner.email,
          name: examiner.id,
          requestId: reqId,
          status: 'Submitted',
          message: `A new revaluation request has been submitted for class ${classLabel} and is awaiting screening.`,
        });
      }
    }
  } catch (err) {
    logger.warn('Error querying examiner assignments for notification', { error: err.message });
  }
}

async function handleRevaluationScreened(idBn, examinerWallet, accepted, facultyWallet, event) {
  const reqId = Number(idBn);
  const now = Math.floor(Date.now() / 1000);
  const contract = getContract();

  let studentWallet = null;
  try {
    const reqData = await contract.getRevaluation(reqId);
    studentWallet = reqData.student;
  } catch {
    // Fallback if read reverts
  }

  const student = studentWallet
    ? db.prepare('SELECT id, email FROM users WHERE LOWER(wallet) = LOWER(?)').get(studentWallet)
    : null;

  if (accepted) {
    // Notify Faculty
    const faculty = db.prepare('SELECT id, email FROM users WHERE LOWER(wallet) = LOWER(?)').get(facultyWallet);
    if (faculty) {
      insertNotification.run(faculty.id, reqId, 'RevaluationAssigned', now);
      await safeSendEmail({
        email: faculty.email,
        name: faculty.id,
        requestId: reqId,
        status: 'WithFaculty',
        message: 'A revaluation request has been screened and forwarded to you for academic review.',
      });
    }

    // Notify Student
    if (student) {
      insertNotification.run(student.id, reqId, 'RevaluationScreened', now);
      await safeSendEmail({
        email: student.email,
        name: student.id,
        requestId: reqId,
        status: 'WithFaculty',
        message: 'Your revaluation request has been screened and forwarded to faculty for review.',
      });
    }
  } else {
    // Rejected: Notify Student
    if (student) {
      insertNotification.run(student.id, reqId, 'RevaluationRejected', now);
      await safeSendEmail({
        email: student.email,
        name: student.id,
        requestId: reqId,
        status: 'Rejected',
        message: 'Your revaluation request has been screened and rejected.',
      });
    }
  }
}

async function handleRevaluationReviewed(idBn, facultyWallet, changeRecommended, proposedHash, event) {
  const reqId = Number(idBn);
  const now = Math.floor(Date.now() / 1000);
  const contract = getContract();

  try {
    const reqData = await contract.getRevaluation(reqId);
    const examiner = db.prepare('SELECT id, email FROM users WHERE LOWER(wallet) = LOWER(?)').get(reqData.examiner);
    if (examiner) {
      insertNotification.run(examiner.id, reqId, 'RevaluationReviewed', now);
      await safeSendEmail({
        email: examiner.email,
        name: examiner.id,
        requestId: reqId,
        status: 'FacultyReviewed',
        message: 'The faculty review for this revaluation request has been submitted and awaits your finalization.',
      });
    }
  } catch (err) {
    logger.warn('Error reading request for RevaluationReviewed event', { error: err.message });
  }
}

async function handleRevaluationReturned(idBn, examinerWallet, event) {
  const reqId = Number(idBn);
  const now = Math.floor(Date.now() / 1000);
  const contract = getContract();

  try {
    const reqData = await contract.getRevaluation(reqId);
    const faculty = db.prepare('SELECT id, email FROM users WHERE LOWER(wallet) = LOWER(?)').get(reqData.faculty);
    if (faculty) {
      insertNotification.run(faculty.id, reqId, 'RevaluationReturned', now);
      await safeSendEmail({
        email: faculty.email,
        name: faculty.id,
        requestId: reqId,
        status: 'ReturnedToFaculty',
        message: 'The examiner has returned this revaluation request for reconsideration.',
      });
    }
  } catch (err) {
    logger.warn('Error reading request for RevaluationReturned event', { error: err.message });
  }
}

async function handleRevaluationFinalized(idBn, examinerWallet, approved, newVersion, newResultHash, event) {
  const reqId = Number(idBn);
  const now = Math.floor(Date.now() / 1000);
  const contract = getContract();
  const outcome = approved ? 'Approved' : 'Upheld';

  try {
    const reqData = await contract.getRevaluation(reqId);
    const student = db.prepare('SELECT id, email FROM users WHERE LOWER(wallet) = LOWER(?)').get(reqData.student);
    if (student) {
      insertNotification.run(student.id, reqId, 'RevaluationFinalized', now);
      await safeSendEmail({
        email: student.email,
        name: student.id,
        requestId: reqId,
        status: outcome,
        message: `Your revaluation request has been finalized with outcome: ${outcome}. Please log in to the Student Portal to see details.`,
      });
    }
  } catch (err) {
    logger.warn('Error reading request for RevaluationFinalized event', { error: err.message });
  }
}

async function processEvent(eventName, args, eventLog) {
  const txHash = eventLog.transactionHash || eventLog.log?.transactionHash || 'tx';
  const logIndex = eventLog.index !== undefined ? eventLog.index : (eventLog.logIndex !== undefined ? eventLog.logIndex : '0');
  const eventId = `${eventName}:${txHash}:${logIndex}`;

  if (isEventProcessed.get(eventId)) {
    return;
  }

  const now = Math.floor(Date.now() / 1000);
  markEventProcessed.run(eventId, now);

  switch (eventName) {
    case 'RevaluationRequested':
      await handleRevaluationRequested(args[0], args[1], args[2], args[3], eventLog);
      break;
    case 'RevaluationScreened':
      await handleRevaluationScreened(args[0], args[1], args[2], args[3], eventLog);
      break;
    case 'RevaluationReviewed':
      await handleRevaluationReviewed(args[0], args[1], args[2], args[3], eventLog);
      break;
    case 'RevaluationReturned':
      await handleRevaluationReturned(args[0], args[1], eventLog);
      break;
    case 'RevaluationFinalized':
      await handleRevaluationFinalized(args[0], args[1], args[2], args[3], args[4], eventLog);
      break;
  }

  if (eventLog.blockNumber) {
    updateSyncState.run(Number(eventLog.blockNumber));
  }
}

async function syncPastEvents() {
  try {
    const contract = getContract();
    const provider = getProvider();
    const currentBlock = await provider.getBlockNumber();

    const syncRow = getSyncState.get();
    const fromBlock = syncRow && syncRow.last_block ? syncRow.last_block + 1 : 0;

    if (fromBlock > currentBlock) {
      return;
    }

    logger.info('Catching up revaluation events', { fromBlock, currentBlock });

    const eventNames = [
      'RevaluationRequested',
      'RevaluationScreened',
      'RevaluationReviewed',
      'RevaluationReturned',
      'RevaluationFinalized',
    ];

    for (const name of eventNames) {
      try {
        const filter = contract.filters[name]();
        const events = await contract.queryFilter(filter, fromBlock, currentBlock);
        for (const ev of events) {
          await processEvent(name, ev.args, ev);
        }
      } catch (filterErr) {
        logger.warn(`Failed catch-up scan for event ${name}`, { error: filterErr.message });
      }
    }

    updateSyncState.run(currentBlock);
  } catch (err) {
    logger.warn('Could not sync past revaluation events (blockchain node may be starting up)', {
      error: err.message,
    });
  }
}

function startEventListener() {
  if (isListening) return;

  try {
    const contract = getContract();

    // Catch up missed events on startup
    syncPastEvents().catch((err) => {
      logger.warn('Initial event catch-up error', { error: err.message });
    });

    // Real-time listeners
    contract.on('RevaluationRequested', async (id, resultKey, student, version, event) => {
      await processEvent('RevaluationRequested', [id, resultKey, student, version], event);
    });

    contract.on('RevaluationScreened', async (id, examiner, accepted, faculty, event) => {
      await processEvent('RevaluationScreened', [id, examiner, accepted, faculty], event);
    });

    contract.on('RevaluationReviewed', async (id, faculty, changeRecommended, proposedHash, event) => {
      await processEvent('RevaluationReviewed', [id, faculty, changeRecommended, proposedHash], event);
    });

    contract.on('RevaluationReturned', async (id, examiner, event) => {
      await processEvent('RevaluationReturned', [id, examiner], event);
    });

    contract.on('RevaluationFinalized', async (id, examiner, approved, newVersion, newResultHash, event) => {
      await processEvent('RevaluationFinalized', [id, examiner, approved, newVersion, newResultHash], event);
    });

    isListening = true;
    logger.info('Revaluation event listener initialized successfully');
  } catch (err) {
    logger.warn('Event listener could not be started immediately', { error: err.message });
  }
}

module.exports = {
  startEventListener,
  syncPastEvents,
  processEvent,
};
