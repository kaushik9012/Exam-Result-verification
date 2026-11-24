import { ethers } from 'ethers';

/**
 * Computes the keccak256 hash of a result matching ExamResultRegistry.sol
 * Formula: keccak256(abi.encode(string rollNo, string examId, string[] subjects, uint16[] marks, uint16[] maxMarks))
 */
export function computeResultHash(rollNo, examId, subjects, marks, maxMarks) {
  const abiCoder = ethers.AbiCoder.defaultAbiCoder();
  const encoded = abiCoder.encode(
    ['string', 'string', 'string[]', 'uint16[]', 'uint16[]'],
    [rollNo, examId, subjects, marks, maxMarks]
  );
  return ethers.keccak256(encoded);
}

// Error selectors generated from Solidity custom errors
const CUSTOM_ERROR_SELECTORS = {
  '0x71fe185b': 'This wallet address is already registered in the system (DuplicateWallet).',
  '0xe13cb1d3': 'This ID or roll number is already registered (DuplicateId).',
  '0x82b42900': 'You do not have permission to perform this action (Unauthorized).',
  '0xd92e233d': 'Wallet address cannot be zero (ZeroAddress).',
  '0x41ab9485': 'The contract admin wallet cannot be registered as another role (AdminCannotBeRegistered).',
  '0xbb4be2a7': 'User record not found on the blockchain (UserNotFound).',
  '0x0c99b844': 'This user account is currently deactivated (UserInactive).',
  '0x6424e4d6': 'This class is not assigned to your faculty account (ClassNotAssigned).',
  '0xa553c6e9': 'Invalid class code format. Use uppercase alphanumeric characters and hyphens (InvalidClassFormat).',
  '0x3b99b53d': 'Data array lengths do not match (ArrayLengthMismatch).',
  '0x3d0dc823': 'Cannot submit an empty list (EmptyArray).',
  '0xa4a2829d': 'Maximum 12 subjects allowed per result (TooManySubjects).',
  '0x4523bb80': 'Marks obtained cannot exceed maximum marks (MarksExceedMax).',
  '0x33446b84': 'Maximum marks must be between 1 and 1000 (InvalidMaxMarks).',
  '0x3a48e77c': 'Batch size exceeds the maximum limit of 25 records (BatchTooLarge).',
  '0x81e9f140': 'No result record found for this student and exam (ResultNotFound).',
  '0x685fc346': 'This result has already been published. Any changes require a formal correction request (ResultAlreadyPublished).',
  '0x64cb7a3e': 'This result has not been published yet (ResultNotPublished).',
  '0x5a23075c': 'Correction request not found (CorrectionNotFound).',
  '0x1a87e38f': 'This correction request has already been processed (CorrectionAlreadyProcessed).',
  '0x17c9135a': 'The contract does not accept direct Ether payments (NoEtherAccepted).',
  '0x6d2c4740': 'This class is already assigned to this faculty (ClassAlreadyAssigned).',
};

/**
 * Maps custom contract errors and RPC errors to human-readable messages.
 */
export function mapContractError(error) {
  if (!error) return 'An unknown error occurred.';

  // Check for hex error selector in error data or message
  const rawData = error.data || (error.info && error.info.error && error.info.error.data) || '';
  for (const [selector, friendlyMsg] of Object.entries(CUSTOM_ERROR_SELECTORS)) {
    if (typeof rawData === 'string' && rawData.toLowerCase().startsWith(selector.toLowerCase())) {
      return friendlyMsg;
    }
    if (typeof error.message === 'string' && error.message.toLowerCase().includes(selector.toLowerCase())) {
      return friendlyMsg;
    }
  }

  const message = error.message || error.toString();

  if (message.includes('DuplicateWallet')) {
    return 'This wallet address is already registered in the system.';
  }
  if (message.includes('DuplicateId')) {
    return 'This ID or roll number is already registered.';
  }
  if (message.includes('DuplicateInBatch')) {
    return 'Duplicate ID or roll number detected within the batch.';
  }
  if (message.includes('AdminCannotBeRegistered')) {
    return 'The contract admin wallet cannot be registered as another role.';
  }
  if (message.includes('Unauthorized')) {
    return 'You do not have permission to perform this action.';
  }
  if (message.includes('ZeroAddress')) {
    return 'Wallet address cannot be zero.';
  }
  if (message.includes('UserNotFound')) {
    return 'User record not found on the blockchain.';
  }
  if (message.includes('UserInactive')) {
    return 'This user account is currently deactivated.';
  }
  if (message.includes('ClassNotAssigned')) {
    return 'This class is not assigned to your faculty account.';
  }
  if (message.includes('InvalidClassFormat')) {
    return 'Invalid class code format. Use uppercase alphanumeric characters and hyphens (e.g. SE-COMP).';
  }
  if (message.includes('ArrayLengthMismatch')) {
    return 'Data array lengths do not match.';
  }
  if (message.includes('EmptyArray')) {
    return 'Cannot submit an empty list.';
  }
  if (message.includes('TooManySubjects')) {
    return 'Maximum 12 subjects allowed per result.';
  }
  if (message.includes('MarksExceedMax')) {
    return 'Marks obtained cannot exceed maximum marks.';
  }
  if (message.includes('InvalidMaxMarks')) {
    return 'Maximum marks must be between 1 and 1000.';
  }
  if (message.includes('BatchTooLarge')) {
    return 'Batch size exceeds the maximum limit of 25 records per transaction.';
  }
  if (message.includes('ResultNotFound')) {
    return 'No result record found for this student and exam.';
  }
  if (message.includes('ResultAlreadyPublished')) {
    return 'This result has already been published. Any changes require a formal correction request.';
  }
  if (message.includes('ResultNotPublished')) {
    return 'This result has not been published yet.';
  }
  if (message.includes('CorrectionNotFound')) {
    return 'Correction request not found.';
  }
  if (message.includes('CorrectionAlreadyProcessed')) {
    return 'This correction request has already been approved or rejected.';
  }
  if (message.includes('NoEtherAccepted')) {
    return 'The contract does not accept direct Ether payments.';
  }
  if (message.includes('ClassAlreadyAssigned')) {
    return 'This class is already assigned to this faculty.';
  }
  if (message.includes('AdminTransferNotProposed')) {
    return 'No admin transfer has been proposed.';
  }
  if (message.includes('NotPendingAdmin')) {
    return 'Your wallet is not the designated pending admin.';
  }
  if (message.includes('user rejected') || message.includes('ACTION_REJECTED')) {
    return 'Transaction was rejected in MetaMask.';
  }
  if (message.toLowerCase().includes('nonce too high') || message.toLowerCase().includes('nonce too low') || message.includes('NONCE_EXPIRED')) {
    return 'MetaMask transaction nonce is out of sync with the local blockchain. In MetaMask: click your account menu or gear icon > Settings > Advanced > Clear activity tab data (or Reset account), then try again.';
  }

  return message;
}
