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

/**
 * Maps custom contract errors and RPC errors to human-readable messages.
 */
export function mapContractError(error) {
  if (!error) return 'An unknown error occurred.';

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

  return message;
}
