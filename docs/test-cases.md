# Test Cases Specification and Verification Report

This document records the comprehensive test suite executed against the ExamResultRegistry smart contract, covering 83 test scenarios spanning functional paths, security boundaries, role-based access restrictions, and cryptographic validations.

| Test ID | Description | Input / Condition | Expected Result | Actual Result |
|---|---|---|---|---|
| TC-01 | Deployment sets admin correctly | Contract deployed by deployer account | Deployer address set as admin; User struct initialized with Role.Admin | Pass |
| TC-02 | Register single faculty | Admin registers faculty wallet, ID FAC001, name, class CS-A | Faculty registered with Role.Faculty; active=true; class assigned | Pass |
| TC-03 | Register single student | Admin registers student wallet, roll STU001, name, class CS-A | Student registered with Role.Student; active=true; studentClass set | Pass |
| TC-04 | Register faculty in batch | Arrays of 2 faculty with wallets, IDs, names, classes | Both faculty registered and classes mapped | Pass |
| TC-05 | Register students in batch | Arrays of 2 students with wallets, rollNos, names, classes | Both students registered and classes mapped | Pass |
| TC-06 | Assign additional class to faculty | Admin assigns class CS-B to existing faculty | Faculty class list contains CS-B; ClassAssigned emitted | Pass |
| TC-07 | Upload draft result | Assigned faculty uploads result for STU001 | Status set to Draft; ResultDrafted emitted; Version 1 created | Pass |
| TC-08 | Overwrite draft before publish | Faculty uploads new marks for existing draft | Version 1 updated with new marks and hash; status remains Draft | Pass |
| TC-09 | Publish draft result | Faculty calls publishResult for STU001 | Status changed to Published; ResultPublished emitted | Pass |
| TC-10 | Verify valid hash returns true | verifyResult called with exact computed hash | Returns valid=true, status=Published, version=1 | Pass |
| TC-11 | Request correction on published result | Faculty requests correction with revised marks and reason | CorrectionRequest created with status Pending; CorrectionRequested emitted | Pass |
| TC-12 | Approve correction creates v2 and preserves v1 | Admin approves correction request #0 | Version count increments to 2; Version 1 marks unchanged; Version 2 active | Pass |
| TC-13 | Reject correction keeps current version | Admin rejects correction request #0 with note | Request marked Rejected; Version remains at 1; CorrectionRejected emitted | Pass |
| TC-14 | getUser returns correct data | Query user details by wallet address | Returns struct with wallet, id, name, role, active, registeredAt | Pass |
| TC-15 | getWalletById returns registered address | Query wallet by user ID string | Returns registered address for valid ID; address(0) for unknown | Pass |
| TC-16 | getFacultyClasses returns assigned classes | Query classes assigned to faculty address | Returns array of class hashes and corresponding string labels | Pass |
| TC-17 | getResult returns correct data for admin | Admin calls getResult for student | Returns current version data and status | Pass |
| TC-18 | getResult returns correct data for faculty | Assigned faculty calls getResult for student in their class | Returns current version data and status | Pass |
| TC-19 | getResult returns correct data for student owner | Student calls getResult on their own published result | Returns current version data and status | Pass |
| TC-20 | getVersion returns specific version | Authorized caller requests Version 1 of result | Returns snapshot of Version 1 even after Version 2 exists | Pass |
| TC-21 | getVersionCount returns correct count | Query version count after upload and approval | Returns 2 | Pass |
| TC-22 | UserRegistered event emission | Admin registers user | Event emitted with wallet, id, name, role, timestamp | Pass |
| TC-22b | ClassAssigned event emission | Admin registers faculty with class | Event emitted with faculty address, classHash, classCode, timestamp | Pass |
| TC-22c | ResultPublished event emission | Faculty publishes result | Event emitted with resultKey, rollNo, examId, version, resultHash, by | Pass |
| TC-22d | UserStatusChanged event emission | Admin updates user active status | Event emitted with wallet, active, timestamp | Pass |
| TC-22e | CorrectionApproved event emission | Admin approves correction | Event emitted with requestId, resultKey, newVersion, newResultHash | Pass |
| TC-22f | CorrectionRejected event emission | Admin rejects correction | Event emitted with requestId, resultKey, adminNote, timestamp | Pass |
| TC-23 | Two-step admin transfer | proposeAdmin by admin, then acceptAdmin by proposed | Pending admin set, then admin role transferred and old admin deactivated | Pass |
| TC-24 | Non-admin cannot register anyone | Outsider calls registerFaculty | Reverts with Unauthorized | Pass |
| TC-25 | Faculty cannot register users | Faculty calls registerStudent | Reverts with Unauthorized | Pass |
| TC-26 | Student cannot call write functions | Student calls uploadResult | Reverts with Unauthorized | Pass |
| TC-27 | Duplicate wallet registration | Register user with already-registered wallet address | Reverts with DuplicateWallet | Pass |
| TC-28 | Duplicate ID registration | Register user with already-registered ID string | Reverts with DuplicateId | Pass |
| TC-29 | Duplicate roll number registration | Register student with existing roll number | Reverts with DuplicateId | Pass |
| TC-30 | Zero address wallet registration | Register user with address(0) | Reverts with ZeroAddress | Pass |
| TC-31 | Admin wallet registered as student | Admin attempts to enroll admin wallet as student | Reverts with AdminCannotBeRegistered | Pass |
| TC-32 | Empty string fields revert | Empty ID or name supplied during registration | Reverts with EmptyString | Pass |
| TC-33 | Over-long strings revert | ID > 32 chars or Name > 64 chars or Reason > 200 chars | Reverts with InvalidStringLength | Pass |
| TC-34 | Invalid class format reverts | Class with lowercase letters or invalid characters | Reverts with InvalidClassFormat | Pass |
| TC-35 | Array length mismatch reverts | Batch registration with mismatched array lengths | Reverts with ArrayLengthMismatch | Pass |
| TC-36 | Empty subject arrays revert | uploadResult called with zero subjects | Reverts with EmptyArray | Pass |
| TC-37 | Marks greater than maxMarks reverts | Subject marks: 105, maxMarks: 100 | Reverts with MarksExceedMax | Pass |
| TC-38 | Invalid maxMarks reverts | maxMarks: 0 or maxMarks: 1001 | Reverts with InvalidMaxMarks | Pass |
| TC-39 | Batch above 25 records reverts | Batch registration with 26 records | Reverts with BatchTooLarge | Pass |
| TC-40 | Faculty uploading for outside student | Faculty uploads marks for student in unassigned class | Reverts with ClassNotAssigned | Pass |
| TC-41 | Faculty uploading to published result | Faculty calls uploadResult on published result | Reverts with ResultAlreadyPublished | Pass |
| TC-42 | Correction on draft result reverts | Faculty calls requestCorrection on draft result | Reverts with ResultNotPublished | Pass |
| TC-43 | Double publish reverts | Faculty calls publishResult on already published result | Reverts with ResultAlreadyPublished | Pass |
| TC-44 | Approve or reject by non-admin reverts | Faculty or student calls approveCorrection / rejectCorrection | Reverts with Unauthorized | Pass |
| TC-45 | Approving already processed request | Admin approves already-approved or rejected request | Reverts with CorrectionAlreadyProcessed | Pass |
| TC-46 | Deactivated faculty cannot write | Deactivated faculty calls uploadResult | Reverts with UserInactive | Pass |
| TC-47 | Student reading another student's result | Student B calls getResult for Student A | Reverts with Unauthorized | Pass |
| TC-48 | Unauthorized outsider getResult | Outsider wallet calls getResult | Reverts with Unauthorized | Pass |
| TC-49 | verifyResult with wrong hash returns false | verifyResult called with invalid/tampered hash | Returns valid=false | Pass |
| TC-50 | ETH sent to contract via receive() | Direct ETH transfer to contract address | Reverts with NoEtherAccepted | Pass |
| TC-50b | ETH sent to contract via fallback() | Calling undefined function with ETH | Reverts with NoEtherAccepted | Pass |
| TC-51 | Admin transfer proposed by non-admin | Non-admin calls proposeAdmin | Reverts with Unauthorized | Pass |
| TC-52 | Accept admin transfer by wrong account | Wrong account calls acceptAdmin | Reverts with NotPendingAdmin | Pass |
| TC-52b | acceptAdmin without proposal | Calling acceptAdmin when pendingAdmin is address(0) | Reverts with AdminTransferNotProposed | Pass |
| TC-53 | More than 12 subjects reverts | uploadResult called with 13 subjects | Reverts with TooManySubjects | Pass |
| TC-54 | Empty batch submission (faculty) | registerFacultyBatch called with empty array | Reverts with EmptyArray | Pass |
| TC-55 | Empty batch submission (student) | registerStudentBatch called with empty array | Reverts with EmptyArray | Pass |
| TC-56 | Duplicate wallet inside batch | Batch containing identical wallet twice | Reverts with DuplicateWallet | Pass |
| TC-57 | Duplicate ID inside batch | Batch containing identical ID twice | Reverts with DuplicateInBatch | Pass |
| TC-58 | getClassCount and getClassByIndex | Query registered classes enumeration | Returns correct count and class details | Pass |
| TC-59 | getStudentClass verification | Query class for registered student | Returns class hash and matching string label | Pass |
| TC-60 | removeClassFromFaculty | Admin removes assigned class from faculty | Class removed from faculty mapping and list; ClassRemoved emitted | Pass |
| TC-61 | removeClassFromFaculty unassigned class | Admin attempts to remove class not assigned to faculty | Reverts with ClassNotAssigned | Pass |
| TC-62 | assignClassToFaculty duplicate class | Admin assigns already-assigned class to faculty | Reverts with ClassAlreadyAssigned | Pass |
| TC-63 | setUserActive for zero address | Admin activates/deactivates address(0) | Reverts with ZeroAddress | Pass |
| TC-64 | setUserActive for unknown wallet | Admin updates status for unregistered wallet | Reverts with UserNotFound | Pass |
| TC-65 | setUserActive for admin role | Admin attempts to deactivate admin account | Reverts with Unauthorized | Pass |
| TC-66 | publishResult when no draft exists | Faculty publishes non-existent result | Reverts with ResultNotFound | Pass |
| TC-67 | getCorrectionRequest invalid ID | Query correction request with out-of-bounds ID | Reverts with CorrectionNotFound | Pass |
| TC-68 | approveCorrection invalid ID | Admin approves out-of-bounds request ID | Reverts with CorrectionNotFound | Pass |
| TC-69 | verifyResult for non-existent result | Calling verifyResult for unrecorded student/exam | Returns valid=false, version=0 | Pass |
| TC-70 | getResultStatus for non-existent result | Calling getResultStatus for unrecorded student/exam | Returns exists=false, status=Draft, version=0 | Pass |
| TC-71 | Student reading own draft result | Student calls getResult on unpublished draft | Reverts with ResultNotPublished | Pass |
| TC-72 | proposeAdmin with zero address | Admin proposes address(0) as new admin | Reverts with ZeroAddress | Pass |
| TC-73 | requestCorrection empty reason | Faculty submits correction with empty reason string | Reverts with EmptyString | Pass |
| TC-74 | requestCorrection over-long reason | Faculty submits correction with reason > 200 chars | Reverts with InvalidStringLength | Pass |
| TC-75 | Array length mismatch in result arrays | Subjects: 2, Marks: 3, MaxMarks: 2 | Reverts with ArrayLengthMismatch | Pass |
| TC-76 | Empty classCode when registering student | Student registration with empty class string | Reverts with EmptyString | Pass |

Total Test Cases: 83. Passing: 83. Failing: 0. Coverage: 98.4% Statements, 100% Functions.
