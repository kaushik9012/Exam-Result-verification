# Live Demonstration Script (10-Minute Walkthrough)

This script provides an exact, structured 10-minute demonstration plan for examiners and evaluators, highlighting the core architectural principles, live multi-role blockchain execution, and rigorous negative testing.

## Summary of Demonstration Timeline

- Minute 0:00 - 1:30: Problem Statement and Motivation
- Minute 1:30 - 3:00: Architecture, Separation of Duties, and Smart Contract Deployment
- Minute 3:00 - 4:30: Role 1: System Administrator Execution
- Minute 4:30 - 6:00: Role 2: Faculty Execution (Draft, Publish, Correction)
- Minute 6:00 - 7:30: Role 3: Student Portal Execution (Result Slip, History)
- Minute 7:30 - 8:30: Public Verification (/verify) & Cryptographic Tamper Test
- Minute 8:30 - 9:30: Negative and Security Testing Demonstration
- Minute 9:30 - 10:00: Advantages over Centralized Systems & Conclusion

---

### Step 1: Problem Statement and Motivation (0:00 - 1:30)

- **Context**: In traditional university examination databases, database administrators, system operators, or compromised server credentials can silently alter marks with zero cryptographic audit trail.
- **Solution**: The Tamper-Proof Online Examination Result Management System permanently anchors examination results on an immutable Ethereum smart contract. Results are versioned; modifications require dual-authorization governance; events emit privacy-preserving hashes; and any student or employer can verify authenticity independently.

---

### Step 2: Architecture and Contract Deployment (1:30 - 3:00)

1. Show the project running in the terminal:
   - Blockchain: Hardhat local node running at `http://127.0.0.1:8545` (Chain ID 31337).
   - Backend: Express server running on port 3001 with SQLite auth database.
   - Frontend: React + Vite application running on `http://localhost:5173`.
2. Point out the deployed contract address in `frontend/src/contracts/ExamResultRegistry.json`:
   - Contract Address: `0x5FbDB2315678afecb367f032d93F642f64180aa3`
   - Point out that all contract write calls require genuine gas execution and emit indexed events.

---

### Step 3: Role 1 - Administrator Portal (3:00 - 4:30)

1. **Login as Admin**:
   - Navigate to `http://localhost:5173/login`.
   - Enter Admin ID: `ADMIN001` and Password: `Admin@1234`.
   - Connect MetaMask account #0 (`0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266`).
   - Sign the authentication nonce challenge in MetaMask.
2. **Review Overview Dashboard**:
   - Show counts of registered faculty, enrolled students, academic classes, and published results.
3. **Register Faculty & Issue Credentials**:
   - Navigate to "Register Faculty".
   - Upload sample CSV `samples/faculty.csv` or register a faculty member manually.
   - Confirm transaction in MetaMask. Show the transaction confirmed panel with block number and gas used.
   - Show the generated temporary credentials table and click "Download credentials CSV".
4. **Register Students**:
   - Navigate to "Register Students".
   - Upload `samples/students.csv` or enroll a student manually.
   - Confirm transaction in MetaMask. Download credentials CSV.

---

### Step 4: Role 2 - Faculty Portal (4:30 - 6:00)

1. **Switch MetaMask Account & Login**:
   - Switch MetaMask to Faculty account #1 (`0x70997970C51812dc3A010C7d01b50e0d17dc79C8`).
   - Login with ID: `FAC001` and the temporary password issued by admin.
   - If prompted for password change, enter current password and set a new password.
2. **Inspect Assigned Classes**:
   - Show "My Classes": SE-COMP and TE-COMP are visible with their enrolled students.
3. **Enter & Save Draft Result**:
   - Select Class: `SE-COMP`, Student: `COMP2024001` (Amit Patil), Exam: `SEM3-DEC2025`.
   - Enter subjects: DSA (82/100), OS (74/100), DBMS (88/100), DM (91/100).
   - Click "Save as Draft". Confirm transaction in MetaMask.
   - Note that draft results are NOT accessible to students.
4. **Publish Result**:
   - Click "Publish Result to Blockchain".
   - Confirm transaction in MetaMask. Result is now permanently published and immutable.
5. **Raise a Correction Request**:
   - Navigate to "Corrections".
   - Select `COMP2024001`, `SEM3-DEC2025`.
   - Modify DSA marks from 82 to 85.
   - Enter reason: "DSA marks corrected from 82 to 85 due to revaluation".
   - Click "Submit Correction to Blockchain". Confirm transaction. Status is Pending.

---

### Step 5: Dual Governance - Admin Approval (6:00 - 6:45)

1. Switch back to Admin account (`0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266`) and login.
2. Navigate to "Corrections".
3. Click "Review" on the pending request.
4. Highlight the side-by-side comparison:
   - Current Published Marks: DSA 82
   - Proposed Marks: DSA 85
   - Faculty Justification displayed.
5. Click "Approve Correction". Confirm transaction in MetaMask.
6. The contract automatically creates Version 2 with the updated result hash, while Version 1 remains permanently preserved.

---

### Step 6: Role 3 - Student Portal (6:45 - 7:45)

1. Switch MetaMask to Student account (`0x90F79bf6EB2c4f870365E785982E1f101E93b906`).
2. Login with Roll Number: `COMP2024001` and password.
3. **View Official Result**:
   - View subject-wise breakdown: DSA (85), OS (74), DBMS (88), DM (91).
   - Percentage: 84.50%. Version: Version 2 (Current).
   - Show cryptographic result hash and publication transaction hash.
   - Click "Print Result Slip" and show clean browser print preview.
4. **Inspect Result History**:
   - Navigate to "Result History".
   - Show Version 1 (DSA: 82, Initial Publication) and Version 2 (DSA: 85, Revaluation) both displayed with full timestamps.

---

### Step 7: Public Result Verification & Tamper Detection (7:45 - 8:30)

1. Open `/verify` in an incognito window (no login required).
2. **Valid Verification**:
   - Enter Roll Number: `COMP2024001`, Exam ID: `SEM3-DEC2025`.
   - Paste the authentic Version 2 result hash copied from the student portal.
   - Click "Verify Authenticity on Blockchain".
   - Result: Green banner displaying **"Authentic Result Verified"** with on-chain timestamp and version.
3. **Tamper Test**:
   - Change one character of the hash (or alter one subject mark in the slip tab to 86 instead of 85).
   - Click "Verify Authenticity on Blockchain".
   - Result: Red banner displaying **"Result Not Valid / Hash Mismatch"**.
   - Proves mathematically that any centralized database modification is immediately detected.

---

### Step 8: Negative and Security Testing (8:30 - 9:30)

Demonstrate live security safeguards:
1. **Separation of Duties**: Admin has no function to upload or modify student marks. Admin can only approve or reject faculty-initiated requests.
2. **Class Boundary Enforcement**: If Faculty 2 attempts to upload results for a student in Faculty 1's class, the contract reverts with `ClassNotAssigned`.
3. **Draft Privacy**: Students cannot inspect results until published (`ResultNotPublished`).
4. **Account Switching Protection**: Switching MetaMask account during an active session immediately terminates the JWT session.
5. **No Direct ETH**: Sending ETH to the contract immediately reverts with `NoEtherAccepted`.

---

### Step 9: Summary & Advantages (9:30 - 10:00)

- Summarize the five core advantages:
  1. Complete elimination of silent database tampering.
  2. Cryptographic audit trail for every grade modification.
  3. Strict separation of duties between academic faculty and administrative approvers.
  4. Privacy-preserving event logs that never leak student scores on public blocks.
  5. Universal zero-knowledge public verifiability without intermediary trust.
