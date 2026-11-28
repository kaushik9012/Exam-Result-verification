import { ethers } from 'ethers';
import contractConfig from '../contracts/ExamResultRegistry.json' with { type: 'json' };

const iface = new ethers.Interface(contractConfig.abi);

/**
 * Computes the keccak256 hash of a result matching ExamResultRegistry.sol
 * Formula: keccak256(abi.encode(string rollNo, string examId, string[] subjects, uint16[] marks, uint16[] maxMarks, uint8 passPercent))
 */
export function computeResultHash(rollNo, examId, subjects, marks, maxMarks, passPercent = 40) {
  const abiCoder = ethers.AbiCoder.defaultAbiCoder();
  const encoded = abiCoder.encode(
    ['string', 'string', 'string[]', 'uint16[]', 'uint16[]', 'uint8'],
    [rollNo, examId, subjects, marks, maxMarks, Number(passPercent)]
  );
  return ethers.keccak256(encoded);
}

// Error names mapped to human-readable explanations
const ERROR_NAME_MAP = {
  ResultNotFound: 'No draft result was found for this student and exam. Please save the result as a draft first before publishing.',
  ResultAlreadyPublished: 'This result has already been published. Any changes require a formal correction request.',
  ResultNotPublished: 'This result has not been published yet.',
  ClassNotAssigned: 'This student belongs to a class that is not assigned to your faculty account.',
  ClassAlreadyAssigned: 'This class is already assigned to this faculty.',
  UserNotFound: 'User record not found on the blockchain.',
  UserInactive: 'This user account is currently deactivated.',
  Unauthorized: 'You do not have permission to perform this action.',
  DuplicateWallet: 'This wallet address is already registered in the system.',
  DuplicateId: 'This ID or roll number is already registered.',
  DuplicateInBatch: 'Duplicate ID or roll number detected within the batch.',
  AdminCannotBeRegistered: 'The contract admin wallet cannot be registered as another role.',
  ZeroAddress: 'Wallet address cannot be zero.',
  InvalidClassFormat: 'Invalid class code format. Use uppercase alphanumeric characters and hyphens (e.g. SE-COMP).',
  ArrayLengthMismatch: 'Data array lengths do not match.',
  EmptyArray: 'Cannot submit an empty list.',
  TooManySubjects: 'Maximum 12 subjects allowed per result.',
  MarksExceedMax: 'Marks obtained cannot exceed maximum marks.',
  InvalidMaxMarks: 'Maximum marks must be between 1 and 1000.',
  BatchTooLarge: 'Batch size exceeds the maximum limit of 25 records.',
  CorrectionNotFound: 'Correction request not found.',
  CorrectionAlreadyProcessed: 'This correction request has already been approved or rejected.',
  RevaluationNotFound: 'Revaluation request not found.',
  RevaluationWindowClosed: 'The revaluation request window has closed for this result version.',
  DuplicateOpenRevaluation: 'An open revaluation request already exists for this result version.',
  InvalidStatusTransition: 'Action not permitted in current revaluation status.',
  NotAssignedFaculty: 'The selected faculty is not assigned to the student class or is inactive.',
  NotAssignedExaminer: 'Examiner is not assigned to the student class.',
  ChangeNotRecommended: 'No mark change was recommended by faculty.',
  ReturnLimitReached: 'Revaluation request has already been returned to faculty once.',
  InvalidSubjectIndex: 'Invalid, duplicate, or out-of-range subject index selected.',
  InvalidReasonLength: 'Reason must be between 10 and 200 characters.',
  InvalidRemarksLength: 'Faculty remarks must be between 10 and 200 characters.',
  InvalidNoteLength: 'Examiner note must be between 10 and 200 characters.',
  InvalidWindow: 'Revaluation window must be between 1 and 30 days.',
  InvalidPassPercent: 'Pass percentage must be between 1 and 100.',
  NoEtherAccepted: 'The contract does not accept direct Ether payments.',
};

/**
 * Maps custom contract errors and RPC errors to human-readable messages.
 */
export function mapContractError(error) {
  if (!error) return 'An unknown error occurred.';

  // 1. Try parsing error data using ethers Interface
  const rawData =
    error.data ||
    (error.info && error.info.error && error.info.error.data) ||
    (error.error && error.error.data) ||
    '';

  if (typeof rawData === 'string' && rawData.startsWith('0x') && rawData.length >= 10) {
    try {
      const parsed = iface.parseError(rawData.slice(0, 10));
      if (parsed && ERROR_NAME_MAP[parsed.name]) {
        return ERROR_NAME_MAP[parsed.name];
      }
    } catch {}
  }

  // 2. Check if error message contains a hex selector that matches contract ABI
  if (typeof error.message === 'string') {
    const match = error.message.match(/data="?(0x[a-fA-F0-9]{8})/);
    if (match) {
      try {
        const parsed = iface.parseError(match[1]);
        if (parsed && ERROR_NAME_MAP[parsed.name]) {
          return ERROR_NAME_MAP[parsed.name];
        }
      } catch {}
    }
  }

  const message = error.message || error.toString();

  // Check known error names directly in string
  for (const [errName, friendlyMsg] of Object.entries(ERROR_NAME_MAP)) {
    if (message.includes(errName)) {
      return friendlyMsg;
    }
  }

  if (message.includes('user rejected') || message.includes('ACTION_REJECTED')) {
    return 'Transaction was rejected in MetaMask.';
  }
  if (
    message.toLowerCase().includes('nonce too high') ||
    message.toLowerCase().includes('nonce too low') ||
    message.includes('NONCE_EXPIRED') ||
    message.toLowerCase().includes('replacement transaction underpriced') ||
    message.toLowerCase().includes('replacement fee too low') ||
    message.toLowerCase().includes('nonce has already been used')
  ) {
    return 'MetaMask transaction nonce is out of sync with the local blockchain. In MetaMask: click your account menu or gear icon > Settings > Advanced > Clear activity tab data (or Reset account), then try again.';
  }

  return message;
}
